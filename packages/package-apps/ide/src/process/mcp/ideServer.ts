/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Built-in IDE MCP server — the **Agent plane** for the IDE / repo-intelligence
 * features.
 *
 * The IDE plane (`process/ide/*`) exposes rich repo capabilities to the renderer
 * UI: scan a repo into an import graph, grep across files, jump to a symbol's
 * definition / references, list directories, and read files anywhere on disk
 * (not just the conversation workspace). Until now those were UI-only — an agent
 * (a company role, a CLI engine, an assistant) had no "first-class" way to use
 * them, unlike Browser / Testing / Office / Cron / Manager which all ship a
 * built-in MCP server. This server closes that gap so a company role can be
 * granted "IDE powers" exactly like any other capability (Requirement 9): it
 * appears in the MCP catalog as a built-in `sse` server and is attachable to a
 * role through the company capability flow.
 *
 * ## Same plumbing as the other built-in servers
 *
 * - Factory `createIdeServer(deps)` — the single injected dep is an
 *   {@link IdeMcpService}, so the server is pure and unit-testable without Node
 *   `fs`. The host (`ideMcpWiring.ts`) injects the real, fs-backed service.
 * - `McpServer` from the MCP SDK; Zod schemas per tool; `ide_*` snake_case names
 *   (match `^[a-zA-Z0-9_-]+$` required by function calling).
 *
 * Process boundary: Main-process (Node.js / Electron) module — no DOM APIs.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { createTeamBatchEditor } from '@package-apps/ide/process/collaboration/teamEdit/teamBatchEdit';
import type { ISessionMemoryStore } from '@process/userUnderstanding/sessionMemoryStore';
import type { RepoSecretCombo, RepoSecretContext } from '@package-apps/ide/process/data/memory/repoSecretStore';
import {
  protectedMcpTextContent,
  redactSecretFileText,
  redactSecretText,
  type SecretFinding,
} from '@process/agentRuntime/agentMesh/security';
import type { ExperienceEntryDraft, ExperienceQuery, ExperienceSuggestion } from '@process/experience/experienceTypes';
import type { DebugEpisode, VerifyOutcomeResult } from '@process/experience/workflow/experienceWorkflow';
import {
  createFailureFingerprint,
  createWorkStatusController,
  decideExternalKnowledge,
  renderKnowledgeDecision,
  renderWorkStatus,
  selectExperienceMatches,
} from '@process/services/debug';
import { renderWikiTestProfile, type WikiTestProfile } from '@package-apps/ide/process/knowledge/graph/wikiPlanner';
import type {
  ArtifactEditMode,
  ArtifactFileInput,
  ArtifactPurpose,
  MediaKind,
  OmniArtifactStore,
} from '@package-apps/ide/process/mcp/omniArtifactStore';
import type { ToolGuard } from '@package-apps/ide/process/mcp/ideServerToolGuard';

/**
 * The session super-memory slice the agent tools use. Structurally satisfied by
 * the real {@link ISessionMemoryStore} (the wiring injects the singleton), so
 * the server stays decoupled and unit-testable with a fake.
 */
export type SessionMemoryAgentService = Pick<
  ISessionMemoryStore,
  'remember' | 'recall' | 'forget' | 'setSecret' | 'listSecretKeys' | 'deleteSecret' | 'snapshot'
>;

/** Existing project-scoped ExpBase surface exposed to agents through MCP. */
export type ExperienceAgentService = {
  search: (
    projectRoot: string,
    query: ExperienceQuery,
    options?: { topK?: number; minScore?: number }
  ) => Promise<ExperienceSuggestion[]>;
  record: (
    projectRoot: string,
    draft: ExperienceEntryDraft
  ) => Promise<{ action: 'created' | 'updated'; entryId: string }>;
  recordFeedback: (projectRoot: string, entryId: string, helped: boolean) => Promise<boolean>;
  verifyOutcome: (
    projectRoot: string,
    episode: DebugEpisode,
    outcome: 'passed' | 'failed'
  ) => Promise<VerifyOutcomeResult>;
};

/** Metadata-only repository secret vault available to an agent. Values never leave Main. */
export type RepoSecretAgentService = {
  list: (repository: string) => Promise<RepoSecretContext[]>;
  listCombos: (repository: string) => Promise<RepoSecretCombo[]>;
  declare: (repository: string, alias: string, description: string) => Promise<RepoSecretContext>;
  resolveEnvironment: (repository: string, aliases: string[], comboIds?: string[]) => Promise<Record<string, string>>;
  redact: (text: string, values: Record<string, string>) => string;
};

/** Canonical MCP server name for the built-in IDE server. */
export const BUILTIN_IDE_NAME = 'tomny-ide';

/** Stable identifier (parity with the other built-in server constants). */
export const BUILTIN_IDE_ID = 'builtin-ide';

/** One entry returned by {@link IdeMcpService.listDir}. */
export type IdeDirEntry = { name: string; fullPath: string; isDir: boolean; relativePath?: string; sizeBytes?: number };

/** One grep hit returned by {@link IdeMcpService.search}. */
export type IdeSearchHit = { file: string; line: number; text: string; column?: number };

/** One symbol hit returned by {@link IdeMcpService.findDefinition}/`findReferences`. */
export type IdeSymbolHit = { file: string; line: number; column: number; text: string };

/** One verified exact-match hit collected by MTUI's single-pass research scanner. */
export type IdeResearchExactHit = {
  file: string;
  line: number;
  column?: number;
  text: string;
  kind: 'text' | 'definition' | 'reference';
};

/** Input for a bounded, single-pass exact scan used by {@link IdeMcpService.researchExact}. */
export type IdeResearchExactOptions = {
  queries: string[];
  symbols: string[];
  includeTests: boolean;
  maxResults: number;
};

/** Result of the MTUI-owned exact scan. */
export type IdeResearchExactResult = { hits: IdeResearchExactHit[]; stalePaths?: string[] };

/** A compact summary of a scanned repo's import graph. */
export type IdeRepoSummary = {
  /** Number of files in the graph. */
  fileCount: number;
  /** Number of intra-repo import edges. */
  edgeCount: number;
  /** Top folder groups by file count (for an at-a-glance layout). */
  topGroups: Array<{ group: string; files: number }>;
  /** Whether the scan hit its file cap (results may be partial). */
  truncated: boolean;
};

/** Options for {@link IdeMcpService.search}. */
export type IdeSearchOptions = {
  caseSensitive?: boolean;
  regex?: boolean;
  wholeWord?: boolean;
  maxResults?: number;
  /** Glob pattern restricting which files are searched (e.g. `*.ts`). */
  glob?: string;
};

/** Options for {@link IdeMcpService.readFile}. */
export type IdeReadOptions = {
  /** Start line (1-based, inclusive). */
  from?: number;
  /** End line (1-based, inclusive). */
  to?: number;
  /** Cap on returned lines (default 2000). Ignored when `all` is true. */
  maxLines?: number;
  /** Cap on returned bytes/characters. Ignored when `all` is true. */
  maxBytes?: number;
  /** Return the ENTIRE file with no line/byte cap. */
  all?: boolean;
  /** Prefix each returned line with "N: " (default true). */
  lineNumbers?: boolean;
};

/** Structured result of {@link IdeMcpService.readFile}. */
export type IdeReadResult = {
  text: string;
  lineStart: number;
  lineEnd: number;
  totalLines: number;
  returnedLines: number;
  truncated: boolean;
  binary: boolean;
  sizeBytes: number;
};

/** Result of an MTUI-backed understand/summary/map/context/compass query. */
export type IdeMtuiResult = {
  /** The compact, human/agent-readable summary text. */
  summary: string;
  /** The full structured JSON payload from MTUI (for detail). */
  details?: unknown;
  /** True when the underlying Understand cache is stale / fell back to filesystem. */
  stale?: boolean;
};

/** Result of explicit image-to-VisualArtifact analysis for non-vision agents. */
export type IdeVisualArtifactResult = {
  json: unknown;
  semanticText: string;
  mockUi: string;
};

/**
 * The IDE capabilities this server exposes. Declared structurally so the factory
 * stays pure and testable; the host injects the real fs-backed implementation
 * (see `ideMcpWiring.ts`), tests inject a fake.
 */
export type IdeMcpService = {
  /** List one directory level, or recursively / by glob when options are set. */
  listDir: (dir: string, opts?: { glob?: string; recursive?: boolean; maxResults?: number }) => Promise<IdeDirEntry[]>;
  /** Read a file's UTF-8 text with full Read-tool parity (line range, all, line numbers). */
  readFile: (filePath: string, opts?: IdeReadOptions) => Promise<IdeReadResult>;
  /** Scan a repo folder into a compact import-graph summary. */
  scanRepo: (rootPath: string, maxFiles?: number) => Promise<IdeRepoSummary>;
  /** Grep the repo for `query` (literal by default; regex/word/case/glob via opts). */
  search: (rootPath: string, query: string, opts?: IdeSearchOptions) => Promise<IdeSearchHit[]>;
  /** Find DECLARATION sites of `name` across the repo (go-to-definition). */
  findDefinition: (rootPath: string, name: string, maxResults?: number) => Promise<IdeSymbolHit[]>;
  /** Find whole-word REFERENCES of `name` across the repo. */
  findReferences: (rootPath: string, name: string, maxResults?: number) => Promise<IdeSymbolHit[]>;
  /** Scan repository content once for several exact queries/symbols. */
  researchExact?: (rootPath: string, options: IdeResearchExactOptions) => Promise<IdeResearchExactResult>;
  /** MTUI Understand summary of one file or folder (semantic role, layer, symbols). */
  understand: (rootPath: string, target: string, kind: 'file' | 'folder', detailed: boolean) => Promise<IdeMtuiResult>;
  /** MTUI compass read — code-aware compressed slice of a file, focused by intent. */
  compassRead: (rootPath: string, filePath: string, query?: string, maxLines?: number) => Promise<IdeMtuiResult>;
  /** MTUI context — rank repo files by relevance to a natural-language intent. */
  context: (rootPath: string, intent: string, limit?: number) => Promise<IdeMtuiResult>;
  /** MTUI map — module/folder/intent map of the repo. */
  map: (
    rootPath: string,
    scope: 'repo' | 'folder' | 'intent',
    target?: string,
    limit?: number
  ) => Promise<IdeMtuiResult>;
  /** MTUI analyze — detect languages / error-check a path or the whole repo. */
  analyze: (rootPath: string, target?: string) => Promise<IdeMtuiResult>;
  /** Explicit image analysis tool. It is not run automatically when an image is attached. */
  analyzeImage: (filePath: string, mimeType?: string) => Promise<IdeVisualArtifactResult>;
  /** MTUI compact — compress noisy build/test logs to the important lines. */
  compact: (rootPath: string, input: string, profile?: string, maxLines?: number) => Promise<IdeMtuiResult>;
  /**
   * Run an arbitrary shell command under guard rails (timeout, output cap,
   * interactive prompts disabled). The escape-hatch for work no structured tool
   * models (`npm install`, `bun run build`, a one-off script). `cwd` is explicit
   * (no hidden `cd` state); output is capped so a long log never floods context.
   */
  runCommand: (
    rootPath: string,
    command: string,
    opts?: { cwd?: string; timeoutMs?: number; env?: Record<string, string> }
  ) => Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean; durationMs: number }>;
};

export type TerminalRunResult = {
  command: string;
  args: string[];
  cwd: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
};

export type TerminalRunOptions = {
  cwd?: string;
  timeoutMs?: number;
};

export type TerminalAgentService = {
  run: (command: string, args?: string[], options?: TerminalRunOptions) => Promise<TerminalRunResult>;
};

export type GitAgentService = {
  status: (rootPath: string) => Promise<TerminalRunResult>;
  diff: (rootPath: string, opts?: { staged?: boolean; path?: string; maxBytes?: number }) => Promise<TerminalRunResult>;
  log: (rootPath: string, maxCount?: number) => Promise<TerminalRunResult>;
};

/** Injected collaborators for {@link createIdeServer}. */
export type IdeServerDeps = {
  /** The fs-backed IDE service (real in production, faked in tests). */
  ide: IdeMcpService;
  /**
   * Optional Quick Test runner (Agent plane). When present, the server exposes
   * an `ide_quick_test` tool so an agent can run a bounded, observed Quick Test
   * session (web CDP / android logcat / windows stdio) and get the trace +
   * suspected files. Omitted in pure unit tests that don't need it.
   */
  quickTest?: QuickTestRunner;
  /**
   * Optional saved-scenario automation surface. When present, agents can list,
   * inspect, start, poll, cancel and compare deterministic Quick Test replays.
   */
  quickTestScenarios?: QuickTestScenarioAgentService;
  /**
   * Optional Database accessor (Agent plane). When present, the server exposes
   * `db_*` tools so an agent can list connections, inspect the schema, and run
   * SQL against the open repo's database(s). Omitted in tests that don't need it.
   */
  db?: DbAgentService;
  /**
   * Optional session super-memory (Agent plane). When present, the server
   * exposes `ide_memory_*` tools so an IDE agent can keep a restart-resilient,
   * per-session Save (facts/decisions/todos + RAM-only secrets) that is
   * auto-compacted at a token budget and discarded when the chat tab closes.
   * Omitted in tests that don't need it.
   */
  memory?: SessionMemoryAgentService;
  /** Optional repository Secret Context vault. The agent can never read values. */
  repoSecrets?: RepoSecretAgentService;
  /** Optional project-scoped debugging experience base exposed as `exp_*` tools. */
  experience?: ExperienceAgentService;
  /** Optional Wiki + live-graph test planner injected by the production wiring. */
  wikiTestIntelligence?: WikiTestIntelligenceService;
  /**
   * Optional Team Edit coordinator (Agent plane). When present, the server
   * exposes `team_*` tools so several agents (company roles / CLI-agent chat
   * tabs) plus the user can divide work on ONE open workspace WITHOUT clobbering
   * each other: an agent claims a file (an advisory lease) before editing, writes
   * through the guarded MTUI gateway, and releases it when done. Omitted in tests
   * that don't need it.
   */
  teamEdit?: TeamEditAgentService;
  /** Optional connector artifact intake store. When present, exposes import/apply media/text artifact tools. */
  artifactStore?: OmniArtifactStore;
  /**
   * Optional per-call tool guard. When supplied (by the Omni External MCP
   * Gateway), every tool registration on this server is transparently wrapped:
   * the guard runs synchronously before the real handler, and a denial returns
   * an MCP `isError:true` result with the reason instead of executing the tool.
   *
   * Internal IDE callers omit this dep, so the behaviour is bit-identical to
   * the pre-gateway server. The wrapper also injects an optional `sessionId`
   * field into each tool's zod schema when one is not already declared, so an
   * external host can echo back the session id issued by `omni_bootstrap_session`.
   */
  toolGuard?: ToolGuard;
    /** Gateway-only lifecycle hook. The gateway sanitizes all arguments/results before persisting. */
  onToolActivity?: (sessionId: string, tool: string, args: unknown) => { done: (failed: boolean, result?: unknown) => void } | undefined;
  /** Optional process runner for standalone rescue commands. */
  terminal?: TerminalAgentService;
  /** Optional Git helper for standalone rescue commands. */
  git?: GitAgentService;
};

/** Wiki-backed test planning kept separate from filesystem/graph IO for unit-testable MCP assembly. */
export type WikiTestIntelligenceService = {
  plan: (request: {
    rootPath: string;
    intent: string;
    targetFiles: string[];
    symbols: string[];
    graphFresh: boolean;
  }) => Promise<WikiTestProfile | null>;
};

/** The subset of the Team Edit service the agent tools need. */
export type TeamEditAgentService = {
  claim: (
    rootPath: string,
    agentId: string,
    relPath: string,
    intent?: string
  ) => { ok: true; lease: TeamLeaseInfo; renewed: boolean } | { ok: false; reason: 'held'; lease: TeamLeaseInfo };
  release: (rootPath: string, agentId: string, relPath: string) => boolean;
  write: (
    rootPath: string,
    agentId: string,
    relPath: string,
    data: string
  ) => Promise<
    | { ok: true; bytes: number }
    | { ok: false; reason: 'held'; lease: TeamLeaseInfo }
    | { ok: false; reason: 'error'; error: string }
  >;
  editReplace: (
    rootPath: string,
    agentId: string,
    relPath: string,
    oldText: string,
    newText: string
  ) => Promise<
    | { ok: true; matches: number }
    | { ok: false; reason: 'held'; lease: TeamLeaseInfo }
    | { ok: false; reason: 'stale'; detail: string }
    | { ok: false; reason: 'ambiguous'; detail: string }
    | { ok: false; reason: 'error'; error: string }
  >;
  snapshot: (rootPath: string) => {
    participants: Array<{ agentId: string; label: string; isUser: boolean }>;
    leases: TeamLeaseInfo[];
    tasks?: Array<{ id: string; assigneeId: string | null; pinnedAgentId: string | null; status: string }>;
  };
};

/** Minimal lease shape surfaced to the agent (who holds what). */
export type TeamLeaseInfo = { relPath: string; agentId: string; intent?: string; expiresAt: number };

/** The subset of the Database service the agent tools need. */
export type DbAgentService = {
  listConnections: (
    rootPath?: string
  ) => Promise<Array<{ config: { id: string; name: string; kind: string; readOnly?: boolean } }>>;
  connect: (id: string) => Promise<void>;
  listTables: (id: string) => Promise<Array<{ schema?: string; name: string; type: string; rowCount?: number }>>;
  getColumns: (
    id: string,
    table: string,
    schema?: string
  ) => Promise<Array<{ name: string; type: string; nullable: boolean; primaryKey: boolean }>>;
  getTableDetail: (
    id: string,
    table: string,
    schema?: string
  ) => Promise<{
    columns: Array<{ name: string; type: string; nullable: boolean; primaryKey: boolean }>;
    indexes: Array<{ name: string; columns: string[]; unique: boolean; primary?: boolean }>;
    foreignKeys: Array<{
      name: string;
      columns: string[];
      referencedTable: string;
      referencedSchema?: string;
      referencedColumns: string[];
    }>;
  }>;
  query: (
    id: string,
    sql: string,
    options?: { params?: Array<string | number | boolean | null>; maxRows?: number }
  ) => Promise<{
    columns: string[];
    rows: Array<Array<string | number | boolean | null>>;
    rowsAffected?: number;
    durationMs: number;
    truncated: boolean;
  }>;
  profileTable: (
    id: string,
    table: string,
    schema?: string,
    options?: { sampleLimit?: number; topValues?: number }
  ) => Promise<{
    schema?: string;
    table: string;
    rowCount: number;
    sampled: boolean;
    columns: Array<{
      column: string;
      type: string;
      total: number;
      nulls: number;
      distinct: number;
      min?: number | null;
      max?: number | null;
      avg?: number | null;
      sampled: boolean;
      topValues: Array<{ value: string | number | boolean | null; count: number }>;
    }>;
  }>;
};

/** A bounded one-shot Quick Test the agent can invoke (subset of `QuickTestService`). */
export type QuickTestRunner = {
  runSession: (req: {
    platform: 'web' | 'android' | 'windows';
    rootPath: string;
    target?: string;
    durationMs?: number;
    captureScreenshot?: boolean;
  }) => Promise<{
    trace: {
      platform: string;
      events: Array<{ kind: string; at: number } & Record<string, unknown>>;
      firstError: ({ kind: string } & Record<string, unknown>) | null;
      startedAt: number;
      stoppedAt: number;
    };
    contextPack: { slices: Array<{ path: string; layer: string }>; renderedContext: string } | null;
    screenshotPath?: string;
  }>;
};

export type QuickTestScenarioSummary = {
  id: string;
  name: string;
  platform: 'web' | 'android' | 'windows';
  target?: string;
  stepCount: number;
  createdAt: number;
};

export type QuickTestScenarioDetail = QuickTestScenarioSummary & {
  rootPath: string;
  steps: Array<Record<string, unknown>>;
};

export type QuickTestScenarioRunMode =
  | { kind: 'full' }
  | { kind: 'from-step'; stepIndex: number }
  | { kind: 'single-step'; stepIndex: number };

export type QuickTestScenarioRunStatus = {
  runId: string;
  scenarioId: string;
  status: 'queued' | 'running' | 'passed' | 'failed' | 'cancelled';
  queuedAt: number;
  startedAt?: number;
  finishedAt?: number;
  failedStepIndex?: number;
  error?: string;
  result?: Record<string, unknown>;
  evidence?: Record<string, unknown>;
  assessment?: Record<string, unknown>;
};

export type QuickTestScenarioRunComparison = {
  baselineRunId: string;
  currentRunId: string;
  [key: string]: unknown;
};

/** Saved Quick Test operations exposed to agents by the IDE MCP server. */
export type QuickTestScenarioAgentService = {
  list: (request: {
    rootPath: string;
    platform?: 'web' | 'android' | 'windows';
    limit: number;
  }) => Promise<{ scenarios: QuickTestScenarioSummary[]; total: number }>;
  describe: (request: { rootPath: string; scenarioId: string }) => Promise<QuickTestScenarioDetail>;
  run: (request: {
    rootPath: string;
    scenarioId: string;
    target?: string;
    tabId?: string;
    mode: QuickTestScenarioRunMode;
    timeoutMs: number;
    /** Ephemeral stepId-to-value map; implementations must never persist or echo it. */
    inputOverrides?: Record<string, string>;
  }) => Promise<QuickTestScenarioRunStatus>;
  status: (request: { rootPath: string; runId: string }) => Promise<QuickTestScenarioRunStatus>;
  cancel: (request: { rootPath: string; runId: string }) => Promise<QuickTestScenarioRunStatus>;
  compare: (request: {
    rootPath: string;
    baselineRunId: string;
    currentRunId: string;
  }) => Promise<QuickTestScenarioRunComparison>;
};

/** Standard MCP text payload, optionally flagged as an error. */
const textResult = (
  text: string,
  isError = false
): { content: Array<{ type: 'text'; text: string }>; isError?: boolean } => ({
  content: protectedMcpTextContent(text),
  ...(isError ? { isError: true } : {}),
});

