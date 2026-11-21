import { describe, expect, it } from 'vitest';
import {
    assertReleaseApprovalEvidence,
  assertDraftReleaseAssetsMatch,
  expectedReleaseApproval,
  releaseApprovalDigest,
  releaseApprovalIssueTitle,
} from '../../../scripts/package-apps/releaseApproval';

const issued = new Date('2026-10-30T12:00:00Z');
const digest = releaseApprovalDigest({
  catalogKeyId: 'tomni-store-2026-10',
  packages: [{ packageId: 'com.tomni.browser', fingerprint: 'sha256-checked' }],
});
const reviewedIssue = {
  number: 42,
  title: releaseApprovalIssueTitle,
  body: `Review the full signed artifacts; audit: ${digest}`,
  state: 'open',
};
const approvalComment = {
  issue_url: 'https://api.github.com/repos/VNDT1625/tomni-hub-agent-os/issues/42',
  body: expectedReleaseApproval(digest),
  created_at: '2026-10-30T11:00:00Z',
  user: { login: 'VNDT1625', type: 'User' },
};
const valid = {
  issue: reviewedIssue,
  comment: approvalComment,
  permission: { permission: 'admin' },
  issueNumber: 42,
  digest,
};

describe('authenticated Store release review evidence', () => {
  it('accepts an authorized GitHub reviewer only for the exact audit digest', () => {
    expect(assertReleaseApprovalEvidence(valid, issued)).toEqual({
      reviewerId: 'VNDT1625',
      reviewedAt: approvalComment.created_at,
    });
  });
  it('changes digest if the artifact or any inspection result changes', () => {
    expect(digest).not.toBe(
      releaseApprovalDigest({
        catalogKeyId: 'tomni-store-2026-10',
        packages: [{ packageId: 'com.tomni.browser', fingerprint: 'sha256-changed' }],
      })
    );
  });
  it('rejects a wrong or missing fingerprint approval comment', () => {
    expect(() => assertReleaseApprovalEvidence({
      ...valid, comment: { ...approvalComment, body: 'approve' },
    }, issued)).toThrow(/authenticated repository maintainer/i);
  });
  it('rejects a forged issue URL even with a matching approval command', () => {
    expect(() => assertReleaseApprovalEvidence({
      ...valid, comment: { ...approvalComment, issue_url: 'https://api.github.com/repos/attacker/repo/issues/42' },
    }, issued)).toThrow(/authenticated repository maintainer/i);
  });
  it('rejects a valid comment from a read-only user', () => {
    expect(() => assertReleaseApprovalEvidence({
      ...valid, permission: { permission: 'read' },
    }, issued)).toThrow(/authenticated repository maintainer/i);
  });
  it('rejects stale, future and bot approval comments', () => {
    expect(() => assertReleaseApprovalEvidence({
      ...valid, comment: { ...approvalComment, created_at: '2026-08-01T00:00:00Z' },
    }, issued)).toThrow(/recent/i);
    expect(() => assertReleaseApprovalEvidence({
      ...valid, comment: { ...approvalComment, created_at: '2026-10-31T00:00:00Z' },
    }, issued)).toThrow(/recent/i);
    expect(() => assertReleaseApprovalEvidence({
      ...valid, comment: { ...approvalComment, user: { login: 'bot', type: 'Bot' } },
    }, issued)).toThrow(/authenticated repository maintainer/i);
  });
    it('blocks catalog signing when the uploaded GitHub asset differs from the reviewed archive', () => {
    const candidate = {
      packageId: 'com.tomni.browser',
      version: '1.0.1',
      archiveSha256: `sha256-${'f'.repeat(64)}`,
    };
    const release = {
      draft: true,
      assets: [
        { name: 'com.tomni.browser-1.0.1.tomny', state: 'uploaded', size: 123, digest: `sha256:${'f'.repeat(64)}` },
        { name: 'com.tomni.calculator-1.0.0.tomni-package.json', state: 'uploaded', size: 23, digest: '' },
      ],
    };
    expect(() => assertDraftReleaseAssetsMatch(release, [candidate])).not.toThrow();
    expect(() => assertDraftReleaseAssetsMatch({
      ...release, assets: [{ ...release.assets[0]!, digest: `sha256:${'a'.repeat(64)}` }, release.assets[1]!],
    }, [candidate])).toThrow(/does not match/i);
    expect(() => assertDraftReleaseAssetsMatch({ ...release, draft: false }, [candidate])).toThrow(/Draft/i);
    expect(() => assertDraftReleaseAssetsMatch({
      ...release, assets: release.assets.slice(0, 1),
    }, [candidate])).toThrow(/Calculator/i);
  });

  it('rejects unrelated issues and malformed approval digests', () => {
    expect(() => assertReleaseApprovalEvidence({
      ...valid, issue: { ...reviewedIssue, title: 'Unrelated' },
    }, issued)).toThrow(/issue does not identify/i);
    expect(() => expectedReleaseApproval('not-a-checksum')).toThrow(/digest is invalid/i);
  });
});
