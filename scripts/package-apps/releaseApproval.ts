/**
 * GitHub-authenticated, fingerprint-bound human approval for first-party Store releases.
 * This module never reads package private keys and never decides review quality.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const REVIEW_REPOSITORY = 'VNDT1625/tomni-hub-agent-os';
const REVIEW_TITLE = 'Review Tomny Store packages v1.0.1';
const REVIEW_PREFIX = 'TOMNY_STORE_APPROVE_V1';
const ALLOWED_PERMISSIONS = new Set(['admin', 'maintain', 'write']);

type GitHubIssue = {
  number?: unknown;
  title?: unknown;
  body?: unknown;
  state?: unknown;
};
type GitHubComment = {
  issue_url?: unknown;
  body?: unknown;
  created_at?: unknown;
  user?: { login?: unknown; type?: unknown };
};
type GitHubPermission = { permission?: unknown };

export const releaseApprovalDigest = (report: unknown): string =>
  `sha256-${createHash('sha256').update(JSON.stringify(report)).digest('hex')}`;

export const expectedReleaseApproval = (digest: string): string => {
  if (!/^sha256-[a-f0-9]{64}$/.test(digest)) throw new Error('Release approval digest is invalid.');
  return `${REVIEW_PREFIX} ${digest}`;
};

export const assertReleaseApprovalEvidence = (
  input: {
    issue: GitHubIssue;
    comment: GitHubComment;
    permission: GitHubPermission;
    issueNumber: number;
    digest: string;
  },
  now = new Date()
): { reviewerId: string; reviewedAt: string } => {
  const { issue, comment, permission, issueNumber, digest } = input;
  if (
    !Number.isSafeInteger(issueNumber) || issueNumber < 1 ||
    issue.number !== issueNumber || issue.state !== 'open' ||
    issue.title !== REVIEW_TITLE ||
    typeof issue.body !== 'string' || !issue.body.includes(digest)
  ) throw new Error('Review issue does not identify this exact pending first-party release.');
  if (
    comment.issue_url !== `https://api.github.com/repos/${REVIEW_REPOSITORY}/issues/${issueNumber}` ||
    comment.body?.trim() !== expectedReleaseApproval(digest) ||
    typeof comment.user?.login !== 'string' ||
    !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(comment.user.login) ||
    comment.user.type !== 'User' ||
    !ALLOWED_PERMISSIONS.has(String(permission.permission))
  ) throw new Error('Release review requires an authenticated repository maintainer to approve the exact audit digest.');
  const reviewedAt = comment.created_at;
  const time = typeof reviewedAt === 'string' ? Date.parse(reviewedAt) : NaN;
  if (!Number.isFinite(time) || time > now.getTime() || now.getTime() - time > 30 * 24 * 60 * 60_000) {
    throw new Error('Release approval evidence must be recent and have a valid GitHub timestamp.');
  }
  return { reviewerId: comment.user.login, reviewedAt: reviewedAt as string };
};

const githubJson = async <T>(apiPath: string): Promise<T> => {
  const { stdout } = await execFileAsync(process.platform === 'win32' ? 'gh.exe' : 'gh', ['api', apiPath], {
    maxBuffer: 1024 * 1024,
    timeout: 20_000,
    windowsHide: true,
  });
  return JSON.parse(stdout) as T;
};

export const verifyAuthenticatedReleaseApproval = async (
  report: unknown,
  issueNumber: number,
  commentId: number
): Promise<{ reviewerId: string; reviewedAt: string; digest: string }> => {
  if (!Number.isSafeInteger(issueNumber) || issueNumber < 1 ||
          !Number.isSafeInteger(commentId) || commentId < 0) {
    throw new Error('A real GitHub review issue is required to authorize publication.');
  }
  const digest = releaseApprovalDigest(report);
  const issue = await githubJson<GitHubIssue>(`repos/${REVIEW_REPOSITORY}/issues/${issueNumber}`);
  const comment = commentId > 0
    ? await githubJson<GitHubComment>(`repos/${REVIEW_REPOSITORY}/issues/comments/${commentId}`)
    : (await githubJson<GitHubComment[]>(`repos/${REVIEW_REPOSITORY}/issues/${issueNumber}/comments?per_page=100`))
      .filter((candidate) => candidate.body?.trim() === expectedReleaseApproval(digest))
      .at(-1);
  if (!comment) throw new Error('No exact human approval comment exists for the current Store release audit.');
  const login = comment.user?.login;
  if (typeof login !== 'string' || !/^[A-Za-z0-9-]{1,39}$/.test(login)) {
    throw new Error('Release reviewer has no valid authenticated GitHub identity.');
  }
  const permission = await githubJson<GitHubPermission>(
    `repos/${REVIEW_REPOSITORY}/collaborators/${encodeURIComponent(login)}/permission`
  );
  return { ...assertReleaseApprovalEvidence({ issue, comment, permission, issueNumber, digest }), digest };
};

type DraftRelease = {
  draft?: unknown;
  assets?: Array<{ name?: unknown; digest?: unknown; state?: unknown; size?: unknown }>;
};

export const assertDraftReleaseAssetsMatch = (
  release: DraftRelease,
  candidates: readonly { packageId: string; version: string; archiveSha256: string }[]
): void => {
  if (release.draft !== true || !Array.isArray(release.assets)) {
    throw new Error('Package release must remain Draft while signing the first public catalog.');
  }
  for (const candidate of candidates) {
    const name = `${candidate.packageId}-${candidate.version}.tomny`;
    const files = release.assets.filter((asset) => asset.name === name);
    if (
      files.length !== 1 ||
      files[0]?.state !== 'uploaded' ||
      typeof files[0]?.size !== 'number' ||
      files[0].size < 1 ||
      files[0].digest !== candidate.archiveSha256.replace(/^sha256-/, 'sha256:')
    ) {
      throw new Error(`GitHub release asset ${name} does not match the reviewed signed ZIP bytes.`);
    }
  }
  if (!release.assets.some((asset) =>
    asset.name === 'com.tomni.calculator-1.0.0.tomni-package.json' && asset.state === 'uploaded'
  )) {
    throw new Error('Legacy Calculator artifact is absent from the draft Store Release.');
  }
};

/**
 * GitHub's REST "releases/tags" endpoint returns 404 for a Draft release.
 * The authenticated GitHub CLI can read its metadata without publishing it.
 */
export const verifyGithubDraftReleaseAssets = async (
  candidates: readonly { packageId: string; version: string; archiveSha256: string }[]
): Promise<void> => {
  const { stdout } = await execFileAsync(process.platform === 'win32' ? 'gh.exe' : 'gh', [
    'release', 'view', 'tomni-store-v1',
    '--repo', 'VNDT1625/Tomny-Store',
    '--json', 'isDraft,assets',
  ], { maxBuffer: 1024 * 1024, timeout: 20_000, windowsHide: true });
  const release = JSON.parse(stdout) as DraftRelease & { isDraft?: unknown };
  assertDraftReleaseAssetsMatch({ ...release, draft: release.isDraft }, candidates);
};

export const releaseApprovalIssueTitle = REVIEW_TITLE;