/**
 * Automatic output "headroom" — the central context safety valve.
 *
 * Every IDE tool result flows through {@link guard}, so capping HERE means no
 * tool can flood the agent's context window with an unbounded dump, and the
 * agent never has to REMEMBER to call `ide_compact` by hand. Inspired by the
 * Headroom project: keep the signal, drop the bulk.
 *
 * The cap is deliberately generous (a normal file/search/listing passes through
 * untouched) and acts only as a backstop for pathological output. When a result
 * exceeds {@link HEADROOM_MAX_LINES} we keep a HEAD + TAIL window — the tail
 * matters because build/test logs and stack traces put the verdict last — and
 * splice in a one-line marker telling the agent how to retrieve the omitted
 * middle (a precise `from`/`to` read, `all: true`, or `ide_compact`).
 *
 * A tool that has ALREADY bounded its own output (e.g. `ide_read_file` with an
 * explicit `from`/`to`/`all`, where the user/agent asked for an exact window)
 * opts out by passing `bounded: true`, so deliberate full reads are never
 * second-guessed.
 */
const HEADROOM_MAX_LINES = 2000;
const HEADROOM_HEAD_LINES = 1400;
const HEADROOM_TAIL_LINES = 400;

const applyHeadroom = (text: string): string => {
  const lines = text.split('\n');
  if (lines.length <= HEADROOM_MAX_LINES) return text;
  const head = lines.slice(0, HEADROOM_HEAD_LINES);
  const tail = lines.slice(lines.length - HEADROOM_TAIL_LINES);
  const omitted = lines.length - head.length - tail.length;
  const marker = `… [headroom: ${omitted} of ${lines.length} lines omitted to protect context — re-run with a narrower from/to range, all: true, or pipe the raw output through ide_compact for the full picture] …`;
  return [...head, marker, ...tail].join('\n');
};

/** Clip one text block to an exact character budget while retaining a retrieval hint. */
const clipToChars = (value: string, maxChars: number, marker: string): string => {
  if (value.length <= maxChars) return value;
  if (marker.length >= maxChars) return marker.slice(0, maxChars);
  return `${value.slice(0, maxChars - marker.length).trimEnd()}${marker}`;
};

type IdeResearchMode = 'auto' | 'bug' | 'flow' | 'logic' | 'purpose';
type ResolvedIdeResearchMode = Exclude<IdeResearchMode, 'auto'>;
type ResearchFlowStage = 'ui-input' | 'contract' | 'process-bridge' | 'service-runtime' | 'persistence' | 'response-ui';

type ResearchPlan = {
  mode: ResolvedIdeResearchMode;
  query: string;
  queries: string[];
  symbols: string[];
  includeTests: boolean;
  includeRepositoryOverview: boolean;
  scope?: string;
};

type ResearchConditionEvidence = {
  path: string;
  line: number;
  subject: string;
  operator: string;
  value: string;
  expression: string;
};

const REPOSITORY_IDENTITY_FILES = [
  'package.json',
  'pyproject.toml',
  'Cargo.toml',
  'go.mod',
  'pom.xml',
  'build.gradle.kts',
  'build.gradle',
  'composer.json',
  'Gemfile',
  'README.md',
  'README',
];

const REPOSITORY_IDENTITY_DEPENDENCIES = new Set([
  '@angular/core',
  '@playwright/test',
  'electron',
  'electron-vite',
  'express',
  'fastify',
  'hono',
  'next',
  'react',
  'react-dom',
  'svelte',
  'typescript',
  'vite',
  'vitest',
  'vue',
]);

const renderRepositoryIdentityEvidence = (fileName: string, source: string): string => {
  if (fileName.toLocaleLowerCase() !== 'package.json') {
    return [`Source: ${fileName}`, clipToChars(source, 2_500, '\n[identity source clipped]')].join('\n');
  }
  try {
    const manifest = JSON.parse(source) as Record<string, unknown>;
    const author = manifest['author'];
    const scripts =
      manifest['scripts'] && typeof manifest['scripts'] === 'object'
        ? (manifest['scripts'] as Record<string, unknown>)
        : undefined;
    const scriptEvidence = scripts
      ? Object.fromEntries(
          ['start', 'dev', 'build', 'test']
            .filter((name) => typeof scripts[name] === 'string')
            .map((name) => [name, scripts[name]])
        )
      : undefined;
    const dependencyNames = [manifest['dependencies'], manifest['devDependencies']]
      .filter((value): value is Record<string, unknown> => Boolean(value && typeof value === 'object'))
      .flatMap((dependencies) => Object.keys(dependencies))
      .filter((name) => REPOSITORY_IDENTITY_DEPENDENCIES.has(name))
      .toSorted();
    const identity = {
      source: fileName,
      name: manifest['name'],
      productName: manifest['productName'],
      version: manifest['version'],
      description: manifest['description'],
      author:
        typeof author === 'string'
          ? author
          : author && typeof author === 'object'
            ? (author as Record<string, unknown>)['name']
            : undefined,
      license: manifest['license'],
      main: manifest['main'],
      type: manifest['type'],
      packageManager: manifest['packageManager'],
      workspaces: manifest['workspaces'],
      scripts: scriptEvidence && Object.keys(scriptEvidence).length > 0 ? scriptEvidence : undefined,
      dependency_signals: dependencyNames.length > 0 ? dependencyNames : undefined,
    };
    return JSON.stringify(identity, (_key, value) => (value === undefined ? undefined : value), 2);
  } catch {
    return [
      `Source: ${fileName} (invalid JSON; verified raw excerpt)`,
      clipToChars(source, 2_500, '\n[identity source clipped]'),
    ].join('\n');
  }
};

const GENERIC_ARCHITECTURE_QUERY =
  'primary application user action UI renderer entry bridge IPC service runtime business logic persistence external API error response';

const RESEARCH_FLOW_STAGES: ResearchFlowStage[] = [
  'ui-input',
  'contract',
  'process-bridge',
  'service-runtime',
  'persistence',
  'response-ui',
];

const RESEARCH_FLOW_STAGE_FOCUS: Record<ResearchFlowStage, string> = {
  'ui-input': 'executeCommand sendMessage.invoke user action submit send handler command request',
  contract: 'conversation.native.send sendMessage request contract bridge IPC channel provider message event',
  'process-bridge': 'registerNativeConversationBridge service.send register handler dispatch response event emit',
  'service-runtime':
    'NativeConversationService runtime.start repository.saveMessage handleCoreEvent validate business service finish error',
  persistence: 'NativeConversationRepository saveMessage writeFile snapshot repository load update transaction',
  'response-ui': 'useTomnyAgenticMessage responseStream.on addOrUpdateMessage listener state render completion error',
};

const RESEARCH_FLOW_ANCHOR_QUERIES = [
  'sendMessage.invoke',
  'service.send',
  'runtime.start',
  'saveMessage',
  'handleCoreEvent',
  'responseStream.on',
  'addOrUpdateMessage',
  'turnCompleted',
];

const RESEARCH_FLOW_ANCHOR_SYMBOLS = [
  'sendMessage',
  'executeCommand',
  'handleSend',
  'saveMessage',
  'responseStream',
  'addOrUpdateMessage',
];

const RESEARCH_STOP_WORDS = new Set([
  'about',
  'after',
  'before',
  'build',
  'code',
  'does',
  'file',
  'find',
  'flow',
  'from',
  'function',
  'into',
  'logic',
  'repository',
  'research',
  'source',
  'that',
  'the',
  'this',
  'through',
  'trace',
  'what',
  'where',
  'which',
  'with',
  'cái',
  'cho',
  'của',
  'đó',
  'được',
  'làm',
  'này',
  'như',
  'thế',
  'tìm',
  'và',
  'về',
]);

const uniqueBounded = (values: string[], limit: number): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    const key = trimmed.toLocaleLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
    if (result.length >= limit) break;
  }
  return result;
};

const diagnosticQueriesForBug = (value: string): string[] => {
  const queries: string[] = [];
  if (/\b(?:http|network|request|response|status|4\d\d|5\d\d)\b/i.test(value)) {
    queries.push('status', 'network', 'firstError');
  }
  if (/\b(?:console|exception|stack|crash|throw|error)\b/i.test(value)) {
    queries.push('exception', 'console', 'error');
  }
  if (/\b(?:timeout|timed out|hang|stuck|treo)\b/i.test(value)) queries.push('timeout', 'timedOut');
  return queries;
};

const normalizeOptionalResearchString = (value?: string): string | undefined => value?.trim() || undefined;

const normalizeResearchErrorText = (value?: string): string | undefined => {
  const normalized = normalizeOptionalResearchString(value);
  if (!normalized) return undefined;
  if (/^(?:none|null|n\/a|no (?:specific )?error|không có lỗi(?: cụ thể)?)\b[.;:-]?/i.test(normalized))
    return undefined;
  return normalized;
};

/**
 * Canonical key for a research request. Whitespace, optional aliases and
 * symbol ordering must not cause the same MTUI query to run twice.
 */
export const researchRequestFingerprint = (input: {
  rootPath: string;
  intent: string;
  mode?: string;
  target?: string;
  targetFile?: string;
  errorText?: string;
  symbols?: string[];
  maxFiles?: number;
  maxLinesPerFile?: number;
  deepDebug?: boolean;
}): string => {
  const normalize = (value?: string): string => (value ?? '').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
  return JSON.stringify({
    rootPath: normalize(input.rootPath).replace(/\\/g, '/'),
    intent: normalize(input.intent),
    mode: normalize(input.mode) || 'auto',
    target: normalize(input.target) || normalize(input.targetFile),
    errorText: normalizeResearchErrorText(input.errorText)?.toLocaleLowerCase() ?? '',
    symbols: (input.symbols ?? []).map(normalize).filter(Boolean).toSorted(),
    maxFiles: input.maxFiles ?? 6,
    maxLinesPerFile: input.maxLinesPerFile ?? 120,
    deepDebug: Boolean(input.deepDebug),
  });
};

const researchScopeFromTarget = (rootPath: string, target?: string): string | undefined => {
  if (!target || !/[\\/]/.test(target)) return undefined;
  const relative = safeRelativeResearchPath(rootPath, target);
  if (!relative) return undefined;
  const segments = relative.split('/');
  if (/\.[A-Za-z0-9]+$/.test(segments.at(-1) ?? '')) segments.pop();
  return segments.join('/') || undefined;
};

const isPathWithinResearchScope = (path: string, scope?: string): boolean => {
  if (!scope) return true;
  const normalizedPath = path.toLocaleLowerCase();
  const normalizedScope = scope.toLocaleLowerCase();
  return normalizedPath === normalizedScope || normalizedPath.startsWith(`${normalizedScope}/`);
};

const researchFlowStageScore = (path: string, stage: ResearchFlowStage): number | undefined => {
  const value = path.replace(/\\/g, '/').toLocaleLowerCase();
  const basename = value.split('/').at(-1) ?? value;
  const uiPath = /\/(?:renderer|frontend|ui|pages?|components?|app)\//.test(value);
  const processPath = /\/(?:process|backend|server|main)\//.test(value);
  switch (stage) {
    case 'ui-input':
      if (!uiPath) return undefined;
      if (/sendbox|messageinput|composer/.test(basename)) return 1_000;
      return /send(?:box|message)|message.*input|compose|composer|submit|chat.*(?:page|panel|screen)/.test(value)
        ? 600
        : undefined;
    case 'contract':
      if (!/\/(?:common|preload|shared)\//.test(value)) return undefined;
      if (/^ipcbridge\.[^/]+$/.test(basename)) return 1_000;
      if (/ipc|bridge|contract|client/.test(basename)) return 700;
      return /\/adapter\//.test(value) ? 150 : undefined;
    case 'process-bridge':
      if (!processPath) return undefined;
      if (/^(?:bridge|ipc)[^/]*\.[^/]+$/.test(basename)) return 900;
      return /bridge|ipc|route|handler/.test(basename) ? 500 : undefined;
    case 'service-runtime':
      if (!processPath) return undefined;
      if (/^(?:service|runtime)\.[^/]+$/.test(basename)) return 900;
      return /(?:service|runtime|controller|orchestrator)/.test(basename) ? 500 : undefined;
    case 'persistence':
      if (/repository/.test(basename)) return 1_000;
      if (/persistence|eventstore|checkpointstore|database.*store/.test(basename)) return 800;
      if (/storage/.test(basename)) return 500;
      return /\/database\//.test(value) ? 150 : undefined;
    case 'response-ui':
      if (!uiPath) return undefined;
      if (/use.*message|response.*(?:stream|listener)|message(?:store|hook)/.test(basename)) return 1_000;
      return /response|stream|listener|messagelist/.test(basename) ? 600 : undefined;
  }
};

const genericFlowPeripheralPenalty = (path: string): number =>
  /provider|company|urlvalidation|systeminfo|monitor|quick-?test|migration|legacy|catalog/.test(
    path.toLocaleLowerCase()
  )
    ? 300
    : 0;

const researchRouteFamily = (path: string): string | undefined => {
  const value = path.replace(/\\/g, '/').toLocaleLowerCase();
  const platform = value.match(/\/(?:platforms?|features?)\/([^/]+)\//)?.[1];
  if (platform) return platform;
  const segments = value.split('/');
  const basename = segments.at(-1) ?? '';
  if (/^(?:bridge|service|runtime|repository|controller)[^/]*\.[^/]+$/.test(basename)) {
    const parent = segments.at(-2);
    if (parent && !/^(?:services?|process|src|backend)$/.test(parent)) return parent;
  }
  return undefined;
};

const researchRouteAffinity = (leftPath: string, rightPath: string): number => {
  const leftFamily = researchRouteFamily(leftPath);
  const rightFamily = researchRouteFamily(rightPath);
  if (leftFamily && rightFamily && leftFamily === rightFamily) return 1_500;
  const left = leftPath.replace(/\\/g, '/').toLocaleLowerCase().split('/').slice(0, -1);
  const right = rightPath.replace(/\\/g, '/').toLocaleLowerCase().split('/').slice(0, -1);
  let shared = 0;
  while (shared < left.length && shared < right.length && left[shared] === right[shared]) shared++;
  return Math.max(0, shared - 3) * 120;
};

const focusedResearchQuery = (planQuery: string, stage?: ResearchFlowStage): string =>
  stage ? `${planQuery}\nStage focus: ${RESEARCH_FLOW_STAGE_FOCUS[stage]}` : planQuery;

const RESEARCH_FLOW_STAGE_ANCHOR_PATTERN: Record<ResearchFlowStage, RegExp> = {
  'ui-input': /executeCommand|sendMessage\.invoke|onSend\s*\(/i,
  contract: /conversation\.native\.send|sendMessage.*buildProvider|conversation.*sendMessage/i,
  'process-bridge': /registerNativeConversationBridge|service\.send|sendMessage\.provider/i,
  'service-runtime': /NativeConversationService|runtime\.start|repository\.saveMessage|handleCoreEvent/i,
  persistence: /NativeConversationRepository|saveMessage|writeFile|snapshot/i,
  'response-ui': /useTomnyAgenticMessage|responseStream\.on|addOrUpdateMessage|turnCompleted/i,
};

const RESEARCH_FLOW_STAGE_SOURCE_ANCHORS: Record<ResearchFlowStage, string[]> = {
  'ui-input': ['sendMessage.invoke', 'executeCommand', 'handleSend', 'onSend(', 'submit'],
  contract: ['sendMessage: bridge.buildProvider', 'conversation.native.send', 'sendMessage', 'request'],
  'process-bridge': ['service.send', 'sendMessage.provider', 'register', 'handler'],
  'service-runtime': ['runtime.start', 'repository.saveMessage', 'handleCoreEvent', 'async send(', 'send('],
  persistence: ['NativeConversationRepository', 'saveMessage', 'writeFile(', 'snapshot', 'insert'],
  'response-ui': ['responseStream.on', 'addOrUpdateMessage(', 'turnCompleted', 'subscribe', 'setMessages'],
};

const selectResearchAnchorHits = (
  hits: IdeResearchExactHit[],
  stage?: ResearchFlowStage,
  limit = 3
): IdeResearchExactHit[] => {
  const stageHits = stage ? hits.filter((hit) => RESEARCH_FLOW_STAGE_ANCHOR_PATTERN[stage].test(hit.text)) : hits;
  const pool = stageHits.length > 0 ? stageHits : hits;
  const kindPriority: Record<IdeResearchExactHit['kind'], number> = { text: 3, reference: 2, definition: 1 };
  const selected: IdeResearchExactHit[] = [];
  for (const hit of pool.toSorted((left, right) => kindPriority[right.kind] - kindPriority[left.kind])) {
    if (selected.some((current) => Math.abs(current.line - hit.line) <= 8)) continue;
    selected.push(hit);
    if (selected.length >= limit) break;
  }
  return selected;
};

const findResearchConditionEvidence = (
  path: string,
  source: string,
  limit = 16,
  focusText = ''
): ResearchConditionEvidence[] => {
  const evidence: ResearchConditionEvidence[] = [];
  const normalizedFocus = focusText.toLocaleLowerCase();
  const conditionPattern =
    /\b([A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*)\s*(===|!==|==|!=|>=|<=|>|<)\s*(-?\d+(?:\.\d+)?|true|false|null|undefined|'[^'\r\n]{0,80}'|"[^"\r\n]{0,80}")/g;
  for (const [index, line] of source.split('\n').entries()) {
    conditionPattern.lastIndex = 0;
    for (const match of line.matchAll(conditionPattern)) {
      const rawSubject = match[1]?.replace(/\?\./g, '.') ?? '';
      const subject = rawSubject.split('.').at(-1) ?? rawSubject;
      const diagnosticSubject = /(?:status|code|error|failed|success|ok|timeout|timedout|retry|attempt)$/i.test(
        subject
      );
      const focusMentionsSubject =
        subject.length >= 3 &&
        new RegExp(`\\b${subject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(normalizedFocus);
      if (!diagnosticSubject && !focusMentionsSubject) {
        continue;
      }
      evidence.push({
        path,
        line: index + 1,
        subject,
        operator: match[2] ?? '',
        value: match[3] ?? '',
        expression: match[0] ?? line.trim(),
      });
      if (evidence.length >= limit) return evidence;
    }
  }
  return evidence;
};

const findResearchConditionContradictions = (evidence: ResearchConditionEvidence[]): ResearchConditionEvidence[][] => {
  const groups = new Map<string, ResearchConditionEvidence[]>();
  for (const item of evidence) {
    const key = `${item.subject.toLocaleLowerCase()}|${item.operator}`;
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  return Array.from(groups.values()).filter(
    (group) => new Set(group.map((item) => item.value)).size > 1 && new Set(group.map((item) => item.path)).size > 1
  );
};

const findResearchSourceAnchorHits = (
  source: string,
  stage?: ResearchFlowStage,
  mode?: ResolvedIdeResearchMode,
  focusText = '',
  limit = 4
): IdeResearchExactHit[] => {
  const lines = source.split('\n');
  const selected: IdeResearchExactHit[] = [];
  if (mode === 'bug') {
    for (const condition of findResearchConditionEvidence('', source, limit, focusText)) {
      selected.push({
        file: '',
        line: condition.line,
        text: lines[condition.line - 1] ?? condition.expression,
        kind: 'text',
      });
    }
  }
  if (!stage) return selected.slice(0, limit);
  for (const anchor of RESEARCH_FLOW_STAGE_SOURCE_ANCHORS[stage]) {
    const lineIndex = lines.findIndex((line) => {
      if (!anchor.endsWith('(')) return line.toLocaleLowerCase().includes(anchor.toLocaleLowerCase());
      const name = anchor.slice(0, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${name}\\s*\\(`, 'i').test(line);
    });
    if (lineIndex < 0 || selected.some((hit) => hit.line === lineIndex + 1)) continue;
    selected.push({ file: '', line: lineIndex + 1, text: lines[lineIndex], kind: 'text' });
    if (selected.length >= limit) break;
  }
  return selected;
};

const buildResearchSourceWindows = (source: string, anchorHits: IdeResearchExactHit[], lineLimit: number): string => {
  const lines = source.split('\n');
  const windows = anchorHits.length > 0 ? anchorHits : [{ line: 1 }];
  return windows
    .map((hit, index) => {
      const from = anchorHits.length > 0 ? Math.max(1, hit.line - 6) : 1;
      const to = anchorHits.length > 0 ? Math.min(lines.length, hit.line + 12) : Math.min(lines.length, lineLimit, 80);
      const body = lines
        .slice(from - 1, to)
        .map((line, offset) => `${from + offset}: ${line}`)
        .join('\n');
      return windows.length > 1 ? `Anchor window ${index + 1}:\n${body}` : body;
    })
    .join('\n\n');
};

const isGenericArchitectureSurvey = (
  mode: ResolvedIdeResearchMode,
  intent: string,
  target: string | undefined,
  scope: string | undefined
): boolean =>
  mode === 'flow' &&
  !scope &&
  /\b(?:architecture|repository|end-to-end|entry point|primary user action)\b|kiến trúc|luồng quan trọng|tự chọn entry point/i.test(
    `${intent} ${target ?? ''}`
  );

const resolveResearchMode = (
  requested: IdeResearchMode,
  intent: string,
  target?: string,
  errorText?: string
): ResolvedIdeResearchMode => {
  if (requested !== 'auto') return requested;
  const value = `${intent} ${target ?? ''} ${errorText ?? ''}`.toLocaleLowerCase();
  if (
    errorText?.trim() ||
    /\b(bug|crash|error|exception|fail(?:ed|ing)?|incorrect|regression)\b|(?:sửa|fix) lỗi|\b(lỗi|hỏng|sai|treo)\b/.test(
      value
    )
  ) {
    return 'bug';
  }
  if (
    /\b(trace|flow|pipeline|lifecycle|request|response|ipc|event|from .+ to)\b|\b(luồng|truy vết|gửi|nhận)\b|từ .+ đến/.test(
      value
    )
  ) {
    return 'flow';
  }
  if (
    /\b(what (?:is|does)|purpose|responsib(?:ility|ilities)|used for|why (?:does|is))\b|để làm gì|dùng để|\b(mục đích|vai trò|chức năng)\b/.test(
      value
    )
  ) {
    return 'purpose';
  }
  return 'logic';
};

const buildResearchPlan = (
  requestedMode: IdeResearchMode,
  rootPath: string,
  intent: string,
  target?: string,
  errorText?: string,
  requestedSymbols: string[] = []
): ResearchPlan => {
  const mode = resolveResearchMode(requestedMode, intent, target, errorText);
  const scope = researchScopeFromTarget(rootPath, target);
  const genericArchitectureSurvey = isGenericArchitectureSurvey(mode, intent, target, scope);
  const combined = [intent, target, mode === 'bug' ? errorText : undefined]
    .filter((value): value is string => Boolean(value?.trim()))
    .join('\n');
  const quoted = Array.from(combined.matchAll(/[`"']([^`"'\r\n]{2,80})[`"']/g), (match) => match[1]);
  const memberExpressions = combined.match(/[\p{L}_$][\p{L}\p{N}_$]*(?:\.[\p{L}_$][\p{L}\p{N}_$]*)+/gu) ?? [];
  const identifiers = combined.match(/[\p{L}_$][\p{L}\p{N}_$]{2,79}/gu) ?? [];
  const pathParts = (target ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .flatMap((part) => [part, part.replace(/\.[^.]+$/, '')]);
  const terms = uniqueBounded(
    [...quoted, ...memberExpressions, ...pathParts, ...identifiers].filter((term) => {
      const lowered = term.toLocaleLowerCase();
      const codeLike =
        /[.`_$]/.test(term) ||
        (/^[A-Za-z_$][\w$]*$/.test(term) &&
          (/[A-Z_$]/.test(term) || /(handler|service|controller|provider|runtime|message|send)$/i.test(term)));
      return term.length >= 3 && codeLike && !RESEARCH_STOP_WORDS.has(lowered) && !/^\d+$/.test(term);
    }),
    6
  );
  const symbols = uniqueBounded(
    [
      ...requestedSymbols,
      ...(genericArchitectureSurvey
        ? []
        : terms
            .flatMap((term) => term.split('.'))
            .filter(
              (term) =>
                /^[A-Za-z_$][\w$]*$/.test(term) &&
                (/[A-Z_$]/.test(term) || /(handler|service|controller|provider|runtime|message|send)$/i.test(term))
            )),
    ],
    4
  );
  const queries = genericArchitectureSurvey
    ? []
    : uniqueBounded([...terms, ...(mode === 'bug' ? diagnosticQueriesForBug(combined) : [])], 10);
  const semanticQuery = genericArchitectureSurvey
    ? GENERIC_ARCHITECTURE_QUERY
    : [intent, target ? `Target: ${target}` : '', mode === 'bug' && errorText ? `Observed error: ${errorText}` : '']
        .filter(Boolean)
        .join('\n');
  const explicitlyExcludesTests =
    /\b(?:do not|don't|without|no)\s+(?:run|read|include|use)?\s*tests?\b|không\s+(?:chạy|đọc|bao gồm|dùng)?\s*(?:test|kiểm thử)/i.test(
      intent
    );
  return {
    mode,
    query: semanticQuery,
    queries,
    symbols,
    includeTests: !explicitlyExcludesTests && (mode === 'bug' || /\btests?\b/i.test(intent)),
    includeRepositoryOverview: genericArchitectureSurvey,
    scope,
  };
};

const safeRelativeResearchPath = (rootPath: string, rawPath: string): string | undefined => {
  const normalizedRoot = rootPath.trim().replace(/\\/g, '/').replace(/\/$/, '');
  let normalized = rawPath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (normalized.toLocaleLowerCase().startsWith(`${normalizedRoot.toLocaleLowerCase()}/`)) {
    normalized = normalized.slice(normalizedRoot.length + 1);
  }
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:\//.test(normalized)) return undefined;
  const segments = normalized.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return undefined;
  return normalized;
};

const absoluteResearchPath = (rootPath: string, relativePath: string): string =>
  `${rootPath.trim().replace(/[\\/]+$/, '')}/${relativePath}`;

const candidateRecordsFrom = (details: unknown): Array<Record<string, unknown>> => {
  if (!details || typeof details !== 'object') return [];
  const record = details as Record<string, unknown>;
  for (const key of ['candidates', 'ranked', 'files', 'entries']) {
    const value = record[key];
    if (Array.isArray(value))
      return value.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
  }
  return [];
};

/**
 * Run a service call and project its result (or error) onto an MCP payload.
 *
 * `bounded` skips {@link applyHeadroom} for callers that have already produced a
 * deliberately-sized result (explicit-range reads, structured single-row
 * lookups), so an intentional full read is returned verbatim.
 */
const guard = async (
  fn: () => Promise<string>,
  opts?: { bounded?: boolean }
): Promise<ReturnType<typeof textResult>> => {
  try {
    const raw = await fn();
    return textResult(opts?.bounded ? raw : applyHeadroom(raw));
  } catch (error) {
    return textResult(error instanceof Error ? error.message : String(error), true);
  }
};

/** Return a machine-readable envelope for saved Quick Test automation tools. */
const quickTestResult = async <T>(fn: () => Promise<T>): Promise<ReturnType<typeof textResult>> => {
  try {
    return textResult(applyHeadroom(JSON.stringify({ ok: true, data: await fn() }, null, 2)));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return textResult(JSON.stringify({ ok: false, error: { code: 'quick_test_error', message } }, null, 2), true);
  }
};

/** Render one team-edit lease as a compact, agent-friendly line. */
const renderLease = (lease: TeamLeaseInfo): string =>
  `${lease.relPath} — held by ${lease.agentId}${lease.intent ? ` (${lease.intent})` : ''}`;

/** Render a list of grep hits as a compact, agent-friendly text block. */
const renderSearchHits = (hits: IdeSearchHit[]): string => {
  if (hits.length === 0) return 'No matches found.';
  return [
    `${hits.length} match(es):`,
    ...hits.map((h) => `${h.file}:${h.line}${h.column ? `:${h.column}` : ''}: ${h.text}`),
  ].join('\n');
};

/** Render a list of symbol hits as a compact, agent-friendly text block. */
const renderSymbolHits = (hits: IdeSymbolHit[], label: string): string => {
  if (hits.length === 0) return `No ${label} found.`;
  return [`${hits.length} ${label}:`, ...hits.map((h) => `${h.file}:${h.line}:${h.column}: ${h.text}`)].join('\n');
};

/** Render one labelled section of a memory recall (empty string when no items). */
const renderRecallSection = (label: string, items: Array<{ kind: string; id: string; text: string }>): string => {
  if (items.length === 0) return '';
  return [`## ${label}`, ...items.map((it) => `- [${it.kind}] (${it.id}) ${it.text}`)].join('\n');
};

const mergeSecretFindings = (...groups: SecretFinding[][]): SecretFinding[] => {
  const seen = new Set<string>();
  return groups.flat().filter((finding) => {
    const key = `${finding.name}\u0000${finding.type}\u0000${finding.confidence}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const appendSecretFirewallMetadata = (text: string, findings: SecretFinding[]): string =>
  findings.length === 0 ? text : `${text}\n--- secret firewall ---\n${JSON.stringify({ findings }, null, 2)}`;

const boundedResearchPack = (text: string, maxChars: number): string => {
  const safe = redactSecretText(text);
  return clipToChars(
    appendSecretFirewallMetadata(safe.text, safe.findings),
    maxChars,
    '\n[research pack clipped to total budget]'
  );
};

const renderIdeReadResult = (filePath: string, result: IdeReadResult): string => {
  if (result.binary) return result.text;
  const safe = redactSecretFileText(filePath, result.text);
  const header = `[lines ${result.lineStart}-${result.lineEnd} of ${result.totalLines}${result.truncated ? '; TRUNCATED — pass all=true or a from/to range for more' : ''}]`;
  return appendSecretFirewallMetadata(`${header}\n${safe.text}`, safe.findings);
};

const renderTerminalResult = (result: TerminalRunResult, maxBytes?: number): string => {
  const cap = maxBytes && maxBytes > 0 ? maxBytes : 20_000;
  const clip = (value: string): string => (value.length > cap ? `${value.slice(0, cap)}\n...[truncated]` : value);
  const stdout = redactSecretText(result.stdout);
  const stderr = redactSecretText(result.stderr);
  const command = redactSecretText(result.command);
  const args = result.args.map((argument) => redactSecretText(argument));
  const findings = mergeSecretFindings(
    stdout.findings,
    stderr.findings,
    command.findings,
    ...args.map((argument) => argument.findings)
  );
  return JSON.stringify(
    {
      ...result,
      command: command.text,
      args: args.map((argument) => argument.text),
      stdout: clip(stdout.text),
      stderr: clip(stderr.text),
      ...(findings.length > 0 ? { secretFirewall: { findings } } : {}),
    },
    null,
    2
  );
};

const requiredString = (description: string): z.ZodString => z.string().trim().min(1).describe(description);

const nullableString = (description: string): z.ZodOptional<z.ZodNullable<z.ZodString>> =>
  z.string().nullable().optional().describe(description);

const nullableNumber = (description: string): z.ZodOptional<z.ZodNullable<z.ZodNumber>> =>
  z.number().nullable().optional().describe(description);

const nullableBoolean = (description: string): z.ZodOptional<z.ZodNullable<z.ZodBoolean>> =>
  z.boolean().nullable().optional().describe(description);

const nonEmptyString = (value: string | null | undefined, field: string): string => {
  if (typeof value !== 'string' || value.trim().length === 0) throw new Error(`${field} is required.`);
  return value;
};

const optionalString = (value: string | null | undefined): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value : undefined;

const optionalNumber = (value: number | null | undefined): number | undefined =>
  typeof value === 'number' ? value : undefined;

const optionalBoolean = (value: boolean | null | undefined): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

type FastTestPhase = 'reproduce' | 'post-fix' | 'regression';

const buildFastPythonCommand = (interpreter: string, script: string): string => {
  const encodedScript = Buffer.from(script, 'utf8').toString('base64');
  const wrapper = [
    'import base64, sys, traceback',
    `source = base64.b64decode('${encodedScript}').decode('utf-8')`,
    'try:',
    "    exec(compile(source, '<tomny-fast-test>', 'exec'), {'__name__': '__main__'})",
    'except AssertionError as exc:',
    "    print('[TOMNY_REPRODUCED] ' + (str(exc) or 'assertion failed'), file=sys.stderr)",
    '    sys.exit(10)',
    'except Exception:',
    "    print('[TOMNY_SCRIPT_ERROR]', file=sys.stderr)",
    '    traceback.print_exc()',
    '    sys.exit(20)',
  ].join('\n');
  const encodedWrapper = Buffer.from(wrapper, 'utf8').toString('base64');
  return `${interpreter} -c "import base64;exec(compile(base64.b64decode('${encodedWrapper}'),'<tomny-fast-test-runner>','exec'))"`;
};

const pythonInterpreterMissing = (code: number, stderr: string, stdout: string): boolean =>
  code === 9009 ||
  /(?:not recognized|not found|no such file|python was not found|command not found)/i.test(`${stderr}\n${stdout}`);

const classifyFastTest = (
  phase: FastTestPhase,
  result: { code: number; timedOut: boolean }
): { classification: string; gateSatisfied: boolean } => {
  if (result.timedOut) return { classification: 'timeout', gateSatisfied: false };
  if (result.code === 20) return { classification: 'script-error', gateSatisfied: false };
  if (phase === 'reproduce') {
    return result.code === 10
      ? { classification: 'failure-reproduced', gateSatisfied: true }
      : { classification: result.code === 0 ? 'failure-not-reproduced' : 'unexpected-exit', gateSatisfied: false };
  }
  return result.code === 0
    ? { classification: 'passed', gateSatisfied: true }
    : { classification: result.code === 10 ? 'assertion-still-failing' : 'unexpected-exit', gateSatisfied: false };
};

/**
 * Build the IDE {@link McpServer} bound to the injected service.
 *
 * @param deps The IDE service (real fs-backed bridge in production, fake in tests).
 * @returns A configured MCP server; the caller (host) connects a transport.
 */
export const createIdeServer = (deps: IdeServerDeps): McpServer => {
  const { ide } = deps;
  const server = new McpServer({ name: BUILTIN_IDE_NAME, version: '1.0.0' });
  // Keep completed/in-flight research results briefly. Agents sometimes emit
  // the same ide_research call twice while reconciling a tool result; running
  // MTUI again wastes the largest part of the turn. The short TTL prevents a
  // file edit in a later turn from becoming permanently invisible.
  const researchCache = new Map<string, { expiresAt: number; result: Promise<ReturnType<typeof textResult>> }>();
  // Verification tools are the only writers after a bug action starts. Reads,
  // searches and speculative reasoning therefore cannot manufacture failures.
  const workStatus = createWorkStatusController();

  // ── Optional tool-call guard (Omni External MCP Gateway only) ────────────
  // When the gateway injects a guard, we monkey-patch `server.tool` ONCE so
  // every subsequent registration is transparently wrapped: the guard runs
  // before the real handler, and a denial short-circuits with an MCP
  // `isError:true` result. Internal callers (omitting `toolGuard`) see no
  // behavioural change at all. The wrapper also auto-adds an optional
  // `sessionId` field to the zod schema when the tool does not already
  // declare one, so an external host can echo the session id back.
  if (deps.toolGuard) {
    const guardFn = deps.toolGuard;
        type ToolHandler = (args: Record<string, unknown>, ...extra: unknown[]) => unknown;
    type ToolRegistrar = (
      name: string,
      description: string,
      schema: Record<string, z.ZodTypeAny>,
      handler: ToolHandler
    ) => unknown;
    const originalTool = (server.tool as unknown as ToolRegistrar).bind(server) as ToolRegistrar;
    const wrappedRegistrar: ToolRegistrar = (name, description, schema, handler) => {
      const augmented: Record<string, z.ZodTypeAny> = { ...schema };
      if (!('sessionId' in schema)) {
        augmented.sessionId = z
          .string()
          .optional()
          .describe('Session id from omni_bootstrap_session (External MCP Gateway only).');
      }
            const wrappedHandler: ToolHandler = async (args, ...extra) => {
        const verdict = guardFn(name, args);
        if (verdict.allow === false) return textResult(verdict.reason, true);
                const tracking = typeof args.sessionId === 'string' ? deps.onToolActivity?.(args.sessionId, name, args) : undefined;
        let failed = true;
        let output: unknown;
        try {
                    const result = await handler(args, ...extra);
          output = result;
          failed = Boolean(
            result &&
            typeof result === 'object' &&
            'isError' in result &&
            (result as { isError?: unknown }).isError === true
          );
          return result;
        } finally {
                    tracking?.done(failed, output);
        }
      };
      return originalTool(name, description, augmented, wrappedHandler);
    };
    (server as unknown as { tool: ToolRegistrar }).tool = wrappedRegistrar;
  }

  /**
   * Secrets enter only a child process environment. The model, approval event,
   * command string, session, ExpBase, and tool output see aliases/redactions.
   */
  const runSecretAwareCommand = async (
    rootPath: string,
    command: string,
    opts: { cwd?: string; timeoutMs?: number; secretAliases?: string[]; secretComboIds?: string[] }
  ) => {
    const aliases = opts.secretAliases ?? [];
    const comboIds = opts.secretComboIds ?? [];
    if ((aliases.length > 0 || comboIds.length > 0) && !deps.repoSecrets) {
      throw new Error('Repository Secret Context is unavailable for this IDE server.');
    }
    const values =
      aliases.length > 0 || comboIds.length > 0
        ? await deps.repoSecrets!.resolveEnvironment(rootPath, aliases, comboIds)
        : {};
    const result = await ide.runCommand(
      rootPath,
      command,
      Object.keys(values).length > 0
        ? { cwd: opts.cwd, timeoutMs: opts.timeoutMs, env: values }
        : { cwd: opts.cwd, timeoutMs: opts.timeoutMs }
    );
    const stdout = redactSecretText(deps.repoSecrets?.redact(result.stdout, values) ?? result.stdout);
    const stderr = redactSecretText(deps.repoSecrets?.redact(result.stderr, values) ?? result.stderr);
    return {
      ...result,
      stdout: stdout.text,
      stderr: stderr.text,
      firewallFindings: mergeSecretFindings(stdout.findings, stderr.findings),
    };
  };

  // --- ide_list_dir --------------------------------------------------------
  server.tool(
    'ide_list_dir',
    `List directory entries on disk. By default lists ONE level (directories first, then files). With a
glob pattern and/or recursive flag it walks subdirectories and filters by pattern — the full power of
the classic "glob" file-finder, but routed through the IDE.

Input:
- dir: absolute path of the folder to list (required)
- glob: optional glob pattern (e.g. "*.ts", "**/*.test.ts", "src/**"). Patterns with no "/" match the basename.
- recursive: optional boolean — walk all subdirectories (skips node_modules/.git/dist/etc.)
- maxResults: optional cap (default 100, max 2000). Recursive results are sorted newest-first.`,
    {
      dir: z.string().describe('Absolute path of the folder to list.'),
      glob: z.string().optional().describe('Glob pattern, e.g. "*.ts" or "**/*.test.ts".'),
      recursive: z.boolean().optional().describe('Walk all subdirectories.'),
      maxResults: z.number().optional().describe('Cap on entries returned (default 100).'),
    },
    ({ dir, glob, recursive, maxResults }) =>
      guard(async () => {
        const entries = await ide.listDir(dir, { glob, recursive, maxResults });
        if (entries.length === 0) return 'No matching entries.';
        return entries
          .map(
            (e) =>
              `${e.isDir ? '[dir] ' : '      '}${e.relativePath ?? e.name}${e.sizeBytes !== undefined ? ` (${e.sizeBytes}b)` : ''}`
          )
          .join('\n');
      })
  );

  // --- ide_glob ------------------------------------------------------------
  server.tool(
    'ide_glob',
    `Find files by glob pattern across a folder tree — the IDE-routed replacement for shell \`find\` /
\`ls **\`. Walks subdirectories by default (skips node_modules/.git/dist/etc.) and returns matching
paths only, so it is cheaper on tokens and CANNOT hang the way a raw recursive \`find\` can. This is a
thin alias over ide_list_dir tuned for "find files matching X": prefer it over ide_command + find.

Input:
- dir: absolute path of the folder to search (required)
- pattern: glob pattern (e.g. "**/*.ts", "src/**/*.test.ts", "*.json"). Patterns with no "/" match the basename.
- recursive: walk subdirectories (default true — pass false to list one level only)
- maxResults: optional cap (default 100, max 2000), sorted newest-first.`,
    {
      dir: z.string().describe('Absolute path of the folder to search.'),
      pattern: z.string().describe('Glob pattern, e.g. "**/*.ts" or "src/**/*.test.ts".'),
      recursive: z.boolean().optional().describe('Walk all subdirectories (default true).'),
      maxResults: z.number().optional().describe('Cap on entries returned (default 100).'),
    },
    ({ dir, pattern, recursive, maxResults }) =>
      guard(async () => {
        const entries = await ide.listDir(dir, { glob: pattern, recursive: recursive ?? true, maxResults });
        const files = entries.filter((e) => !e.isDir);
        if (files.length === 0) return 'No files match the pattern.';
        return files.map((e) => e.relativePath ?? e.fullPath ?? e.name).join('\n');
      })
  );

  // --- ide_read_file -------------------------------------------------------
  server.tool(
    'ide_read_file',
    `Read a file's text content with line numbers. Full parity with a classic "Read" tool PLUS routing
through MTUI: line-range slicing, full-file reads, binary detection, and truncation metadata.

By default returns up to 2000 line-numbered lines. To read a WHOLE large file with NO truncation,
pass all=true. To read a specific window, pass from/to (1-based, inclusive).

Input:
- filePath: absolute path of the file (required)
- all: set true to return the ENTIRE file with no line/byte cap (use this instead of fighting truncation)
- from / to: 1-based inclusive line range
- maxLines: cap on lines (default 2000; ignored when all=true)
- maxBytes: cap on characters (ignored when all=true)
- lineNumbers: prefix each line with "N: " (default true).`,
    {
      filePath: requiredString('Absolute path of the file to read.'),
      all: z.boolean().optional().describe('Return the entire file with no truncation.'),
      from: z.number().optional().describe('Start line (1-based, inclusive).'),
      to: z.number().optional().describe('End line (1-based, inclusive).'),
      maxLines: z.number().optional().describe('Cap on returned lines (default 2000).'),
      maxBytes: z.number().optional().describe('Cap on returned characters.'),
      lineNumbers: z.boolean().optional().describe('Prefix each line with its line number (default true).'),
    },
    ({ filePath, all, from, to, maxLines, maxBytes, lineNumbers }) =>
      guard(
        async () => {
          const r = await ide.readFile(filePath, { all, from, to, maxLines, maxBytes, lineNumbers });
          return renderIdeReadResult(filePath, r);
        },
        // A deliberate window (explicit range or all=true) is returned verbatim;
        // the readFile slicer has already bounded it, so headroom must not re-cut it.
        { bounded: all === true || from !== undefined || to !== undefined }
      )
  );

  // --- ide_search ----------------------------------------------------------
  server.tool(
    'ide_search',
    `Search (grep) across a repository for a query. Literal by default; enable regex / whole-word /
case-sensitive via options. Restrict to specific files with a glob. Returns "file:line:col: text".

Input:
- rootPath: absolute path of the repo/folder to search (required)
- query: the text or pattern to find (required)
- glob: optional glob to restrict files (e.g. "*.ts", "**/*.vue")
- regex / wholeWord / caseSensitive: optional booleans
- maxResults: optional cap on the number of matches (default 200).`,
    {
      rootPath: requiredString('Absolute path of the repo/folder to search.'),
      query: requiredString('Text or pattern to find.'),
      glob: z.string().optional().describe('Glob pattern restricting which files are searched.'),
      regex: z.boolean().optional().describe('Treat the query as a regular expression.'),
      wholeWord: z.boolean().optional().describe('Match whole words only.'),
      caseSensitive: z.boolean().optional().describe('Case-sensitive match.'),
      maxResults: z.number().optional().describe('Cap on the number of matches (default 200).'),
    },
    ({ rootPath, query, glob, regex, wholeWord, caseSensitive, maxResults }) =>
      guard(async () =>
        renderSearchHits(await ide.search(rootPath, query, { glob, regex, wholeWord, caseSensitive, maxResults }))
      )
  );

  // --- ide_grep ------------------------------------------------------------
  server.tool(
    'ide_grep',
    `Grep file CONTENTS across a repo — the IDE-routed replacement for shell \`grep\` / \`rg\`. Identical
engine to ide_search (literal by default; regex / whole-word / case-sensitive / glob-scoped), exposed
under the familiar "grep" name and tuned to be cheap on tokens (results pass through the headroom cap
so a huge match set never floods context) and unhangable. Prefer it over ide_command + grep/rg.

Input:
- rootPath: absolute path of the repo/folder to search (required)
- pattern: the text or regex to find (required)
- glob: optional glob to restrict files (e.g. "*.ts", "**/*.vue")
- regex / wholeWord / caseSensitive: optional booleans
- maxResults: optional cap on the number of matches (default 200).`,
    {
      rootPath: requiredString('Absolute path of the repo/folder to search.'),
      pattern: requiredString('Text or regex to find.'),
      glob: z.string().optional().describe('Glob pattern restricting which files are searched.'),
      regex: z.boolean().optional().describe('Treat the pattern as a regular expression.'),
      wholeWord: z.boolean().optional().describe('Match whole words only.'),
      caseSensitive: z.boolean().optional().describe('Case-sensitive match.'),
      maxResults: z.number().optional().describe('Cap on the number of matches (default 200).'),
    },
    ({ rootPath, pattern, glob, regex, wholeWord, caseSensitive, maxResults }) =>
      guard(async () =>
        renderSearchHits(await ide.search(rootPath, pattern, { glob, regex, wholeWord, caseSensitive, maxResults }))
      )
  );

  // --- ide_find_definition -------------------------------------------------
  server.tool(
    'ide_find_definition',
    `Find where a symbol (function/class/const/type/interface/enum/import) is DECLARED across the repo
— "go to definition". Language-agnostic heuristic for TS/JS-style code.

Input:
- rootPath: absolute path of the repo/folder (required)
- name: the identifier to locate (required)
- maxResults: optional cap (default 50).`,
    {
      rootPath: requiredString('Absolute path of the repo/folder.'),
      name: requiredString('Identifier to locate the declaration of.'),
      maxResults: z.number().optional().describe('Cap on the number of hits (default 50).'),
    },
    ({ rootPath, name, maxResults }) =>
      guard(async () => renderSymbolHits(await ide.findDefinition(rootPath, name, maxResults), 'definition(s)'))
  );

  // --- ide_find_references -------------------------------------------------
  server.tool(
    'ide_find_references',
    `Find all whole-word REFERENCES of an identifier across the repo — "find references".

Input:
- rootPath: absolute path of the repo/folder (required)
- name: the identifier to search for (required)
- maxResults: optional cap (default 200).`,
    {
      rootPath: z.string().describe('Absolute path of the repo/folder.'),
      name: z.string().describe('Identifier to find references of.'),
      maxResults: z.number().optional().describe('Cap on the number of hits (default 200).'),
    },
    ({ rootPath, name, maxResults }) =>
      guard(async () => renderSymbolHits(await ide.findReferences(rootPath, name, maxResults), 'reference(s)'))
  );

  // --- ide_scan_repo -------------------------------------------------------
  server.tool(
    'ide_scan_repo',
    `Scan a repository into a compact import-graph summary: file count, intra-repo import edges, and
the top folder groups. Use this to understand a project's shape before diving in.

Input:
- rootPath: absolute path of the repo/folder (required)
- maxFiles: optional hard cap on files walked.`,
    {
      rootPath: z.string().describe('Absolute path of the repo/folder to scan.'),
      maxFiles: z.number().optional().describe('Optional hard cap on the number of files walked.'),
    },
    ({ rootPath, maxFiles }) =>
      guard(async () => {
        const s = await ide.scanRepo(rootPath, maxFiles);
        const groups = s.topGroups.map((g) => `- ${g.group}: ${g.files} file(s)`).join('\n');
        return [
          `Files: ${s.fileCount}`,
          `Import edges: ${s.edgeCount}`,
          s.truncated ? '(scan truncated at the file cap — results are partial)' : '',
          groups ? `Top groups:\n${groups}` : '',
        ]
          .filter((l) => l.length > 0)
          .join('\n');
      })
  );

  // --- ide_summary ---------------------------------------------------------
  server.tool(
    'ide_summary',
    `Get a CONCISE semantic summary of one file or folder from MTUI's Understand/codegraph: its role,
layer, key symbols, and what imports it. This is the fastest way to understand WHAT a file/folder
does WITHOUT reading the whole thing. Falls back to a filesystem scan when the graph is not built.

Use this FIRST when you land in an unfamiliar file — read the summary, then ide_read_file only the
parts you need.

Input:
- rootPath: absolute repo root (required)
- target: file or folder path relative to the repo root (required; use "." for the whole project)
- kind: "file" or "folder" (default "file").`,
    {
      rootPath: z.string().describe('Absolute repo root.'),
      target: z.string().describe('File or folder path relative to the repo root ("." = whole project).'),
      kind: z.enum(['file', 'folder']).optional().describe('Target kind (default "file").'),
    },
    ({ rootPath, target, kind }) =>
      guard(async () => {
        const r = await ide.understand(rootPath, target, kind ?? 'file', false);
        return `${r.stale ? '[stale — rebuild Understand for fresh data]\n' : ''}${r.summary}`;
      })
  );

  // --- ide_info ------------------------------------------------------------
  server.tool(
    'ide_info',
    `Get the DETAILED Understand/codegraph record for one file or folder: full symbol list (with line
numbers), tags, layer, import relationships, and per-file breakdowns for folders. Heavier than
ide_summary — use it when you need the structure of a file (its functions/classes and where they are)
before editing.

Input:
- rootPath: absolute repo root (required)
- target: file or folder path relative to the repo root (required)
- kind: "file" or "folder" (default "file").`,
    {
      rootPath: z.string().describe('Absolute repo root.'),
      target: z.string().describe('File or folder path relative to the repo root.'),
      kind: z.enum(['file', 'folder']).optional().describe('Target kind (default "file").'),
    },
    ({ rootPath, target, kind }) =>
      guard(async () => {
        const r = await ide.understand(rootPath, target, kind ?? 'file', true);
        return JSON.stringify({ summary: r.summary, stale: r.stale, details: r.details }, null, 2);
      })
  );

  // --- ide_compass ---------------------------------------------------------
  server.tool(
    'ide_compass',
    `Read a code-aware COMPRESSED slice of a file, focused by your intent. Instead of dumping the whole
file, MTUI keeps the structure (imports, signatures) and the regions most relevant to your query,
and tells you where to read next. Ideal for large files when you only care about one concern.

Input:
- rootPath: absolute repo root (required)
- filePath: file path relative to the repo root (required)
- query: natural-language intent describing what you're looking for (optional but recommended)
- maxLines: cap on returned lines (optional).`,
    {
      rootPath: z.string().describe('Absolute repo root.'),
      filePath: z.string().describe('File path relative to the repo root.'),
      query: z.string().optional().describe('What you are looking for, in natural language.'),
      maxLines: z.number().optional().describe('Cap on returned lines.'),
    },
    ({ rootPath, filePath, query, maxLines }) =>
      guard(async () => {
        const r = await ide.compassRead(rootPath, filePath, query, maxLines);
        return r.summary;
      })
  );

  // --- ide_context ---------------------------------------------------------
  server.tool(
    'ide_context',
    `Find the files MOST RELEVANT to a natural-language intent, ranked by MTUI's Understand graph. Given
a task like "where is auth handled" you get back a ranked list of candidate files with a one-line
reason + summary each, so you know what to open first WITHOUT grepping blindly.

Use this at the START of a task to locate the right files fast.

Input:
- rootPath: absolute repo root (required)
- intent: natural-language description of the task / concern (required)
- limit: max candidates to return (optional, default 10).`,
    {
      rootPath: z.string().describe('Absolute repo root.'),
      intent: z.string().describe('Natural-language task or concern.'),
      limit: z.number().optional().describe('Max candidates (default 10).'),
    },
    ({ rootPath, intent, limit }) =>
      guard(async () => {
        const r = await ide.context(rootPath, intent, limit);
        return r.summary;
      })
  );

  // --- ide_research --------------------------------------------------------
  server.tool(
    'ide_research',
    `Build one bounded MTUI RESEARCH PACK for a repository task. A deterministic planner combines
one semantic intent map, exact text/symbol/reference evidence, and focused MTUI reads inside
one call. It supports debugging, end-to-end flows, logic questions, and file-purpose questions.

Use this immediately after StartAction for codebase investigation. Only fall back to ide_search,
ide_compass, or ide_read_file when the pack identifies a specific evidence gap.

Input:
- rootPath: absolute repo root (required)
- intent: natural-language task or question (required)
- mode: auto, bug, flow, logic, or purpose (optional, default auto)
- target/targetFile: optional file, symbol, or subsystem to focus
- errorText: optional distinctive failure message/stack excerpt
- deepDebug: force the bounded multi-hypothesis recovery workflow (optional)
- symbols: optional known symbol names
- maxFiles: number of ranked files to inspect (optional, default 6, hard cap 12)
- maxLinesPerFile: Compass budget per file (optional, default 120, hard cap 240).`,
    {
      rootPath: requiredString('Absolute repo root.'),
      intent: z.string().trim().min(1).describe('Natural-language task or question.'),
      mode: z
        .enum(['auto', 'bug', 'flow', 'logic', 'purpose'])
        .optional()
        .describe('Research strategy (default auto).'),
      target: z.string().optional().describe('Optional file, symbol, or subsystem target.'),
      targetFile: z.string().optional().describe('Compatibility alias for a target file.'),
      errorText: z.string().optional().describe('Distinctive error or stack text for bug research.'),
      deepDebug: z
        .boolean()
        .optional()
        .describe('Force Deep Debug: hypothesis backtracking, discriminating tests and runtime verification.'),
      symbols: z.array(z.string().trim().min(1)).max(8).optional().describe('Known exact symbols to prioritize.'),
      maxFiles: z.number().int().min(1).max(12).optional().describe('Ranked files to inspect (default 6, max 12).'),
      maxLinesPerFile: z
        .number()
        .int()
        .min(20)
        .max(240)
        .optional()
        .describe('Compass line budget per file (default 120, max 240).'),
    },
    ({ rootPath, intent, mode, target, targetFile, errorText, deepDebug, symbols, maxFiles, maxLinesPerFile }) => {
      const key = researchRequestFingerprint({
        rootPath,
        intent,
        mode,
        target,
        targetFile,
        errorText,
        symbols,
        maxFiles,
        maxLinesPerFile,
        deepDebug,
      });
      const now = Date.now();
      const cached = researchCache.get(key);
      if (cached && cached.expiresAt > now) return cached.result;
      if (cached) researchCache.delete(key);

      const result = guard(
        async () => {
          const researchPackMaxChars = 32_000;
          const graphMapMaxChars = 6_000;
          const totalSliceBudgetChars = 18_000;
          const fileLimit = maxFiles ?? 6;
          const lineLimit = maxLinesPerFile ?? 120;
          const normalizedTarget = normalizeOptionalResearchString(target);
          const normalizedTargetFile = normalizeOptionalResearchString(targetFile);
          const normalizedErrorText = normalizeResearchErrorText(errorText);
          const effectiveTarget = normalizedTarget ?? normalizedTargetFile;
          const plan = buildResearchPlan(
            mode ?? 'auto',
            rootPath,
            intent,
            effectiveTarget,
            normalizedErrorText,
            symbols
          );
          const currentWorkStatus =
            plan.mode === 'bug' || deepDebug
              ? workStatus.start(rootPath, {
                  intent: deepDebug ? `/deep-debug ${intent}` : intent,
                  kind: 'bug_fix',
                  forcedDeepDebug: Boolean(deepDebug),
                })
              : undefined;
          let sliceCharLimit = Math.min(8_000, Math.max(1_500, Math.floor(totalSliceBudgetChars / fileLimit)));
          const clipSlice = (summary: string): { summary: string; truncated: boolean } => {
            const lines = summary.split('\n');
            const lineClipped = lines.slice(0, lineLimit).join('\n');
            const clipped = clipToChars(lineClipped, sliceCharLimit, '\n[slice clipped to research-pack budget]');
            return { summary: clipped, truncated: clipped.length < summary.length || lines.length > lineLimit };
          };

          // Purpose questions with an explicit file need no repo-wide search.
          if (plan.mode === 'purpose' && effectiveTarget) {
            const relativeTarget = safeRelativeResearchPath(rootPath, effectiveTarget);
            if (!relativeTarget) {
              return boundedResearchPack(
                [
                  '# MTUI research pack v2',
                  `Mode: ${plan.mode}`,
                  `Intent: ${intent}`,
                  '## Evidence gaps',
                  '- Target is outside the repository or contains an unsafe relative path.',
                ].join('\n'),
                researchPackMaxChars
              );
            }
            const [understandResult, compassResult, sourceResult] = await Promise.allSettled([
              ide.understand(rootPath, relativeTarget, 'file', true),
              ide.compassRead(rootPath, relativeTarget, plan.query, lineLimit),
              ide.readFile(absoluteResearchPath(rootPath, relativeTarget), {
                from: 1,
                maxLines: lineLimit,
                maxBytes: sliceCharLimit,
                lineNumbers: true,
              }),
            ]);
            const gaps: string[] = [];
            const role =
              understandResult.status === 'fulfilled' && !understandResult.value.stale
                ? understandResult.value.summary
                : understandResult.status === 'fulfilled'
                  ? (gaps.push('Stale Understand role rejected.'), '(Current semantic role unavailable.)')
                  : (gaps.push(`Understand failed: ${String(understandResult.reason)}`), '(Role unavailable.)');
            const focused =
              compassResult.status === 'fulfilled' && !compassResult.value.stale
                ? clipSlice(compassResult.value.summary).summary
                : compassResult.status === 'fulfilled'
                  ? (gaps.push('Stale Compass evidence rejected.'), '(Current Compass evidence unavailable.)')
                  : (gaps.push(`Compass failed: ${String(compassResult.reason)}`), '(Focused symbols unavailable.)');
            const source =
              sourceResult.status === 'fulfilled'
                ? clipSlice(sourceResult.value.text).summary
                : (gaps.push(`Source read failed: ${String(sourceResult.reason)}`), '(Current source unavailable.)');
            const semanticEvidenceCurrent =
              (understandResult.status === 'fulfilled' && !understandResult.value.stale) ||
              (compassResult.status === 'fulfilled' && !compassResult.value.stale);
            const status =
              sourceResult.status === 'fulfilled'
                ? semanticEvidenceCurrent
                  ? 'Status: target purpose evidence and current source verified.'
                  : 'Status: target source verified; semantic purpose evidence unavailable.'
                : semanticEvidenceCurrent
                  ? 'Status: semantic purpose evidence available; current-source verification is incomplete.'
                  : 'Status: semantic purpose evidence unavailable; current-source verification is incomplete.';
            const pack = [
              '# MTUI research pack v2',
              `Mode: ${plan.mode}`,
              `Intent: ${intent}`,
              `Target: ${relativeTarget}`,
              status,
              '',
              '## [E1] Semantic role',
              clipToChars(role, 8_000, '\n[role clipped]'),
              '',
              '## [E2] Focused source evidence',
              focused,
              '',
              '## [E3] Current source excerpt',
              source,
              ...(gaps.length > 0 ? ['', '## Evidence gaps', ...gaps.map((gap) => `- ${gap}`)] : []),
            ].join('\n');
            return boundedResearchPack(pack, researchPackMaxChars);
          }

          const exactErrors: string[] = [];
          const usedBatchExact = Boolean(ide.researchExact);
          const collectExact = async (): Promise<IdeResearchExactResult> => {
            const maxResults = Math.max(24, fileLimit * 12);
            const exactQueries = plan.includeRepositoryOverview
              ? uniqueBounded([...plan.queries, ...RESEARCH_FLOW_ANCHOR_QUERIES], 8)
              : plan.queries;
            const exactSymbols = plan.includeRepositoryOverview
              ? uniqueBounded([...plan.symbols, ...RESEARCH_FLOW_ANCHOR_SYMBOLS], 6)
              : plan.symbols;
            if (exactQueries.length === 0 && exactSymbols.length === 0) return { hits: [] };
            if (ide.researchExact) {
              try {
                return await ide.researchExact(rootPath, {
                  queries: exactQueries,
                  symbols: exactSymbols,
                  includeTests: plan.includeTests,
                  maxResults,
                });
              } catch (error) {
                exactErrors.push(error instanceof Error ? error.message : String(error));
                return { hits: [] };
              }
            }

            const tasks: Array<Promise<IdeResearchExactHit[]>> = [
              ...exactQueries.map(async (query) =>
                (await ide.search(rootPath, query, { maxResults })).map((hit) => ({ ...hit, kind: 'text' as const }))
              ),
              ...exactSymbols.map(async (symbol) =>
                (await ide.findDefinition(rootPath, symbol, maxResults)).map((hit) => ({
                  ...hit,
                  kind: 'definition' as const,
                }))
              ),
              ...exactSymbols.map(async (symbol) =>
                (await ide.findReferences(rootPath, symbol, maxResults)).map((hit) => ({
                  ...hit,
                  kind: 'reference' as const,
                }))
              ),
            ];
            const settled = await Promise.allSettled(tasks);
            const hits: IdeResearchExactHit[] = [];
            for (const result of settled) {
              if (result.status === 'fulfilled') hits.push(...result.value);
              else exactErrors.push(result.reason instanceof Error ? result.reason.message : String(result.reason));
            }
            return { hits: hits.slice(0, maxResults) };
          };

          const collectRepositoryIdentity = async (): Promise<string | undefined> => {
            if (!plan.includeRepositoryOverview) return undefined;
            const entries = await ide.listDir(rootPath, { maxResults: 200 });
            const rootFiles = new Map(
              entries.filter((entry) => !entry.isDir).map((entry) => [entry.name.toLocaleLowerCase(), entry])
            );
            const identityName = REPOSITORY_IDENTITY_FILES.find((name) => rootFiles.has(name.toLocaleLowerCase()));
            if (!identityName) return undefined;
            const entry = rootFiles.get(identityName.toLocaleLowerCase());
            if (!entry) return undefined;
            const source = await ide.readFile(entry.fullPath, { all: true, lineNumbers: false });
            if (source.binary) return undefined;
            return renderRepositoryIdentityEvidence(entry.name, source.text);
          };

          const semanticMapLimit = plan.includeRepositoryOverview
            ? Math.min(24, Math.max(fileLimit, fileLimit * 3))
            : fileLimit;
          const [mapResult, exactResult, repositoryMapResult, repositoryIdentityResult] = await Promise.allSettled([
            ide.map(rootPath, 'intent', plan.query, semanticMapLimit),
            collectExact(),
            plan.includeRepositoryOverview
              ? ide.map(rootPath, 'repo', undefined, Math.min(6, fileLimit))
              : Promise.resolve(undefined),
            collectRepositoryIdentity(),
          ]);
          const graphMap: IdeMtuiResult =
            mapResult.status === 'fulfilled'
              ? mapResult.value
              : { summary: '(Intent graph map unavailable.)', stale: true };
          if (mapResult.status === 'rejected') {
            exactErrors.push(
              `Intent graph map failed: ${mapResult.reason instanceof Error ? mapResult.reason.message : String(mapResult.reason)}`
            );
          }
          const exact = exactResult.status === 'fulfilled' ? exactResult.value : { hits: [] };
          if (exactResult.status === 'rejected') {
            exactErrors.push(
              `Exact planner failed: ${exactResult.reason instanceof Error ? exactResult.reason.message : String(exactResult.reason)}`
            );
          }
          if (repositoryMapResult.status === 'rejected') {
            exactErrors.push(
              `Repository overview failed: ${repositoryMapResult.reason instanceof Error ? repositoryMapResult.reason.message : String(repositoryMapResult.reason)}`
            );
          }
          if (repositoryIdentityResult.status === 'rejected') {
            exactErrors.push(
              `Repository identity evidence failed: ${repositoryIdentityResult.reason instanceof Error ? repositoryIdentityResult.reason.message : String(repositoryIdentityResult.reason)}`
            );
          }
          const repositoryMap = repositoryMapResult.status === 'fulfilled' ? repositoryMapResult.value : undefined;
          const repositoryIdentityText =
            repositoryIdentityResult.status === 'fulfilled' ? repositoryIdentityResult.value : undefined;
          const repositoryOverview =
            repositoryMap?.details && typeof repositoryMap.details === 'object'
              ? (repositoryMap.details as Record<string, unknown>)['overview']
              : undefined;
          const repositoryOverviewText = repositoryOverview
            ? clipToChars(JSON.stringify(repositoryOverview, null, 2), 4_000, '\n[repository overview clipped]')
            : undefined;

          type Candidate = {
            path: string;
            score: number;
            graphOnly: boolean;
            exactHits: IdeResearchExactHit[];
            stage?: ResearchFlowStage;
          };
          const byPath = new Map<string, Candidate>();
          const addCandidate = (
            rawPath: string,
            score: number,
            graphOnly: boolean,
            hit?: IdeResearchExactHit
          ): void => {
            const path = safeRelativeResearchPath(rootPath, rawPath);
            if (
              !path ||
              !isPathWithinResearchScope(path, plan.scope) ||
              (!plan.includeTests && /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.(?:test|spec)\./i.test(path))
            ) {
              return;
            }
            const current = byPath.get(path) ?? { path, score: 0, graphOnly: true, exactHits: [] };
            current.score = Math.max(current.score, score);
            current.graphOnly = current.graphOnly && graphOnly;
            if (hit) current.exactHits.push(hit);
            byPath.set(path, current);
          };

          const staleExactPaths = new Set(
            (exact.stalePaths ?? [])
              .map((path) => safeRelativeResearchPath(rootPath, path))
              .filter((path): path is string => Boolean(path))
          );
          const currentExactHits = exact.hits.filter((hit) => {
            const path = safeRelativeResearchPath(rootPath, hit.file);
            return Boolean(path && isPathWithinResearchScope(path, plan.scope) && !staleExactPaths.has(path));
          });
          for (const [index, hit] of currentExactHits.entries()) {
            const exactBase = plan.includeRepositoryOverview
              ? hit.kind === 'definition' || hit.kind === 'reference'
                ? 180
                : 160
              : plan.mode === 'bug'
                ? usedBatchExact
                  ? 800
                  : 700
                : hit.kind === 'definition' || hit.kind === 'reference'
                  ? usedBatchExact
                    ? 580
                    : 500
                  : usedBatchExact
                    ? 500
                    : 360;
            addCandidate(hit.file, Math.max(80, exactBase - index), false, hit);
          }
          const graphFreshness =
            graphMap.details && typeof graphMap.details === 'object'
              ? (graphMap.details as Record<string, unknown>)['freshness']
              : undefined;
          const graphGloballyFresh =
            !graphMap.stale &&
            (!graphFreshness ||
              typeof graphFreshness !== 'object' ||
              (graphFreshness as Record<string, unknown>)['fresh'] !== false);
          const graphBase = graphGloballyFresh ? 600 : plan.includeRepositoryOverview ? 300 : 20;
          for (const [index, record] of candidateRecordsFrom(graphMap.details).entries()) {
            const rawPath = [record.path, record.filePath, record.file].find(
              (value): value is string => typeof value === 'string'
            );
            if (rawPath) addCandidate(rawPath, Math.max(5, graphBase - index * 10), true);
          }
          if (effectiveTarget && /\.[A-Za-z0-9]+$/.test(effectiveTarget)) {
            addCandidate(effectiveTarget, 1_000, false);
          }

          const rankedCandidates = Array.from(byPath.values()).toSorted(
            (left, right) => right.score - left.score || left.path.localeCompare(right.path)
          );
          const candidates = (() => {
            if (!plan.includeRepositoryOverview || plan.mode !== 'flow') return rankedCandidates.slice(0, fileLimit);
            const selected: Candidate[] = [];
            const selectedPaths = new Set<string>();
            for (const stage of RESEARCH_FLOW_STAGES) {
              const routeAffinityScore = (item: Candidate): number => {
                const selectedStages = selected.filter((candidate) => candidate.stage);
                if (stage === 'ui-input') {
                  return Math.max(
                    0,
                    ...rankedCandidates
                      .filter((candidate) => researchFlowStageScore(candidate.path, 'response-ui') !== undefined)
                      .map((candidate) => researchRouteAffinity(item.path, candidate.path))
                  );
                }
                if (stage === 'process-bridge') {
                  return Math.max(
                    0,
                    ...rankedCandidates
                      .filter((candidate) => researchFlowStageScore(candidate.path, 'service-runtime') !== undefined)
                      .map((candidate) => researchRouteAffinity(item.path, candidate.path))
                  );
                }
                const relatedStages: Partial<Record<ResearchFlowStage, ResearchFlowStage[]>> = {
                  'service-runtime': ['process-bridge'],
                  persistence: ['process-bridge', 'service-runtime'],
                  'response-ui': ['ui-input'],
                };
                const related = selectedStages.filter((candidate) =>
                  (relatedStages[stage] ?? []).includes(candidate.stage as ResearchFlowStage)
                );
                return Math.max(0, ...related.map((candidate) => researchRouteAffinity(item.path, candidate.path)));
              };
              const candidate = rankedCandidates
                .filter((item) => !selectedPaths.has(item.path))
                .map((item) => ({
                  item,
                  stageScore: researchFlowStageScore(item.path, stage),
                  routeAffinity: routeAffinityScore(item),
                }))
                .filter(
                  (entry): entry is { item: Candidate; stageScore: number; routeAffinity: number } =>
                    entry.stageScore !== undefined
                )
                .toSorted(
                  (left, right) =>
                    right.item.score +
                      right.stageScore +
                      right.routeAffinity -
                      genericFlowPeripheralPenalty(right.item.path) -
                      (left.item.score +
                        left.stageScore +
                        left.routeAffinity -
                        genericFlowPeripheralPenalty(left.item.path)) || left.item.path.localeCompare(right.item.path)
                )[0]?.item;
              if (!candidate) continue;
              selected.push({ ...candidate, stage });
              selectedPaths.add(candidate.path);
            }
            const remaining = rankedCandidates
              .filter((candidate) => !selectedPaths.has(candidate.path))
              .toSorted(
                (left, right) =>
                  right.score -
                    genericFlowPeripheralPenalty(right.path) -
                    (left.score - genericFlowPeripheralPenalty(left.path)) || left.path.localeCompare(right.path)
              );
            if (selected.length === RESEARCH_FLOW_STAGES.length) return selected.slice(0, fileLimit);
            return [...selected, ...remaining].slice(0, fileLimit);
          })();
          sliceCharLimit = Math.min(
            8_000,
            Math.max(1_500, Math.floor(totalSliceBudgetChars / Math.max(1, candidates.length)))
          );
          let rejectedStaleCount = staleExactPaths.size;
          const slices = await Promise.all(
            candidates.map(async (candidate) => {
              try {
                const [compassResult, sourceResult] = await Promise.allSettled([
                  ide.compassRead(
                    rootPath,
                    candidate.path,
                    focusedResearchQuery(plan.query, candidate.stage),
                    lineLimit
                  ),
                  ide.readFile(absoluteResearchPath(rootPath, candidate.path), {
                    all: true,
                    lineNumbers: false,
                  }),
                ]);
                if (sourceResult.status === 'rejected') {
                  rejectedStaleCount++;
                  return undefined;
                }
                const sourceAnchorHits = findResearchSourceAnchorHits(
                  sourceResult.value.text,
                  candidate.stage,
                  plan.mode,
                  plan.query
                );
                const anchorHits =
                  sourceAnchorHits.length > 0
                    ? sourceAnchorHits
                    : selectResearchAnchorHits(candidate.exactHits, candidate.stage);
                const exactMatchText = anchorHits.map((hit) => `${hit.line}: ${hit.text}`).join('\n');
                const sourceWindowText = buildResearchSourceWindows(sourceResult.value.text, anchorHits, lineLimit);
                const compassText =
                  compassResult.status === 'fulfilled' && !compassResult.value.stale
                    ? compassResult.value.summary
                    : undefined;
                const gap =
                  compassResult.status === 'rejected'
                    ? `Compass failed for ${candidate.path}: ${compassResult.reason instanceof Error ? compassResult.reason.message : String(compassResult.reason)}`
                    : compassResult.value.stale
                      ? `Stale Compass evidence rejected for ${candidate.path}.`
                      : undefined;
                const evidenceSlice = clipSlice(
                  [
                    exactMatchText ? `Exact matches:\n${exactMatchText}` : '',
                    sourceWindowText ? `Current source excerpt:\n${sourceWindowText}` : '',
                    compassText ?? '[Compass evidence unavailable; current source excerpt above was verified]',
                  ]
                    .filter(Boolean)
                    .join('\n')
                );
                return {
                  path: candidate.path,
                  stage: candidate.stage,
                  stale: false,
                  summary: evidenceSlice.summary,
                  truncated: evidenceSlice.truncated,
                  conditions:
                    plan.mode === 'bug'
                      ? findResearchConditionEvidence(candidate.path, sourceResult.value.text, 16, plan.query)
                      : [],
                  gap,
                };
              } catch (error) {
                rejectedStaleCount++;
                exactErrors.push(
                  `Evidence assembly failed for ${candidate.path}: ${error instanceof Error ? error.message : String(error)}`
                );
                return undefined;
              }
            })
          );
          const verifiedSlices = slices.filter((slice): slice is NonNullable<typeof slice> => Boolean(slice));
          let wikiTestProfileText: string | undefined;
          if (plan.mode === 'bug' && deps.wikiTestIntelligence) {
            try {
              const profile = await deps.wikiTestIntelligence.plan({
                rootPath,
                intent: [intent, normalizedErrorText].filter(Boolean).join('\n'),
                targetFiles: [
                  ...new Set([
                    ...verifiedSlices.map((slice) => slice.path),
                    ...candidates.map((candidate) => candidate.path),
                  ]),
                ].slice(0, 12),
                symbols: plan.symbols,
                graphFresh: graphGloballyFresh,
              });
              if (profile) wikiTestProfileText = renderWikiTestProfile(profile);
            } catch (error) {
              exactErrors.push(
                `Wiki test profile unavailable: ${error instanceof Error ? error.message : String(error)}`
              );
            }
          }
          const conditionEvidence = verifiedSlices.flatMap((slice) => slice.conditions);
          const conditionContradictions = findResearchConditionContradictions(conditionEvidence);
          const rootCauseGate =
            plan.mode !== 'bug'
              ? []
              : [
                  '## Root-cause gate',
                  conditionContradictions.length > 0
                    ? 'Status: CROSS-LAYER CONTRADICTION FOUND. This is a high-priority causal candidate, not proof by itself.'
                    : conditionEvidence.length > 0
                      ? 'Status: CONDITION CANDIDATES FOUND. Root cause remains unconfirmed until one candidate reproduces the failure.'
                      : 'Status: UNRESOLVED. Do not edit yet; collect one targeted source read or deterministic reproduction.',
                  `Observed failure: ${normalizedErrorText ?? intent}`,
                  'Edit gate: state the exact file + line/symbol + condition, expected vs actual behavior, and a failing reproduction before changing code.',
                  ...(conditionContradictions.length > 0
                    ? [
                        '',
                        'Cross-layer contradictions:',
                        ...conditionContradictions
                          .slice(0, 6)
                          .flatMap((group, index) => [
                            `${index + 1}. ${group[0]?.subject ?? 'condition'} ${group[0]?.operator ?? ''} uses different boundaries:`,
                            ...group.slice(0, 6).map((item) => `   - ${item.path}:${item.line} — ${item.expression}`),
                          ]),
                      ]
                    : []),
                  ...(conditionEvidence.length > 0
                    ? [
                        '',
                        'Verified condition candidates:',
                        ...conditionEvidence
                          .slice(0, 18)
                          .map((item) => `- ${item.path}:${item.line} — ${item.expression}`),
                      ]
                    : []),
                  '',
                  'Verification contract: use a fast deterministic script first; after the edit rerun the identical script, then the focused framework test. Escalate to Quick Test only for runtime-only or cross-system evidence.',
                  '',
                ];
          const verifiedFlowStages = new Set(
            verifiedSlices.map((slice) => slice.stage).filter((stage): stage is ResearchFlowStage => Boolean(stage))
          );
          const missingFlowStages = candidates.some((candidate) => candidate.stage)
            ? RESEARCH_FLOW_STAGES.filter((stage) => !verifiedFlowStages.has(stage))
            : [];
          exactErrors.push(...verifiedSlices.map((slice) => slice.gap).filter((gap): gap is string => Boolean(gap)));
          const scopedGraphRecords = candidateRecordsFrom(graphMap.details).filter((record) => {
            const rawPath = [record.path, record.filePath, record.file].find(
              (value): value is string => typeof value === 'string'
            );
            const path = rawPath ? safeRelativeResearchPath(rootPath, rawPath) : undefined;
            return Boolean(path && isPathWithinResearchScope(path, plan.scope));
          });
          const graphMapText =
            plan.scope || plan.includeRepositoryOverview
              ? JSON.stringify(
                  {
                    ...(plan.scope ? { scope: plan.scope } : {}),
                    fresh: graphGloballyFresh,
                    route: candidates.map((candidate) => ({
                      path: candidate.path,
                      stage: candidate.stage ?? 'support',
                    })),
                    ...(plan.scope && !plan.includeRepositoryOverview ? { files: scopedGraphRecords } : {}),
                  },
                  null,
                  2
                )
              : graphMap.summary;
          const graphMapSummary = clipToChars(
            graphMapText,
            graphMapMaxChars,
            '\n[graph map clipped to research-pack budget]'
          );
          const componentClipped =
            graphMapSummary.length < graphMapText.length || verifiedSlices.some((slice) => slice.truncated);
          const focusedEvidence =
            verifiedSlices.length > 0
              ? verifiedSlices.flatMap((slice, index) => [
                  `### [E${index + 1}] ${slice.path}${slice.stage ? ` [stage=${slice.stage}]` : ''}${slice.stale ? ' [stale]' : ''}`,
                  slice.summary || '(No focused slice returned.)',
                ])
              : ['No verified file evidence was available.'];
          let debugKnowledgeText = '';
          if (currentWorkStatus) {
            let experienceMatches = [] as ReturnType<typeof selectExperienceMatches>;
            if (deps.experience) {
              try {
                const suggestions = await deps.experience.search(
                  rootPath,
                  {
                    symptom: normalizedErrorText ?? intent,
                    ...(normalizedErrorText ? { errorMessages: [normalizedErrorText] } : {}),
                    files: verifiedSlices.map((slice) => slice.path).slice(0, 12),
                  },
                  { topK: 5, minScore: 0.6 }
                );
                experienceMatches = selectExperienceMatches(suggestions);
              } catch (error) {
                exactErrors.push(`ExpBase lookup unavailable: ${String(error)}`);
              }
            }
            const externalKnowledge = decideExternalKnowledge({
              symptom: normalizedErrorText ?? intent,
              workStatus: currentWorkStatus,
              experienceMatches,
            });
            debugKnowledgeText = [
              renderWorkStatus(currentWorkStatus),
              '',
              renderKnowledgeDecision(experienceMatches, externalKnowledge),
            ].join('\n');
          }
          const pack = [
            '# MTUI research pack v2',
            `Mode: ${plan.mode}`,
            `Intent: ${intent}`,
            `Exact terms: ${plan.queries.join(', ') || '(none)'}`,
            `Symbols: ${plan.symbols.join(', ') || '(none)'}`,
            ...(candidates.some((candidate) => candidate.stage)
              ? [
                  `Flow coverage: ${candidates
                    .filter((candidate) => candidate.stage)
                    .map((candidate) => `${candidate.stage}=${candidate.path}`)
                    .join(' -> ')}`,
                  'Route policy: explain staged evidence in causal order; support files must not replace a staged route file.',
                ]
              : []),
            `Verified candidates inspected: ${verifiedSlices.length}/${candidates.length}`,
            ...(verifiedFlowStages.size > 0
              ? [
                  `Verified flow stages: ${RESEARCH_FLOW_STAGES.filter((stage) => verifiedFlowStages.has(stage)).join(' -> ')}`,
                ]
              : []),
            ...(missingFlowStages.length > 0 ? [`Missing flow stages: ${missingFlowStages.join(', ')}`] : []),
            !graphGloballyFresh
              ? 'Freshness: semantic graph stale; exact evidence ranked first and stale-only paths verified before use.'
              : 'Freshness: semantic graph current; exact evidence cross-check enabled.',
            '',
            ...(repositoryIdentityText ? ['## Verified repository identity', repositoryIdentityText, ''] : []),
            ...(repositoryOverviewText ? ['## Repository overview', repositoryOverviewText, ''] : []),
            ...rootCauseGate,
            ...(wikiTestProfileText ? [wikiTestProfileText, ''] : []),
            ...(debugKnowledgeText ? [debugKnowledgeText, ''] : []),
            '## Graph map',
            graphMapSummary,
            '',
            '## Verified evidence',
            ...focusedEvidence,
            ...(rejectedStaleCount > 0 ? ['', `Rejected stale candidates: ${rejectedStaleCount}`] : []),
            ...(exact.stalePaths?.length ? ['', `Exact index stale paths rejected: ${exact.stalePaths.length}`] : []),
            ...(exactErrors.length > 0 ? ['', '## Evidence gaps', ...exactErrors.map((error) => `- ${error}`)] : []),
            ...(componentClipped ? ['', '[some evidence slices clipped to their per-file budget]'] : []),
          ].join('\n');
          return boundedResearchPack(pack, researchPackMaxChars);
        },
        { bounded: true }
      );
      researchCache.set(key, { expiresAt: now + 45_000, result });
      void result.catch(() => {
        const current = researchCache.get(key);
        if (current?.result === result) researchCache.delete(key);
      });
      return result;
    }
  );

  // --- ide_map -------------------------------------------------------------
  server.tool(
    'ide_map',
    `Get a navigable MAP of the codebase from MTUI's Understand graph: top-level modules, their layers,
key files ranked by read-priority, and a recommended reading path. Use this to orient yourself in a
new repo or a large folder before diving in.

Input:
- rootPath: absolute repo root (required)
- scope: "repo" (whole project), "folder" (one folder), or "intent" (task-focused) (default "repo")
- target: folder path (for scope=folder) or intent text (for scope=intent)
- limit: max entries (optional).`,
    {
      rootPath: z.string().describe('Absolute repo root.'),
      scope: z.enum(['repo', 'folder', 'intent']).optional().describe('Map scope (default "repo").'),
      target: z.string().optional().describe('Folder path or intent text, depending on scope.'),
      limit: z.number().optional().describe('Max entries.'),
    },
    ({ rootPath, scope, target, limit }) =>
      guard(async () => {
        const r = await ide.map(rootPath, scope ?? 'repo', target, limit);
        return JSON.stringify({ summary: r.summary, stale: r.stale, details: r.details }, null, 2);
      })
  );

  // --- ide_analyze ---------------------------------------------------------
  server.tool(
    'ide_analyze',
    `Analyze the codebase with MTUI: detect languages + editor engines, or error-check a path. Run with
no target to get a language/engine overview; pass a target path to error-check that file/folder.

Input:
- rootPath: absolute repo root (required)
- target: optional file/folder path to error-check (omit for a language overview).`,
    {
      rootPath: z.string().describe('Absolute repo root.'),
      target: z.string().optional().describe('Optional path to error-check (omit for a language overview).'),
    },
    ({ rootPath, target }) =>
      guard(async () => {
        const r = await ide.analyze(rootPath, target);
        return JSON.stringify({ summary: r.summary, details: r.details }, null, 2);
      })
  );

  // --- ide_analyze_image ---------------------------------------------------
  server.tool(
    'ide_analyze_image',
    `Explicitly convert an image file into a VisualArtifact for agents/models that cannot read images
directly, or when you need a structured layout/color/text prompt. This tool is NOT run automatically
when the user sends an image; call it only when image understanding is needed. If no OCR/vision
analyzer is configured, it returns metadata, palette, geometry regions, and an honest limitation note.

Input:
- filePath: absolute path of the image file (required)
- mimeType: optional MIME type, e.g. image/png.`,
    {
      filePath: z.string().describe('Absolute path of the image file.'),
      mimeType: z.string().optional().describe('Optional MIME type, e.g. image/png.'),
    },
    ({ filePath, mimeType }) =>
      guard(async () => {
        const result = await ide.analyzeImage(filePath, mimeType);
        return JSON.stringify(result, null, 2);
      })
  );

  // --- ide_compact ---------------------------------------------------------
  server.tool(
    'ide_compact',
    `Compress a noisy build/test log down to the lines that matter (errors, warnings, failures, diffs)
using MTUI's compactor. Paste a long log and get back a focused excerpt, so you don't burn context on
thousands of "Compiling…" lines. Auto-detects the toolchain (vitest / tsc / cargo / pytest).

Input:
- rootPath: absolute repo root (required)
- input: the raw log/output text to compact (required)
- profile: optional toolchain hint ("vitest" | "tsc" | "cargo" | "pytest")
- maxLines: optional cap on output lines.`,
    {
      rootPath: z.string().describe('Absolute repo root.'),
      input: z.string().describe('Raw log/output text to compact.'),
      profile: z.string().optional().describe('Toolchain hint (vitest/tsc/cargo/pytest).'),
      maxLines: z.number().optional().describe('Cap on output lines.'),
    },
    ({ rootPath, input, profile, maxLines }) =>
      guard(async () => {
        const r = await ide.compact(rootPath, input, profile, maxLines);
        return r.summary;
      })
  );

  // --- tomny_* aliases ------------------------------------------------------
  // Agent-facing Tomny names. Keep ide_* stable for existing ACP/Codex/Omni
  // clients, while giving new Tomny agents a first-class tool vocabulary.
  server.tool(
    'tomny_glob',
    `Tomny file finder. Alias of ide_glob/ide_list_dir for finding files by glob pattern.
The directory and pattern are required so the model receives an executable schema instead of a tolerant
shape that can omit the workspace target.`,
    {
      dir: requiredString('Absolute path of the folder to search.'),
      pattern: requiredString('Glob pattern, e.g. "**/*.ts".'),
      recursive: nullableBoolean('Walk all subdirectories (default true).'),
      maxResults: nullableNumber('Cap on entries returned.'),
    },
    ({ dir, pattern, recursive, maxResults }) =>
      guard(async () => {
        const searchDir = dir;
        const glob = pattern;
        const entries = await ide.listDir(searchDir, {
          glob,
          recursive: optionalBoolean(recursive) ?? true,
          maxResults: optionalNumber(maxResults),
        });
        const files = entries.filter((e) => !e.isDir);
        if (files.length === 0) return 'No files match the pattern.';
        return files.map((e) => e.relativePath ?? e.fullPath ?? e.name).join('\n');
      })
  );

  server.tool(
    'tomny_read',
    `Tomny file reader. Alias of ide_read_file. filePath is required; only range and formatting controls are optional.`,
    {
      filePath: requiredString('Absolute path of the file to read.'),
      all: nullableBoolean('Return the entire file with no truncation.'),
      from: nullableNumber('Start line (1-based, inclusive).'),
      to: nullableNumber('End line (1-based, inclusive).'),
      maxLines: nullableNumber('Cap on returned lines.'),
      maxBytes: nullableNumber('Cap on returned characters.'),
      lineNumbers: nullableBoolean('Prefix each line with its line number.'),
    },
    ({ filePath, all, from, to, maxLines, maxBytes, lineNumbers }) =>
      guard(
        async () => {
          const r = await ide.readFile(nonEmptyString(filePath, 'filePath'), {
            all: optionalBoolean(all),
            from: optionalNumber(from),
            to: optionalNumber(to),
            maxLines: optionalNumber(maxLines),
            maxBytes: optionalNumber(maxBytes),
            lineNumbers: optionalBoolean(lineNumbers),
          });
          return renderIdeReadResult(nonEmptyString(filePath, 'filePath'), r);
        },
        { bounded: all === true || (from !== null && from !== undefined) || (to !== null && to !== undefined) }
      )
  );

  server.tool(
    'tomny_search',
    `Tomny content search. Alias of ide_search/ide_grep. rootPath and query are required; pattern remains a compatibility alias only.`,
    {
      rootPath: requiredString('Absolute path of the repo/folder to search.'),
      query: requiredString('Text or pattern to find.'),
      pattern: nullableString('Deprecated compatibility alias for query.'),
      glob: nullableString('Glob pattern restricting which files are searched.'),
      regex: nullableBoolean('Treat the query as a regular expression.'),
      wholeWord: nullableBoolean('Match whole words only.'),
      caseSensitive: nullableBoolean('Case-sensitive match.'),
      maxResults: nullableNumber('Cap on the number of matches.'),
    },
    ({ rootPath, query, pattern, glob, regex, wholeWord, caseSensitive, maxResults }) =>
      guard(async () => {
        const needle = optionalString(query) ?? optionalString(pattern);
        if (!needle) throw new Error('query or pattern is required.');
        return renderSearchHits(
          await ide.search(nonEmptyString(rootPath, 'rootPath'), needle, {
            glob: optionalString(glob),
            regex: optionalBoolean(regex),
            wholeWord: optionalBoolean(wholeWord),
            caseSensitive: optionalBoolean(caseSensitive),
            maxResults: optionalNumber(maxResults),
          })
        );
      })
  );

  server.tool(
    'tomny_context',
    `Tomny context finder. Alias of ide_context for ranking files relevant to an intent.`,
    {
      rootPath: requiredString('Absolute repo root.'),
      intent: requiredString('Natural-language task or concern.'),
      limit: nullableNumber('Max candidates.'),
    },
    ({ rootPath, intent, limit }) =>
      guard(
        async () =>
          (
            await ide.context(
              nonEmptyString(rootPath, 'rootPath'),
              nonEmptyString(intent, 'intent'),
              optionalNumber(limit)
            )
          ).summary
      )
  );

  server.tool(
    'tomny_map',
    `Tomny codebase map. Alias of ide_map.`,
    {
      rootPath: requiredString('Absolute repo root.'),
      scope: z.enum(['repo', 'folder', 'intent']).nullable().optional().describe('Map scope (default "repo").'),
      target: nullableString('Folder path or intent text, depending on scope.'),
      limit: nullableNumber('Max entries.'),
    },
    ({ rootPath, scope, target, limit }) =>
      guard(async () => {
        const r = await ide.map(
          nonEmptyString(rootPath, 'rootPath'),
          scope ?? 'repo',
          optionalString(target),
          optionalNumber(limit)
        );
        return JSON.stringify({ summary: r.summary, stale: r.stale, details: r.details }, null, 2);
      })
  );

  server.tool(
    'tomny_analyze',
    `Tomny repository analyzer. Alias of ide_analyze.`,
    {
      rootPath: requiredString('Absolute repo root.'),
      target: nullableString('Optional path to error-check.'),
    },
    ({ rootPath, target }) =>
      guard(async () => {
        const r = await ide.analyze(nonEmptyString(rootPath, 'rootPath'), optionalString(target));
        return JSON.stringify({ summary: r.summary, details: r.details }, null, 2);
      })
  );

  server.tool(
    'tomny_analyze_image',
    `Tomny surface-neutral image analyzer. Call explicitly when the selected model cannot inspect an image
or when structured layout, text, color, geometry, and hierarchy are required. It is never invoked merely
because an image was attached.`,
    {
      filePath: requiredString('Absolute path of the image file.'),
      mimeType: nullableString('Optional MIME type, e.g. image/png.'),
    },
    ({ filePath, mimeType }) =>
      guard(async () =>
        JSON.stringify(await ide.analyzeImage(nonEmptyString(filePath, 'filePath'), optionalString(mimeType)), null, 2)
      )
  );

  server.tool(
    'tomny_visual_analyze',
    `Tomny visual analyzer. Alias of ide_analyze_image.`,
    {
      filePath: requiredString('Absolute path of the image file.'),
      mimeType: nullableString('Optional MIME type, e.g. image/png.'),
    },
    ({ filePath, mimeType }) =>
      guard(async () =>
        JSON.stringify(await ide.analyzeImage(nonEmptyString(filePath, 'filePath'), optionalString(mimeType)), null, 2)
      )
  );

  server.tool(
    'tomny_compact',
    `Tomny log compactor. Alias of ide_compact.`,
    {
      rootPath: requiredString('Absolute repo root.'),
      input: z.string().describe('Raw log/output text to compact. Empty string is accepted.'),
      profile: nullableString('Toolchain hint (vitest/tsc/cargo/pytest).'),
      maxLines: nullableNumber('Cap on output lines.'),
    },
    ({ rootPath, input, profile, maxLines }) =>
      guard(async () => {
        const r = await ide.compact(
          nonEmptyString(rootPath, 'rootPath'),
          input ?? '',
          optionalString(profile),
          optionalNumber(maxLines)
        );
        return r.summary;
      })
  );

  server.tool(
    'tomny_command',
    `Tomny guarded shell command. Dangerous alias of ide_command; use only when structured Tomny tools do
not fit.`,
    {
      rootPath: requiredString('Absolute repo root.'),
      command: requiredString('Command line to run.'),
      cwd: nullableString('Working directory for this run.'),
      timeoutMs: nullableNumber('Hard timeout in ms before the command is killed.'),
      secretAliases: z
        .array(z.string())
        .max(16)
        .optional()
        .describe('Secret Context aliases injected only as child-process environment variables.'),
      secretComboIds: z
        .array(z.string())
        .max(8)
        .optional()
        .describe('Secret Context Combo IDs whose complete key sets are injected into the child process.'),
    },
    ({ rootPath, command, cwd, timeoutMs, secretAliases, secretComboIds }) =>
      guard(async () => {
        const result = await runSecretAwareCommand(
          nonEmptyString(rootPath, 'rootPath'),
          nonEmptyString(command, 'command'),
          {
            cwd: optionalString(cwd),
            timeoutMs: optionalNumber(timeoutMs),
            secretAliases,
            secretComboIds,
          }
        );
        const status = result.timedOut
          ? `TIMED OUT after ${result.durationMs}ms (killed)`
          : `exit ${result.code} in ${result.durationMs}ms`;
        const parts = [`[${status}]`];
        if (result.stdout.trim()) parts.push(`--- stdout ---\n${result.stdout.trimEnd()}`);
        if (result.stderr.trim()) parts.push(`--- stderr ---\n${result.stderr.trimEnd()}`);
        if (!result.stdout.trim() && !result.stderr.trim()) parts.push('(no output)');
        if (result.firewallFindings.length > 0) {
          parts.push(`--- secret firewall ---\n${JSON.stringify({ findings: result.firewallFindings }, null, 2)}`);
        }
        return parts.join('\n');
      })
  );

  // --- ide_test_script -----------------------------------------------------
  server.tool(
    'ide_test_script',
    `Run one bounded, deterministic Python assertion script as the fast verification layer for debugging.
Use phase="reproduce" before editing: an AssertionError is the expected proof and opens the edit gate.
Run the identical script with phase="post-fix" after editing: exit 0 is required. Then run the focused
framework test/typecheck. A Python exception is classified as script-error and never counts as reproduction.

This is intentionally smaller and faster than Quick Test. Use ide_quick_test only when the bug needs live
network, console, exception, interaction, screenshot, native-device, or cross-process evidence.

Input:
- rootPath: absolute repo root (required)
- script: Python source containing deterministic assertions (required, max 12000 chars)
- phase: reproduce | post-fix | regression (required)
- cwd: optional working directory for this run (defaults to rootPath)
- timeoutMs: bounded timeout (default 15000, max 120000).`,
    {
      rootPath: requiredString('Absolute repo root.'),
      script: z.string().min(1).max(12_000).describe('Deterministic Python assertion script.'),
      phase: z.enum(['reproduce', 'post-fix', 'regression']).describe('Verification phase.'),
      cwd: z.string().optional().describe('Working directory for this run (defaults to rootPath).'),
      timeoutMs: z.number().int().min(500).max(120_000).optional().describe('Timeout in ms (default 15000).'),
    },
    ({ rootPath, script, phase, cwd, timeoutMs }) =>
      guard(async () => {
        const interpreters = ['python', 'python3', 'py -3'];
        let interpreter = interpreters[0];
        let result = await runSecretAwareCommand(rootPath, buildFastPythonCommand(interpreter, script), {
          cwd,
          timeoutMs: timeoutMs ?? 15_000,
        });
        for (const fallback of interpreters.slice(1)) {
          if (!pythonInterpreterMissing(result.code, result.stderr, result.stdout)) break;
          interpreter = fallback;
          // eslint-disable-next-line no-await-in-loop -- bounded interpreter fallback, at most three attempts
          result = await runSecretAwareCommand(rootPath, buildFastPythonCommand(interpreter, script), {
            cwd,
            timeoutMs: timeoutMs ?? 15_000,
          });
        }
        const verdict = classifyFastTest(phase, result);
        const verificationIdentity = createFailureFingerprint('ide_test_script', script);
        if (phase === 'reproduce') {
          workStatus.start(rootPath, { intent: 'fast reproduction', kind: 'bug_fix' });
        }
        const outcome = verdict.gateSatisfied
          ? phase === 'reproduce'
            ? 'failed'
            : 'passed'
          : verdict.classification === 'assertion-still-failing'
            ? 'failed'
            : 'inconclusive';
        const currentWorkStatus = workStatus.observe(rootPath, {
          identity: verificationIdentity,
          phase,
          outcome,
          fingerprint: createFailureFingerprint(result.stderr, result.stdout),
          summary: `${verdict.classification}; exit=${result.code}; duration=${result.durationMs}ms`,
        });
        let experienceMatches = [] as ReturnType<typeof selectExperienceMatches>;
        if (deps.experience && phase !== 'reproduce' && outcome !== 'inconclusive') {
          try {
            const observed = await deps.experience.verifyOutcome(
              rootPath,
              {
                command: `ide_test_script:${verificationIdentity.slice(0, 120)}`,
                errorText: [result.stderr, result.stdout].filter(Boolean).join('\n').slice(0, 8_000) || undefined,
              },
              outcome
            );
            experienceMatches = selectExperienceMatches(observed.suggestions);
          } catch {
            // Debug memory is advisory; verification remains authoritative.
          }
        }
        const externalKnowledge = decideExternalKnowledge({
          symptom: [result.stderr, result.stdout, verdict.classification].filter(Boolean).join(' '),
          workStatus: currentWorkStatus,
          experienceMatches,
        });
        return JSON.stringify(
          {
            phase,
            gateSatisfied: verdict.gateSatisfied,
            classification: verdict.classification,
            interpreter,
            exitCode: result.code,
            timedOut: result.timedOut,
            durationMs: result.durationMs,
            stdout: clipToChars(result.stdout.trimEnd(), 8_000, '\n[stdout clipped]'),
            stderr: clipToChars(result.stderr.trimEnd(), 8_000, '\n[stderr clipped]'),
            secretFirewallFindings: result.firewallFindings,
            workStatus: currentWorkStatus,
            recovery: renderWorkStatus(currentWorkStatus),
            debugKnowledge: renderKnowledgeDecision(experienceMatches, externalKnowledge),
            next:
              phase === 'reproduce'
                ? verdict.gateSatisfied
                  ? 'Root-cause edit gate opened: record exact evidence, apply the smallest fix, then rerun this script as post-fix.'
                  : 'Do not edit yet. Repair the reproduction or collect deeper runtime evidence.'
                : verdict.gateSatisfied
                  ? 'Run the focused framework test/typecheck; use Quick Test only if runtime behavior still needs proof.'
                  : 'Fix is not verified. Reopen diagnosis before making further edits.',
          },
          null,
          2
        );
      })
  );

  // --- ide_command ---------------------------------------------------------
  server.tool(
    'ide_command',
    `Run an ARBITRARY shell command under guard rails — the LAST-RESORT escape hatch for work no
dedicated ide_* tool models. You MUST try the structured IDE tools first and only call ide_command
when none of them fit:
- Search file contents → ide_search
- Find files by name/glob → ide_glob
- List directory entries → ide_list_dir
- Read a file → ide_read_file
- Edit a file → team_edit_file
- Write a new file → team_write_file
- Understand a file/folder → ide_summary / ide_info
- Explore relevant code → ide_context / ide_compass / ide_map
- Run tests/build and the output is huge → ide_compact

Allowed use cases for ide_command: package-manager installs (npm/bun install), build scripts
(npm run build), git operations, one-off commands that have no ide_* equivalent. Never use
ide_command for simple read/search/list/edit tasks that the structured tools cover.

Unlike a raw shell this CANNOT hang your session and CANNOT flood your context: every run has a hard
timeout, interactive prompts are disabled (a command waiting for input fails fast), and output is
byte/line capped (pipe a long log through ide_compact for the meaningful lines).

There is no persistent working directory: instead of \`cd abc && x\`, pass cwd="<root>/abc" and
command="x". The command string still runs through a shell, so pipes, &&, and globs work.

Input:
- rootPath: absolute repo root (required; also the default working directory)
- command: the command line to run (required)
- cwd: working directory for THIS run (optional; defaults to rootPath)
- timeoutMs: hard timeout before the command is killed (optional; default 60000)
- secretAliases: optional individual Secret Context aliases.
- secretComboIds: optional Combo IDs; every key in each Combo is injected in one operation. Use
  the variable name in the command or code, never a secret value. Tool output is redacted.`,
    {
      rootPath: z.string().describe('Absolute repo root (also the default working directory).'),
      command: z.string().describe('The command line to run (pipes / && / globs allowed).'),
      cwd: z.string().optional().describe('Working directory for this run (defaults to rootPath).'),
      timeoutMs: z.number().optional().describe('Hard timeout in ms before the command is killed (default 60000).'),
      secretAliases: z
        .array(z.string())
        .max(16)
        .optional()
        .describe('Secret Context aliases injected only as child-process environment variables.'),
      secretComboIds: z
        .array(z.string())
        .max(8)
        .optional()
        .describe('Secret Context Combo IDs whose complete key sets are injected into the child process.'),
    },
    ({ rootPath, command, cwd, timeoutMs, secretAliases, secretComboIds }) =>
      guard(async () => {
        const r = await runSecretAwareCommand(rootPath, command, {
          cwd,
          timeoutMs,
          secretAliases,
          secretComboIds,
        });
        const status = r.timedOut
          ? `TIMED OUT after ${r.durationMs}ms (killed)`
          : `exit ${r.code} in ${r.durationMs}ms`;
        const parts = [`[${status}]`];
        if (r.stdout.trim().length > 0) parts.push(`--- stdout ---\n${r.stdout.trimEnd()}`);
        if (r.stderr.trim().length > 0) parts.push(`--- stderr ---\n${r.stderr.trimEnd()}`);
        if (r.stdout.trim().length === 0 && r.stderr.trim().length === 0) parts.push('(no output)');
        if (r.firewallFindings.length > 0) {
          parts.push(`--- secret firewall ---\n${JSON.stringify({ findings: r.firewallFindings }, null, 2)}`);
        }
        let commandExperienceMatches = [] as ReturnType<typeof selectExperienceMatches>;
        if (deps.experience) {
          try {
            const errorText = [r.stderr, r.stdout]
              .map((text) => text.trim())
              .filter((text) => text.length > 0)
              .join('\n')
              .slice(0, 8_000);
            const observed = await deps.experience.verifyOutcome(
              rootPath,
              {
                command,
                errorText: errorText || undefined,
                errorMessages: errorText ? [errorText] : undefined,
              },
              r.code === 0 && !r.timedOut ? 'passed' : 'failed'
            );
            if (observed.suggestions.length > 0) {
              parts.push(`--- ExpBase lessons after ${observed.decision.reason} ---`);
              parts.push(JSON.stringify(observed.suggestions, null, 2));
              commandExperienceMatches = selectExperienceMatches(observed.suggestions);
            }
          } catch {
            // ExpBase is advisory; a memory failure must not hide command output.
          }
        }
        const activeWork = workStatus.get(rootPath);
        if (activeWork?.kind === 'bug_fix' && activeWork.mode !== 'complete') {
          const identity = createFailureFingerprint('ide_command', command);
          const failed = r.code !== 0 || r.timedOut;
          const hasBaseline = Boolean(activeWork.baselineByIdentity[identity]);
          const updated = workStatus.observe(rootPath, {
            identity,
            phase: failed && !hasBaseline ? 'reproduce' : hasBaseline ? 'post-fix' : 'command',
            outcome: failed ? 'failed' : 'passed',
            fingerprint: createFailureFingerprint(String(r.code), r.stderr, r.stdout),
            summary: `${status}; command=${command.slice(0, 240)}`,
          });
          const externalKnowledge = decideExternalKnowledge({
            symptom: [r.stderr, r.stdout, command].filter(Boolean).join(' '),
            workStatus: updated,
            experienceMatches: commandExperienceMatches,
          });
          parts.push(`--- debugging control plane ---\n${renderWorkStatus(updated)}`);
          if (updated.mode !== 'direct' || commandExperienceMatches.length > 0 || externalKnowledge.recommended) {
            parts.push(renderKnowledgeDecision(commandExperienceMatches, externalKnowledge));
          }
        }
        return parts.join('\n');
      })
  );
  // --- terminal_run --------------------------------------------------------
  if (deps.terminal) {
    const terminal = deps.terminal;
    server.tool(
      'terminal_run',
      `Run one local command for rescue/debugging. Commands are executed without a shell by default; pass
PowerShell, cmd, bash, or another shell explicitly when shell behavior is required.

Input:
- command: executable to run (required)
- args: optional argument array
- cwd: optional working directory; defaults to sidecar working directory
- timeoutMs: optional timeout, capped by the sidecar implementation.`,
      {
        command: z.string().describe('Executable to run.'),
        args: z.array(z.string()).optional().describe('Arguments passed to the executable.'),
        cwd: z.string().optional().describe('Working directory.'),
        timeoutMs: z.number().optional().describe('Timeout in milliseconds.'),
        maxBytes: z.number().optional().describe('Maximum stdout/stderr bytes returned per stream.'),
      },
      ({ command, args, cwd, timeoutMs, maxBytes }) =>
        guard(async () => renderTerminalResult(await terminal.run(command, args, { cwd, timeoutMs }), maxBytes))
    );
  }

  // --- git_* ---------------------------------------------------------------
  if (deps.git) {
    const git = deps.git;
    server.tool(
      'git_status',
      `Show the repository status using git status --short --branch.

Input:
- rootPath: absolute path of the Git repository (required).`,
      { rootPath: z.string().describe('Absolute path of the Git repository.') },
      ({ rootPath }) => guard(async () => renderTerminalResult(await git.status(rootPath)))
    );

    server.tool(
      'git_diff',
      `Show a Git diff for rescue inspection.

Input:
- rootPath: absolute path of the Git repository (required)
- staged: when true, show staged diff
- path: optional pathspec
- maxBytes: optional output cap per stream.`,
      {
        rootPath: z.string().describe('Absolute path of the Git repository.'),
        staged: z.boolean().optional().describe('Show staged diff.'),
        path: z.string().optional().describe('Optional pathspec.'),
        maxBytes: z.number().optional().describe('Maximum stdout/stderr bytes returned per stream.'),
      },
      ({ rootPath, staged, path, maxBytes }) =>
        guard(async () => renderTerminalResult(await git.diff(rootPath, { staged, path, maxBytes }), maxBytes))
    );

    server.tool(
      'git_log',
      `Show recent Git commits for orientation.

Input:
- rootPath: absolute path of the Git repository (required)
- maxCount: optional number of commits, default 10.`,
      {
        rootPath: z.string().describe('Absolute path of the Git repository.'),
        maxCount: z.number().optional().describe('Number of commits to show.'),
      },
      ({ rootPath, maxCount }) => guard(async () => renderTerminalResult(await git.log(rootPath, maxCount)))
    );
  }

  // --- ide_quick_test ------------------------------------------------------
  // Only exposed when a Quick Test runner is injected (production wiring).
  if (deps.quickTest) {
    const quickTest = deps.quickTest;
    server.tool(
      'ide_quick_test',
      `Run a bounded "Quick Test" session and get the runtime trace + the suspected source files mapped
to the repo's code graph. This is the "run the app, watch what breaks" capability: it records DOM
clicks / network / console / exceptions (web) or the app's log stream (android/windows) for a short
window, stopping early as soon as the first error appears.

You are expected to EXERCISE the app yourself during the window (e.g. navigate a page with the
browser-control tools, or tap around an emulator). This tool is the passive recorder + code mapper.

Input:
- platform: 'web' | 'android' | 'windows' (required)
- rootPath: absolute repo root the trace maps against (required)
- target: android device serial OR Windows .exe path (ignored for web)
- durationMs: observation window in ms (default 8000, max 60000)
- captureScreenshot: capture one final web screenshot as evidence (optional, default true)
- phase: optional reproduce | post-fix | regression verification phase

Returns JSON: the first error (if any), the interaction/log path, and the suspected files.`,
      {
        platform: z.enum(['web', 'android', 'windows']).describe('Target platform to observe.'),
        rootPath: z.string().describe('Absolute repo root the trace is mapped against.'),
        target: z.string().optional().describe('Android device serial or Windows .exe path (ignored for web).'),
        durationMs: z.number().optional().describe('Observation window in ms (default 8000, max 60000).'),
        captureScreenshot: z.boolean().optional().describe('Capture one final web screenshot (default true).'),
        phase: z
          .enum(['reproduce', 'post-fix', 'regression'])
          .optional()
          .describe('Optional verification phase; enables WorkStatus progress tracking.'),
      },
      ({ platform, rootPath, target, durationMs, captureScreenshot, phase }) =>
        guard(async () => {
          const { trace, contextPack, screenshotPath } = await quickTest.runSession({
            platform,
            rootPath,
            target,
            durationMs,
            captureScreenshot,
          });
          const networkFailures = trace.events
            .filter(
              (event) =>
                event.kind === 'network' &&
                ((typeof event['status'] === 'number' && event['status'] >= 400) || Boolean(event['error']))
            )
            .slice(0, 20);
          const consoleErrors = trace.events
            .filter(
              (event) =>
                (event.kind === 'console' && /error|assert/i.test(String(event['level'] ?? event['text'] ?? ''))) ||
                event.kind === 'exception'
            )
            .slice(0, 20);
          let observedWorkStatus = workStatus.get(rootPath);
          if (phase) {
            if (phase === 'reproduce') workStatus.start(rootPath, { intent: 'runtime reproduction', kind: 'bug_fix' });
            const evidenceText = JSON.stringify({ firstError: trace.firstError, networkFailures, consoleErrors });
            const outcome =
              phase === 'reproduce'
                ? trace.firstError || networkFailures.length > 0 || consoleErrors.length > 0
                  ? 'failed'
                  : 'inconclusive'
                : trace.firstError || networkFailures.length > 0 || consoleErrors.length > 0
                  ? 'failed'
                  : 'passed';
            observedWorkStatus = workStatus.observe(rootPath, {
              identity: createFailureFingerprint('ide_quick_test', platform, target),
              phase,
              outcome,
              fingerprint: createFailureFingerprint(evidenceText),
              summary: `Quick Test ${phase}: ${outcome}; ${trace.events.length} events`,
            });
          }
          const summary = {
            platform: trace.platform,
            durationMs: trace.stoppedAt - trace.startedAt,
            eventCount: trace.events.length,
            evidenceCounts: {
              network: trace.events.filter((event) => event.kind === 'network').length,
              console: trace.events.filter((event) => event.kind === 'console').length,
              exception: trace.events.filter((event) => event.kind === 'exception').length,
            },
            firstError: trace.firstError,
            networkFailures,
            consoleErrors,
            screenshotPath: screenshotPath ?? null,
            suspectedFiles: contextPack?.slices.map((s) => ({ path: s.path, layer: s.layer })) ?? [],
            context: contextPack?.renderedContext ?? null,
            ...(phase && observedWorkStatus
              ? {
                  phase,
                  workStatus: observedWorkStatus,
                  recovery: renderWorkStatus(observedWorkStatus),
                }
              : {}),
          };
          return JSON.stringify(summary, null, 2);
        })
    );
  }

  // --- ide_quick_test_* (saved scenarios) ----------------------------------
  if (deps.quickTestScenarios) {
    const scenarios = deps.quickTestScenarios;
    const rootPathSchema = z
      .string()
      .trim()
      .min(1)
      .max(32_768)
      .describe('Absolute workspace root containing the saved scenario.');
    const idSchema = z
      .string()
      .trim()
      .min(1)
      .max(256)
      .regex(/^[a-zA-Z0-9_.:-]+$/, 'Use only letters, numbers, dot, underscore, colon or dash.');
    const modeSchema = z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('full') }).strict(),
      z.object({ kind: z.literal('from-step'), stepIndex: z.number().int().min(0).max(9_999) }).strict(),
      z.object({ kind: z.literal('single-step'), stepIndex: z.number().int().min(0).max(9_999) }).strict(),
    ]);
    const inputOverridesSchema = z
      .record(z.string().min(1).max(256), z.string().max(4_096))
      .refine((value) => Object.keys(value).length <= 50, 'At most 50 input overrides are allowed.');

    server.tool(
      'ide_quick_test_list',
      `List saved Quick Test replay scenarios for one workspace. Use the returned scenario id with
ide_quick_test_describe before running it. Results are bounded to at most 100 scenarios.`,
      {
        rootPath: rootPathSchema,
        platform: z.enum(['web', 'android', 'windows']).optional().describe('Optional platform filter.'),
        limit: z.number().int().min(1).max(100).default(50).describe('Maximum scenarios to return (default 50).'),
      },
      ({ rootPath, platform, limit }) => quickTestResult(() => scenarios.list({ rootPath, platform, limit }))
    );

    server.tool(
      'ide_quick_test_describe',
      `Inspect one saved Quick Test scenario, including its ordered replay steps, before running it.
This does not execute the application.`,
      {
        rootPath: rootPathSchema,
        scenarioId: idSchema.describe('Scenario id from ide_quick_test_list.'),
      },
      ({ rootPath, scenarioId }) => quickTestResult(() => scenarios.describe({ rootPath, scenarioId }))
    );

    server.tool(
      'ide_quick_test_run',
      `Start an asynchronous replay of a saved Quick Test scenario. The backend performs the recorded
steps without manual mouse/keyboard control and returns a run id; poll ide_quick_test_status until the
run reaches passed, failed or cancelled. mode defaults to the full scenario. inputOverrides is an
EPHEMERAL stepId-to-value map for redacted inputs: values are passed only to the runner in memory and
must never be persisted or returned. Obtain secrets from session memory or secure user-provided
context; never guess credentials.`,
      {
        rootPath: rootPathSchema,
        scenarioId: idSchema.describe('Scenario id from ide_quick_test_list.'),
        target: z
          .string()
          .trim()
          .min(1)
          .max(4096)
          .optional()
          .describe('Optional native target override: Android serial or Windows .exe path.'),
        tabId: z.string().trim().min(1).max(256).optional().describe('Optional existing Quick Test tab id.'),
        mode: modeSchema.default({ kind: 'full' }).describe('Run the full scenario, from one step, or one step only.'),
        timeoutMs: z
          .number()
          .int()
          .min(1_000)
          .max(300_000)
          .default(120_000)
          .describe('Hard run timeout in milliseconds.'),
        inputOverrides: inputOverridesSchema
          .optional()
          .describe('Ephemeral redacted-input values keyed by replay step id; never persisted or echoed.'),
      },
      ({ rootPath, scenarioId, target, tabId, mode, timeoutMs, inputOverrides }) =>
        quickTestResult(() =>
          scenarios.run({
            rootPath,
            scenarioId,
            target,
            tabId,
            mode: mode as QuickTestScenarioRunMode,
            timeoutMs,
            inputOverrides,
          })
        )
    );

    server.tool(
      'ide_quick_test_status',
      `Poll an asynchronous saved-scenario run. Returns structured status plus failure evidence when
available. Stop polling after passed, failed or cancelled.`,
      {
        rootPath: rootPathSchema,
        runId: idSchema.describe('Run id returned by ide_quick_test_run.'),
      },
      ({ rootPath, runId }) => quickTestResult(() => scenarios.status({ rootPath, runId }))
    );

    server.tool(
      'ide_quick_test_cancel',
      `Cancel a queued or running saved-scenario replay. Cancellation is idempotent; the returned status
is the authoritative final state.`,
      {
        rootPath: rootPathSchema,
        runId: idSchema.describe('Run id returned by ide_quick_test_run.'),
      },
      ({ rootPath, runId }) => quickTestResult(() => scenarios.cancel({ rootPath, runId }))
    );

    server.tool(
      'ide_quick_test_compare',
      `Compare two completed saved-scenario runs to verify a fix. Pass the known-bad run as baselineRunId
and the post-fix run as currentRunId. The backend returns interaction, error, network, timing and visual
differences that it has evidence for.`,
      {
        rootPath: rootPathSchema,
        baselineRunId: idSchema.describe('Completed baseline (usually known-bad) run id.'),
        currentRunId: idSchema.describe('Completed current (usually post-fix) run id.'),
      },
      ({ rootPath, baselineRunId, currentRunId }) =>
        quickTestResult(async () => {
          const comparison = await scenarios.compare({ rootPath, baselineRunId, currentRunId });
          workStatus.start(rootPath, { intent: 'Quick Test replay comparison', kind: 'bug_fix' });
          const baselineFailed = comparison['baselineStatus'] !== 'passed';
          workStatus.observe(rootPath, {
            identity: `quick-test-scenario:${baselineRunId}`,
            phase: 'reproduce',
            outcome: baselineFailed ? 'failed' : 'inconclusive',
            fingerprint: createFailureFingerprint(
              String(comparison['baselineStatus']),
              String(comparison['baselineError'] ?? '')
            ),
            summary: `Saved Quick Test baseline ${baselineRunId}`,
          });
          const updated = workStatus.observe(rootPath, {
            identity: `quick-test-scenario:${baselineRunId}`,
            phase: 'post-fix',
            outcome: comparison['currentStatus'] === 'passed' ? 'passed' : 'failed',
            fingerprint: createFailureFingerprint(
              String(comparison['currentStatus']),
              String(comparison['currentError'] ?? '')
            ),
            summary: `Saved Quick Test post-fix ${currentRunId}`,
          });
          return { ...comparison, workStatus: updated, recovery: renderWorkStatus(updated) };
        })
    );
  }

  // --- db_* (Database — Agent plane) ---------------------------------------
  // Only exposed when a Database accessor is injected (production wiring).
  if (deps.db) {
    const db = deps.db;

    server.tool(
      'db_list_connections',
      `List the database connections saved for the open repo. Each entry has an id (use it for the other
db_* tools), a name, the engine (sqlite/postgres/mysql), and whether it is read-only.

Input:
- rootPath: optional repo root to scope the list.`,
      { rootPath: z.string().optional().describe('Optional repo root to scope the connection list.') },
      ({ rootPath }) =>
        guard(async () => {
          const conns = await db.listConnections(rootPath);
          if (conns.length === 0) return 'No database connections are saved. Add one in the IDE Database panel.';
          return JSON.stringify(
            conns.map((c) => ({
              id: c.config.id,
              name: c.config.name,
              kind: c.config.kind,
              readOnly: c.config.readOnly !== false,
            })),
            null,
            2
          );
        })
    );

    server.tool(
      'db_list_tables',
      `List the tables and views of a connected database. Opens the connection if needed.

Input:
- id: the connection id from db_list_connections (required).`,
      { id: z.string().describe('Connection id from db_list_connections.') },
      ({ id }) =>
        guard(async () => {
          await db.connect(id);
          const tables = await db.listTables(id);
          if (tables.length === 0) return 'The database has no tables.';
          return tables
            .map((t) => `${t.type === 'view' ? '[view] ' : ''}${t.schema ? `${t.schema}.` : ''}${t.name}`)
            .join('\n');
        })
    );

    server.tool(
      'db_describe_table',
      `Describe one table in full: its columns (types, nullability, primary keys), its indexes, and its
outgoing foreign keys. Use this to understand a table's shape + relationships before writing a query.

Input:
- id: connection id (required)
- table: table name (required)
- schema: optional schema/owner (postgres).`,
      {
        id: z.string().describe('Connection id.'),
        table: z.string().describe('Table name to describe.'),
        schema: z.string().optional().describe('Schema/owner (postgres).'),
      },
      ({ id, table, schema }) =>
        guard(async () => {
          await db.connect(id);
          const detail = await db.getTableDetail(id, table, schema);
          if (detail.columns.length === 0) return `No columns found for table "${table}".`;
          const lines: string[] = ['## Columns'];
          lines.push(
            ...detail.columns.map(
              (c) => `${c.name} ${c.type}${c.nullable ? '' : ' NOT NULL'}${c.primaryKey ? ' PK' : ''}`
            )
          );
          if (detail.indexes.length > 0) {
            lines.push('', '## Indexes');
            lines.push(
              ...detail.indexes.map(
                (ix) =>
                  `${ix.name} (${ix.columns.join(', ')})${ix.unique ? ' UNIQUE' : ''}${ix.primary ? ' PRIMARY' : ''}`
              )
            );
          }
          if (detail.foreignKeys.length > 0) {
            lines.push('', '## Foreign keys');
            lines.push(
              ...detail.foreignKeys.map(
                (fk) =>
                  `${fk.columns.join(', ')} -> ${fk.referencedSchema ? `${fk.referencedSchema}.` : ''}${fk.referencedTable}(${fk.referencedColumns.join(', ')})`
              )
            );
          }
          return lines.join('\n');
        })
    );

    server.tool(
      'db_query',
      `Run a SQL statement against a connection and get the rows back as JSON. The connection's read-only
guard is enforced server-side: if it is read-only, only SELECT/WITH/EXPLAIN/SHOW/PRAGMA statements are
allowed (writes are rejected). Results are capped (default 1000 rows).

Prefer PARAMETERISED queries: put placeholders in the SQL and pass values in "params" to avoid SQL
injection (sqlite/postgres use $1.. or ?, mysql uses ?).

Input:
- id: connection id (required)
- sql: the SQL statement (required)
- params: optional positional bound parameters
- maxRows: optional cap on returned rows (default 1000).`,
      {
        id: z.string().describe('Connection id.'),
        sql: z.string().describe('SQL statement to run.'),
        params: z
          .array(z.union([z.string(), z.number(), z.boolean(), z.null()]))
          .optional()
          .describe('Positional bound parameters.'),
        maxRows: z.number().optional().describe('Cap on returned rows (default 1000).'),
      },
      ({ id, sql, params, maxRows }) =>
        guard(async () => {
          await db.connect(id);
          const result = await db.query(id, sql, { params, maxRows });
          return JSON.stringify(
            {
              columns: result.columns,
              rowCount: result.rows.length,
              rows: result.rows,
              rowsAffected: result.rowsAffected,
              durationMs: result.durationMs,
              truncated: result.truncated,
            },
            null,
            2
          );
        })
    );

    server.tool(
      'db_profile_table',
      `Statistically profile a table WITHOUT writing aggregate SQL by hand: for each column you get the
fill rate (non-null %), distinct count, numeric min/avg/max, and the top frequent values for
low-cardinality columns — the fast answer to "what's actually in this table?". Read-only + bounded
to a sample on huge tables, so it is always safe to run.

Input:
- id: connection id (required)
- table: table name (required)
- schema: optional schema/owner (postgres).`,
      {
        id: z.string().describe('Connection id.'),
        table: z.string().describe('Table name to profile.'),
        schema: z.string().optional().describe('Schema/owner (postgres).'),
      },
      ({ id, table, schema }) =>
        guard(async () => {
          await db.connect(id);
          const profile = await db.profileTable(id, table, schema);
          return JSON.stringify(
            {
              table: profile.table,
              schema: profile.schema,
              rowCount: profile.rowCount,
              sampled: profile.sampled,
              columns: profile.columns.map((c) =>
                Object.assign(
                  {
                    column: c.column,
                    type: c.type,
                    fillRate: c.total > 0 ? Math.round(((c.total - c.nulls) / c.total) * 100) / 100 : 0,
                    nulls: c.nulls,
                    distinct: c.distinct,
                  },
                  c.min !== undefined || c.max !== undefined || c.avg !== undefined
                    ? { min: c.min, avg: c.avg, max: c.max }
                    : {},
                  c.topValues.length > 0 ? { topValues: c.topValues } : {}
                )
              ),
            },
            null,
            2
          );
        })
    );
  }

  // --- exp_* (Existing project ExpBase — Agent plane) ------------------
  if (deps.experience) {
    const experience = deps.experience;
    const experienceKind = z.enum(['successful_fix', 'failed_attempt', 'agent_mistake', 'lesson']);

    server.tool(
      'exp_search',
      `Search the existing project ExpBase for relevant debugging lessons. Use this when a hard failure
occurs or the same verification fails twice; do not search on ordinary chat turns.

Input:
- projectRoot: workspace root (required)
- symptom: current error or symptom (required)
- files/commands/frameworks/packages: optional context used to improve ranking
- errorCategory: optional coarse class such as TypeError, compile, or test-failure
- limit: maximum suggestions (default 5).`,
      {
        projectRoot: z.string().describe('Workspace root.'),
        symptom: z.string().describe('Current error or symptom.'),
        files: z.array(z.string()).optional(),
        commands: z.array(z.string()).optional(),
        frameworks: z.array(z.string()).optional(),
        packages: z.array(z.string()).optional(),
        errorCategory: z.string().optional(),
        limit: z.number().int().min(1).max(10).optional(),
      },
      ({ projectRoot, symptom, files, commands, frameworks, packages, errorCategory, limit }) =>
        guard(async () => {
          const suggestions = await experience.search(
            projectRoot,
            { symptom, files, commands, frameworks, packages, errorCategory },
            { topK: limit ?? 5 }
          );
          return suggestions.length > 0
            ? JSON.stringify(suggestions, null, 2)
            : 'No matching experience was found. Continue debugging from current evidence.';
        })
    );

    server.tool(
      'exp_record',
      `Record a verified debugging experience in the existing project ExpBase. Record successful fixes
only after verification passes. Record failed_attempt or agent_mistake when it teaches a reusable lesson.
Never store secrets or large raw logs.

Input:
- projectRoot, kind, symptom, lesson (required)
- scope: repo for a repository-specific lesson (default), or app only for a proven reusable lesson
- rootCause/fixSummary/files/commands/frameworks/packages/errorCategory/tags (optional)
- verificationCommand + verificationOutcome attach concrete evidence.`,
      {
        projectRoot: z.string().describe('Workspace root.'),
        scope: z.enum(['repo', 'app']).optional().describe('Reuse scope: repo (default) or app.'),
        kind: experienceKind,
        symptom: z.string().describe('Concise symptom or error.'),
        lesson: z.string().describe('Reusable lesson.'),
        rootCause: z.string().optional(),
        fixSummary: z.string().optional(),
        files: z.array(z.string()).optional(),
        commands: z.array(z.string()).optional(),
        frameworks: z.array(z.string()).optional(),
        packages: z.array(z.string()).optional(),
        errorCategory: z.string().optional(),
        tags: z.array(z.string()).optional(),
        verificationCommand: z.string().optional(),
        verificationOutcome: z.enum(['passed', 'failed', 'not_run']).optional(),
      },
      ({
        projectRoot,
        scope,
        kind,
        symptom,
        lesson,
        rootCause,
        fixSummary,
        files,
        commands,
        frameworks,
        packages,
        errorCategory,
        tags,
        verificationCommand,
        verificationOutcome,
      }) =>
        guard(async () => {
          const result = await experience.record(projectRoot, {
            scope,
            kind,
            symptoms: { summary: symptom },
            context: { files, commands, frameworks, packages, errorCategory },
            rootCause,
            fix: fixSummary ? { summary: fixSummary } : undefined,
            lesson,
            tags,
            verification: verificationCommand
              ? {
                  commands: [{ command: verificationCommand, outcome: verificationOutcome ?? 'not_run' }],
                }
              : undefined,
          });
          return `${result.action === 'created' ? 'Recorded' : 'Updated'} experience ${result.entryId}.`;
        })
    );

    server.tool(
      'exp_feedback',
      `Mark whether an ExpBase suggestion helped. This tunes retrieval confidence for future agents.`,
      {
        projectRoot: z.string().describe('Workspace root.'),
        entryId: z.string().describe('Experience id returned by exp_search.'),
        helped: z.boolean().describe('Whether the suggestion was useful.'),
      },
      ({ projectRoot, entryId, helped }) =>
        guard(async () => {
          const updated = await experience.recordFeedback(projectRoot, entryId, helped);
          return updated ? `Feedback saved for ${entryId}.` : `Experience ${entryId} was not found.`;
        })
    );

    server.tool(
      'exp_verify',
      `Report a test/build/typecheck outcome to the existing conditional ExpBase trigger. A normal failure
retrieves lessons after the same signature fails twice; a hard crash retrieves immediately. Call this
after verification, then follow any returned suggestions before repeating the same failed approach.`,
      {
        projectRoot: z.string().describe('Workspace root.'),
        outcome: z.enum(['passed', 'failed']),
        command: z.string().optional(),
        errorText: z.string().optional(),
        errorMessages: z.array(z.string()).optional(),
        files: z.array(z.string()).optional(),
        frameworks: z.array(z.string()).optional(),
        packages: z.array(z.string()).optional(),
        errorCategory: z.string().optional(),
      },
      ({ projectRoot, outcome, command, errorText, errorMessages, files, frameworks, packages, errorCategory }) =>
        guard(async () => {
          const result = await experience.verifyOutcome(
            projectRoot,
            { command, errorText, errorMessages, files, frameworks, packages, errorCategory },
            outcome
          );
          return JSON.stringify(result, null, 2);
        })
    );
  }

  // --- ide_secret_context_* (Repository vault — Agent plane) --------------
  if (deps.repoSecrets) {
    const repoSecrets = deps.repoSecrets;

    server.tool(
      'ide_secret_context_list',
      `List the safe metadata for this repository's Secret Context. You receive only aliases, purposes,
including stable comboId, comboLabel, purpose, complete key lists, and whether values are set.
Values never enter prompts, history, or logs. Use aliases as runtime environment variables. For a guarded
command, pass individual aliases through secretAliases or a comboId through secretComboIds to inject every
key in that Combo. When the local user explicitly asks to view an
alias value, reply exactly as \`ALIAS is {{secret:ALIAS}}\` (for example \`TEST is {{secret:TEST}}\`). This
is a local-render marker that gives the user Reveal UI; it does not reveal a value to you. Never ask to
read, print, commit, paste, or infer the secret value.

Input:
- repository: absolute workspace root (required).`,
      { repository: z.string().describe('Absolute repository root.') },
      ({ repository }) =>
        guard(async () => {
          const [entries, combos] = await Promise.all([
            repoSecrets.list(repository),
            repoSecrets.listCombos(repository),
          ]);
          return JSON.stringify(
            {
              entries: entries.filter((entry) => !entry.comboId),
              combos,
              localRevealGuidance: entries
                .filter((entry) => entry.status === 'set')
                .map((entry) => ({
                  alias: entry.alias,
                  response: `${entry.alias} is {{secret:${entry.alias}}}`,
                })),
              usage:
                'Use secretAliases for individual entries or secretComboIds to inject every key in a Combo. If the local user explicitly asks to view an alias, use the local reveal marker. Secret values remain opaque to you.',
            },
            null,
            2
          );
        })
    );

    server.tool(
      'ide_secret_context_declare',
      `Register a repository Secret Context alias and its purpose, without a value. Use this only when
the task needs a secret that is not listed yet. The user can later add or replace the value in Memory →
Secret Context. You must never put a raw secret value in this tool.

Input:
- repository: absolute workspace root (required)
- alias: uppercase environment-variable name, e.g. PAYMENTS_API_KEY (required)
- description: short purpose (required).`,
      {
        repository: z.string().describe('Absolute repository root.'),
        alias: z.string().describe('Uppercase variable name, for example PAYMENTS_API_KEY.'),
        description: z.string().describe('Short purpose, without a secret value.'),
      },
      ({ repository, alias, description }) =>
        guard(async () => {
          const entry = await repoSecrets.declare(repository, alias, description);
          return JSON.stringify({ entry, next: 'Ask the user to set its value in Secret Context if needed.' }, null, 2);
        })
    );
  }

  // --- ide_memory_* (Session super-memory — Agent plane) -------------------
  // Only exposed when a session-memory store is injected (production wiring).
  if (deps.memory) {
    const memory = deps.memory;
    const kindEnum = z.enum(['fact', 'decision', 'todo', 'snippet', 'note']);

    server.tool(
      'ide_memory_remember',
      `Save a short note to this chat session's restart-resilient Save. Notes survive an app restart for
 this exact session and are wiped when the session/tab is explicitly closed. Use it to remember the few things you must NOT
re-derive every turn: a decision you made, a fact you had to dig for that the repo map does not
surface, a running TODO. Do NOT dump large file contents here (the repo/MTUI map already holds that)
— keep notes short. The memory auto-summarises older notes when it gets large, so prefer many small
notes over one giant one. Pin only truly critical facts (pinned notes survive summarisation).

Input:
- sessionId: your session memory id (given to you in the workspace guide) (required)
- text: the note to remember (required, keep it short)
- kind: 'fact' | 'decision' | 'todo' | 'snippet' | 'note' (default 'note')
- pinned: true to protect this note from auto-summarisation (default false).`,
      {
        sessionId: z.string().describe('Your session memory id (from the workspace guide).'),
        text: z.string().describe('The short note to remember.'),
        kind: kindEnum.optional().describe("Category: fact | decision | todo | snippet | note (default 'note')."),
        pinned: z.boolean().optional().describe('Protect this note from auto-summarisation.'),
      },
      ({ sessionId, text, kind, pinned }) =>
        guard(async () => {
          const result = await memory.remember(sessionId, { text, kind, pinned });
          const pct = Math.round((result.tokensUsed / result.tokenBudget) * 100);
          return [
            `Saved note ${result.item.id} (${result.item.kind}${result.item.pinned ? ', pinned' : ''}).`,
            result.deduped ? 'Merged into an existing near-identical note (no duplicate stored).' : '',
            result.truncated
              ? 'Note was long and got truncated — keep notes short (the repo map already holds file contents).'
              : '',
            `Memory usage: ~${result.tokensUsed}/${result.tokenBudget} tokens (${pct}%).`,
            result.compacted ? 'Older notes were auto-summarised to stay within budget.' : '',
          ]
            .filter((line) => line.length > 0)
            .join('\n');
        })
    );

    server.tool(
      'ide_memory_recall',
      `Read back your session memory as a compact context block: the auto-generated summaries of older
notes, your pinned notes, and the most recent / matching notes. Call this at the start of a turn (or
when you are unsure whether you already know something) BEFORE re-searching the repo.

Input:
- sessionId: your session memory id (required)
- query: optional text to filter recent notes (case-insensitive substring)
- limit: optional cap on recent notes returned.`,
      {
        sessionId: z.string().describe('Your session memory id.'),
        query: z.string().optional().describe('Optional substring to filter recent notes.'),
        limit: z.number().optional().describe('Cap on recent notes returned.'),
      },
      ({ sessionId, query, limit }) =>
        guard(async () => {
          const recall = memory.recall(sessionId, { query, limit });
          const blocks = [
            renderRecallSection('Summaries (older notes condensed)', recall.summaries),
            renderRecallSection('Pinned', recall.pinned),
            renderRecallSection(query ? `Recent matching "${query}"` : 'Recent', recall.recent),
            recall.secretKeys.length > 0
              ? `## Secret keys available\n${recall.secretKeys.map((k) => `- ${k}`).join('\n')}`
              : '',
          ].filter((block) => block.length > 0);
          return blocks.length > 0 ? blocks.join('\n\n') : 'Session memory is empty.';
        })
    );

    server.tool(
      'ide_memory_forget',
      `Delete one note from your session memory by its id (the id shown by ide_memory_remember /
ide_memory_recall).

Input:
- sessionId: your session memory id (required)
- id: the note id to forget (required).`,
      {
        sessionId: z.string().describe('Your session memory id.'),
        id: z.string().describe('The note id to delete.'),
      },
      ({ sessionId, id }) =>
        guard(async () => (memory.forget(sessionId, id) ? `Forgot note ${id}.` : `No note ${id} to forget.`))
    );

    server.tool(
      'ide_memory_set_secret',
      `Store a SHORT-LIVED secret (e.g. an API key the user pasted for this session only) in session
memory. The value lives in RAM only, is NEVER written to disk, is NEVER shown in recalls, and is wiped
when the chat tab closes. Read it back with ide_memory_get_secret when you actually need to use it.

Input:
- sessionId: your session memory id (required)
- key: a name for the secret (e.g. 'OPENAI_API_KEY') (required)
- value: the secret value (required).`,
      {
        sessionId: z.string().describe('Your session memory id.'),
        key: z.string().describe("Secret name, e.g. 'OPENAI_API_KEY'."),
        value: z.string().describe('The secret value (kept in RAM only).'),
      },
      ({ sessionId, key, value }) =>
        guard(async () => {
          memory.setSecret(sessionId, key, value);
          return `Stored secret "${key}" for this session (RAM only; cleared when the tab closes).`;
        })
    );

    server.tool(
      'ide_memory_status',
      `Show your session memory status: note count, summaries, token usage vs budget, and the names of
any stored secrets (values are never shown).

Input:
- sessionId: your session memory id (required).`,
      { sessionId: z.string().describe('Your session memory id.') },
      ({ sessionId }) =>
        guard(async () => {
          const snap = memory.snapshot(sessionId);
          const summaries = snap.items.filter((it) => it.kind === 'summary').length;
          const pinned = snap.items.filter((it) => it.pinned).length;
          const pct = snap.tokenBudget > 0 ? Math.round((snap.tokensUsed / snap.tokenBudget) * 100) : 0;
          return JSON.stringify(
            {
              notes: snap.items.length,
              summaries,
              pinned,
              tokensUsed: snap.tokensUsed,
              tokenBudget: snap.tokenBudget,
              usagePercent: pct,
              compactions: snap.compactions,
              deduped: snap.deduped,
              recalls: snap.recalls,
              secretKeys: snap.secretKeys,
            },
            null,
            2
          );
        })
    );
  }

  // --- team_* (Agent Team Edit — Agent plane) ------------------------------
  // Only exposed when a Team Edit coordinator is injected (production wiring).
  if (deps.teamEdit) {
    const team = deps.teamEdit;

    server.tool(
      'team_claim_file',
      `Claim an ADVISORY lease on a file before you edit it, so other agents working the same workspace
don't overwrite your changes. Always claim a file before writing it with team_write_file. If another
agent already holds it you get a conflict naming the holder — coordinate or pick a different file
instead of clobbering their work. The lease auto-expires, so claim again (or just team_write_file,
which renews it) if you take a while.

Input:
- rootPath: absolute workspace root (required)
- agentId: YOUR stable id in this session (required — use your session memory id or role id)
- relPath: workspace-relative path of the file to claim (required)
- intent: short note on what you're about to do (optional, shown to teammates).`,
      {
        rootPath: z.string().describe('Absolute workspace root.'),
        agentId: z.string().describe('Your stable participant id for this session.'),
        relPath: z.string().describe('Workspace-relative path of the file to claim.'),
        intent: z.string().optional().describe('Short note on what you are about to do.'),
      },
      ({ rootPath, agentId, relPath, intent }) =>
        guard(async () => {
          const result = team.claim(rootPath, agentId, relPath, intent);
          if (result.ok) {
            return `Claimed ${result.lease.relPath}${result.renewed ? ' (renewed your existing lease)' : ''}. You may edit it now; call team_release_file when done.`;
          }
          return `CONFLICT: ${renderLease(result.lease)}. Do NOT edit it — coordinate with that agent or pick a different file.`;
        })
    );

    server.tool(
      'team_write_file',
      `Write a file ON BEHALF of you, guarded by the team lease: if another agent holds the file the write
is REFUSED (you get the holder back) instead of overwriting their work; otherwise your lease is
auto-acquired/renewed and the bytes are written through the MTUI gateway (so the edit is backed-up and
undoable, exactly like the IDE's own writes). This is the correct way to edit a file when several
agents share a workspace — prefer it over a raw filesystem write.

Input:
- rootPath: absolute workspace root (required)
- agentId: YOUR stable participant id (required)
- relPath: workspace-relative path of the file to write (required)
- content: the FULL new file content (required — this replaces the whole file).`,
      {
        rootPath: z.string().describe('Absolute workspace root.'),
        agentId: z.string().describe('Your stable participant id for this session.'),
        relPath: z.string().describe('Workspace-relative path of the file to write.'),
        content: z.string().describe('The full new file content (replaces the whole file).'),
      },
      ({ rootPath, agentId, relPath, content }) =>
        guard(async () => {
          const result = await team.write(rootPath, agentId, relPath, content);
          if (result.ok === true) return `Wrote ${relPath} (${result.bytes} bytes) via MTUI.`;
          if (result.reason === 'held') {
            return `CONFLICT: ${renderLease(result.lease)}. The write was REFUSED so you don't clobber that agent. Coordinate or edit a different file.`;
          }
          return `Write failed: ${result.error}`;
        })
    );

    server.tool(
      'team_edit_file',
      `COLLABORATIVELY edit a file by replacing an EXACT anchor of text — the SAFE way for several agents
to work the SAME file at once. Unlike team_write_file (which replaces the whole file), this changes
only the region you name, so two agents editing DIFFERENT parts of one file BOTH succeed: MTUI merges
non-overlapping edits. Prefer this over team_write_file whenever you only need to change part of a file.

How it protects you:
- If "oldText" no longer matches (someone changed that region since you read it) you get STALE — do NOT
  retry blindly: re-read the file (e.g. ide_read_file), rebase your change on the new content, and edit
  again. This is what stops you clobbering a teammate's work.
- If "oldText" matches MORE than one place you get AMBIGUOUS — pass a longer, unique anchor (include
  surrounding lines) so exactly one location matches.
- If another agent holds the file's lease you get a conflict naming the holder.

Input:
- rootPath: absolute workspace root (required)
- agentId: YOUR stable participant id (required)
- relPath: workspace-relative path of the file to edit (required)
- oldText: the EXACT current text to replace — must match exactly once (required)
- newText: the replacement text (required).`,
      {
        rootPath: z.string().describe('Absolute workspace root.'),
        agentId: z.string().describe('Your stable participant id for this session.'),
        relPath: z.string().describe('Workspace-relative path of the file to edit.'),
        oldText: z.string().describe('Exact current text to replace (the anchor); must match exactly once.'),
        newText: z.string().describe('Replacement text.'),
      },
      ({ rootPath, agentId, relPath, oldText, newText }) =>
        guard(async () => {
          const result = await team.editReplace(rootPath, agentId, relPath, oldText, newText);
          if (result.ok === true) return `Edited ${relPath} (${result.matches} match replaced) via MTUI.`;
          if (result.reason === 'held') {
            return `CONFLICT: ${renderLease(result.lease)}. The edit was REFUSED so you don't clobber that agent. Coordinate or edit a different file.`;
          }
          if (result.reason === 'stale') {
            return `STALE: ${result.detail}\nThe anchor no longer matches (someone changed that region). Re-read the file with ide_read_file, rebase your edit on the new content, then try again — do NOT force it.`;
          }
          if (result.reason === 'ambiguous') {
            return `AMBIGUOUS: ${result.detail}\nYour "oldText" matches more than one place. Use a longer, unique anchor (include surrounding lines).`;
          }
          return `Edit failed: ${result.error}`;
        })
    );

    server.tool(
      'team_release_file',
      `Release the advisory lease you hold on a file once you've finished editing it, so another agent can
take it. No-op if you don't hold it. Releasing promptly keeps the team moving (mirrors the
"finish then hand off" model).

Input:
- rootPath: absolute workspace root (required)
- agentId: YOUR stable participant id (required)
- relPath: workspace-relative path of the file to release (required).`,
      {
        rootPath: z.string().describe('Absolute workspace root.'),
        agentId: z.string().describe('Your stable participant id for this session.'),
        relPath: z.string().describe('Workspace-relative path of the file to release.'),
      },
      ({ rootPath, agentId, relPath }) =>
        guard(async () =>
          team.release(rootPath, agentId, relPath) ? `Released ${relPath}.` : `You did not hold a lease on ${relPath}.`
        )
    );

    server.tool(
      'team_status',
      `See who else is working in this workspace and which files they currently hold, so you can divide
work by file and avoid conflicts. Call this before claiming a batch of files.

Input:
- rootPath: absolute workspace root (required).`,
      { rootPath: z.string().describe('Absolute workspace root.') },
      ({ rootPath }) =>
        guard(async () => {
          const snap = team.snapshot(rootPath);
          const people =
            snap.participants.length > 0
              ? snap.participants.map((p) => `- ${p.label}${p.isUser ? ' (user)' : ''} [${p.agentId}]`).join('\n')
              : '- (nobody yet)';
          const held =
            snap.leases.length > 0 ? snap.leases.map((l) => `- ${renderLease(l)}`).join('\n') : '- (no files held)';
          return [`## Participants`, people, '', `## Held files`, held].join('\n');
        })
    );

    server.tool(
      'tomny_team_claim',
      `Tomny collaborative lease claim. Claim a workspace-relative file before editing it.`,
      {
        rootPath: requiredString('Absolute workspace root.'),
        agentId: requiredString('Stable participant id for this session.'),
        relPath: requiredString('Workspace-relative path of the file to claim.'),
        intent: nullableString('Optional short description of the planned change.'),
      },
      ({ rootPath, agentId, relPath, intent }) =>
        guard(async () => {
          const result = team.claim(
            nonEmptyString(rootPath, 'rootPath'),
            nonEmptyString(agentId, 'agentId'),
            nonEmptyString(relPath, 'relPath'),
            optionalString(intent)
          );
          if (result.ok) {
            return `Claimed ${result.lease.relPath}${result.renewed ? ' (renewed your existing lease)' : ''}. Release it with tomny_team_release when done.`;
          }
          return `CONFLICT: ${renderLease(result.lease)}. Do NOT edit it; coordinate or choose another file.`;
        })
    );

    server.tool(
      'tomny_team_write',
      `Tomny full-file writer. This dangerous operation is protected by a team lease and persisted through MTUI.`,
      {
        rootPath: requiredString('Absolute workspace root.'),
        agentId: requiredString('Stable participant id for this session.'),
        relPath: requiredString('Workspace-relative path of the file to write.'),
        content: z.string().describe('Full new file content. Empty string writes an empty file.'),
      },
      ({ rootPath, agentId, relPath, content }) =>
        guard(async () => {
          const pathValue = nonEmptyString(relPath, 'relPath');
          const result = await team.write(
            nonEmptyString(rootPath, 'rootPath'),
            nonEmptyString(agentId, 'agentId'),
            pathValue,
            content ?? ''
          );
          if (result.ok === true) return `Wrote ${pathValue} (${result.bytes} bytes) via MTUI.`;
          if (result.reason === 'held') {
            return `CONFLICT: ${renderLease(result.lease)}. The write was refused.`;
          }
          return `Write failed: ${result.error}`;
        })
    );

    server.tool(
      'tomny_team_edit',
      `Tomny anchored edit. Replaces one exact text region through team leases and MTUI so concurrent agents cannot silently clobber each other.`,
      {
        rootPath: requiredString('Absolute workspace root.'),
        agentId: requiredString('Stable participant id for this session.'),
        relPath: requiredString('Workspace-relative path of the file to edit.'),
        oldText: requiredString('Exact non-empty current text to replace once.'),
        newText: z.string().describe('Replacement text. Empty string deletes the old text.'),
      },
      ({ rootPath, agentId, relPath, oldText, newText }) =>
        guard(async () => {
          const pathValue = nonEmptyString(relPath, 'relPath');
          const result = await team.editReplace(
            nonEmptyString(rootPath, 'rootPath'),
            nonEmptyString(agentId, 'agentId'),
            pathValue,
            nonEmptyString(oldText, 'oldText'),
            newText ?? ''
          );
          if (result.ok === true) return `Edited ${pathValue} (${result.matches} match replaced) via MTUI.`;
          if (result.reason === 'held') return `CONFLICT: ${renderLease(result.lease)}. The edit was refused.`;
          if (result.reason === 'stale') {
            return `STALE: ${result.detail}\nRe-read with tomny_read, rebase the change, then retry.`;
          }
          if (result.reason === 'ambiguous') {
            return `AMBIGUOUS: ${result.detail}\nUse a longer unique oldText anchor.`;
          }
          return `Edit failed: ${result.error}`;
        })
    );

    const batch = createTeamBatchEditor({ team });

    server.tool(
      'tomny_team_edit_many',
      `Tomny batch edit. Exact text replacements across SEVERAL files in one go: every file's lease is taken first, all edits run as one MTUI batch, and nothing is written if any edit is stale or ambiguous. One tomny_team_undo reverts the whole batch. Prefer it over many tomny_team_edit calls.`,
      {
        rootPath: requiredString('Absolute workspace root.'),
        agentId: requiredString('Stable participant id for this session.'),
        files: z
          .array(
            z.object({
              relPath: requiredString('Workspace-relative path of the file to edit.'),
              edits: z
                .array(
                  z.object({
                    oldText: requiredString('Exact non-empty current text to replace.'),
                    newText: z.string().describe('Replacement text. Empty string deletes the old text.'),
                    all: z.boolean().optional().describe('Replace every match instead of requiring exactly one.'),
                  })
                )
                .min(1)
                .max(100),
            })
          )
          .min(1)
          .max(40),
      },
      ({ rootPath, agentId, files }) =>
        guard(async () => {
          const outcome = await batch.editMany(
            nonEmptyString(rootPath, 'rootPath'),
            nonEmptyString(agentId, 'agentId'),
            files.map((file) => ({
              relPath: file.relPath ?? '',
              edits: (file.edits ?? []).map((edit) => ({
                oldText: edit.oldText ?? '',
                newText: edit.newText ?? '',
                ...(edit.all === undefined ? {} : { all: edit.all }),
              })),
            }))
          );
          return outcome.message;
        })
    );

    server.tool(
      'tomny_team_apply_patch',
      `Tomny patch applier. Applies a unified diff (git format, several files allowed) through MTUI after taking the lease of every file it names. A hunk that no longer matches is refused with the file's current lines, and nothing is written.`,
      {
        rootPath: requiredString('Absolute workspace root.'),
        agentId: requiredString('Stable participant id for this session.'),
        patch: requiredString('The unified diff, with ---/+++ lines naming workspace-relative files.'),
      },
      ({ rootPath, agentId, patch }) =>
        guard(async () => {
          const outcome = await batch.applyPatch(
            nonEmptyString(rootPath, 'rootPath'),
            nonEmptyString(agentId, 'agentId'),
            patch
          );
          return outcome.message;
        })
    );

    server.tool(
      'tomny_team_undo',
      `Tomny undo. Restores the files of one MTUI operation (operationId) or of a whole tomny_team_edit_many batch (groupId). It refuses when a file changed after the operation, so it can never erase someone else's later work. Give exactly one of operationId or groupId.`,
      {
        rootPath: requiredString('Absolute workspace root.'),
        agentId: requiredString('Stable participant id for this session.'),
        operationId: z.string().optional().describe('One operation id returned by an MTUI edit.'),
        groupId: z.string().optional().describe('The group id returned by tomny_team_edit_many.'),
      },
      ({ rootPath, agentId, operationId, groupId }) =>
        guard(async () => {
          const outcome = await batch.undo(nonEmptyString(rootPath, 'rootPath'), nonEmptyString(agentId, 'agentId'), {
            ...(operationId ? { operationId } : {}),
            ...(groupId ? { groupId } : {}),
          });
          return outcome.message;
        })
    );

    server.tool(
      'tomny_team_release',
      `Release a Tomny advisory file lease after finishing an edit.`,
      {
        rootPath: requiredString('Absolute workspace root.'),
        agentId: requiredString('Stable participant id for this session.'),
        relPath: requiredString('Workspace-relative path of the file to release.'),
      },
      ({ rootPath, agentId, relPath }) =>
        guard(async () => {
          const pathValue = nonEmptyString(relPath, 'relPath');
          return team.release(nonEmptyString(rootPath, 'rootPath'), nonEmptyString(agentId, 'agentId'), pathValue)
            ? `Released ${pathValue}.`
            : `You did not hold a lease on ${pathValue}.`;
        })
    );

    server.tool(
      'tomny_team_status',
      `Show Tomny participants and active file leases for a workspace.`,
      { rootPath: requiredString('Absolute workspace root.') },
      ({ rootPath }) =>
        guard(async () => {
          const snap = team.snapshot(nonEmptyString(rootPath, 'rootPath'));
          const people =
            snap.participants.length > 0
              ? snap.participants.map((p) => `- ${p.label}${p.isUser ? ' (user)' : ''} [${p.agentId}]`).join('\n')
              : '- (nobody yet)';
          const held =
            snap.leases.length > 0
              ? snap.leases.map((lease) => `- ${renderLease(lease)}`).join('\n')
              : '- (no files held)';
          return ['## Participants', people, '', '## Held files', held].join('\n');
        })
    );
  }

  if (deps.artifactStore) {
    const artifacts = deps.artifactStore;
    const artifactFileSchema = z
      .string()
      .describe(
        'Connector-rewritten local path for an uploaded/generated file. Marked as a file param via _meta["openai/fileParams"].'
      );
    const fileParamMeta = { 'openai/fileParams': ['file'] };

    server.registerTool(
      'import_artifact_text',
      {
        description: `Import a connector-provided text file into this MCP session without placing the full content in
the tool input. The file is validated as UTF-8 text, copied into the session artifact store, and
returned as metadata plus a short preview. This tool does not modify the repo.`,
        inputSchema: {
          sessionId: z.string().describe('Session id from omni_bootstrap_session.'),
          file: artifactFileSchema,
          purpose: z.enum(['snippet', 'patch', 'prompt', 'codemod', 'spec']).describe('How the artifact will be used.'),
          maxBytes: z.number().optional().describe('Optional byte cap. Default is 5MB.'),
        },
        _meta: fileParamMeta,
      },
      ({ sessionId, file, purpose, maxBytes }) =>
        guard(async () =>
          JSON.stringify(
            await artifacts.importText({
              sessionId,
              file: file as ArtifactFileInput,
              purpose: purpose as ArtifactPurpose,
              maxBytes,
            }),
            null,
            2
          )
        )
    );

    server.tool(
      'apply_artifact_edit',
      `Apply a previously imported text artifact to a workspace file. targetPath is resolved inside the
workspace root and path traversal is rejected. Use dryRun:true first to preview the diff.`,
      {
        sessionId: z.string().describe('Session id from omni_bootstrap_session.'),
        artifactId: z.string().describe('artifactId returned by import_artifact_text.'),
        targetPath: z.string().describe('Workspace-relative or in-workspace absolute target file path.'),
        mode: z
          .enum(['replace_anchor', 'insert_before', 'insert_after', 'apply_unified_diff'])
          .describe('How to apply the text artifact.'),
        anchor: z.string().optional().describe('Required for replace_anchor/insert_before/insert_after.'),
        dryRun: z.boolean().optional().describe('When true, preview only and do not write files.'),
      },
      ({ sessionId, artifactId, targetPath, mode, anchor, dryRun }) =>
        guard(async () =>
          JSON.stringify(
            await artifacts.applyEdit({
              sessionId,
              artifactId,
              targetPath,
              mode: mode as ArtifactEditMode,
              anchor,
              dryRun,
            }),
            null,
            2
          )
        )
    );

    server.registerTool(
      'import_media_asset',
      {
        description: `Import a connector-provided image/video file into an allowed repo asset folder. Allowed roots:
public/, assets/, packages/desktop/src/renderer/assets/, docs/assets/.`,
        inputSchema: {
          sessionId: z.string().describe('Session id from omni_bootstrap_session.'),
          file: artifactFileSchema,
          destPath: z.string().describe('Destination path under an allowed asset folder in the workspace.'),
          kind: z.enum(['image', 'video']).describe('Media type to validate.'),
          overwrite: z.boolean().optional().describe('Set true to replace an existing asset.'),
        },
        _meta: fileParamMeta,
      },
      ({ file, destPath, kind, overwrite }) =>
        guard(async () =>
          JSON.stringify(
            await artifacts.importMediaAsset({
              file: file as ArtifactFileInput,
              destPath,
              kind: kind as MediaKind,
              overwrite,
            }),
            null,
            2
          )
        )
    );

    server.tool(
      'list_artifacts',
      `List text artifacts imported into this MCP session.`,
      { sessionId: z.string().describe('Session id from omni_bootstrap_session.') },
      ({ sessionId }) => guard(async () => JSON.stringify({ artifacts: artifacts.list(sessionId) }, null, 2))
    );

    server.tool(
      'delete_artifact',
      `Delete one temporary imported artifact from this MCP session. This never deletes files copied into
the repo by import_media_asset.`,
      {
        sessionId: z.string().describe('Session id from omni_bootstrap_session.'),
        artifactId: z.string().describe('artifactId returned by import_artifact_text.'),
      },
      ({ sessionId, artifactId }) =>
        guard(async () => JSON.stringify({ ok: await artifacts.delete(sessionId, artifactId), artifactId }, null, 2))
    );
  }

  return server;
};
