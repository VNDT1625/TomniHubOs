/**
 * Placeholder resolution at the host tool-execution seam (Laya accuracy plan section 4.3, task AP-17).
 *
 * A host-run tool call may carry `{{secret:N:type}}` placeholders in its arguments. The gate resolves them only when:
 * (a) the tool is on the trusted-executor allowlist and every placeholder is live in this conversation's store;
 * (b) the person approved this use. The approval shows placeholder names and types, the tool and the destination,
 *     never a value. A remembered approval is reused only for an own destination, a reversible tool and a secret
 *     outside the hard classes;
 * (c) the destination is known. A third-party destination is never inferred from earlier decisions: it needs the
 *     affirmative decision of this request.
 * The executor then receives the resolved arguments, and everything it returns or throws is scrubbed back to the
 * placeholders before it reaches the caller. Anything else fails closed with a refusal code. A call without
 * placeholders runs unchanged.
 *
 * Refusals, the ledger and approval text carry codes, placeholder numbers and types, and destinations only. No value
 * is logged, serialised or thrown.
 */
import {
  findPlaceholderRefs,
  hasPlaceholderRef,
  MAX_SCAN_DEPTH,
  scanPlaceholderRefs,
  type PlaceholderMeta,
  type PlaceholderRef,
  type SessionTempSecretStore,
} from '@process/services/security/sessionTempSecrets';
import {
  scrubToolValue,
  type ScrubOptions,
  type ScrubSecret,
} from '@process/agentRuntime/agentMesh/security/placeholderOutputScrub';

export type PlaceholderCapability = 'shell' | 'file-write' | 'network';
export type PlaceholderDestinationKind = 'command' | 'workspace' | 'network';
export type PlaceholderDestination = Readonly<{ kind: PlaceholderDestinationKind; target: string }>;
export type DestinationOwnership = 'own' | 'third-party';
export type PlaceholderApproval = 'deny' | 'allow-once' | 'allow-destination';
export type PlaceholderDecision = 'allow-once' | 'allow-destination' | 'remembered';

/** A placeholder as the approval sees it: name and type. The value is never part of a request. */
export type PlaceholderApprovalView = Readonly<{ ref: string; n: number; type: string; label: string }>;

export type PlaceholderApprovalRequest = Readonly<{
  tool: string;
  capability: PlaceholderCapability;
  placeholders: readonly PlaceholderApprovalView[];
  destination: Readonly<PlaceholderDestination & { ownership: DestinationOwnership }>;
  irreversible: boolean;
  /** Whether "allow for this destination" would be remembered for these placeholders. */
  rememberable: boolean;
}>;

/** Asks the person. Absent or throwing means the use is refused. */
export type PlaceholderApprovalPort = (request: PlaceholderApprovalRequest) => Promise<PlaceholderApproval>;

/** A host-run tool allowed to receive resolved values, with its destination rule. */
export type TrustedPlaceholderExecutor = Readonly<{
  tool: string;
  capability: PlaceholderCapability;
  /** Irreversible or financial uses always ask and are never remembered. */
  irreversible: boolean;
  /** The destination of the call, read from the arguments before resolution. Undefined refuses the call. */
  destinationOf: (args: Readonly<Record<string, unknown>>) => PlaceholderDestination | undefined;
}>;

export type PlaceholderRefusalCode =
  | 'TOOL_NOT_TRUSTED'
  | 'PLACEHOLDER_IN_KEY'
  | 'PLACEHOLDER_UNAVAILABLE'
  | 'DESTINATION_UNKNOWN'
  | 'APPROVAL_UNAVAILABLE'
  | 'USE_DENIED'
  | 'RESOLVE_FAILED';

/** Every refusal. The message carries the code only. */
export class PlaceholderRefusedError extends Error {
  public readonly code: PlaceholderRefusalCode;

  public constructor(code: PlaceholderRefusalCode) {
    super(`Secret placeholder use refused: ${code}.`);
    this.name = 'PlaceholderRefusedError';
    this.code = code;
  }
}

export type PlaceholderUseEvent = Readonly<{
  at: number;
  outcome: 'approved' | 'refused' | 'completed' | 'failed';
  tool: string;
  capability?: PlaceholderCapability;
  placeholders: readonly Readonly<{ n: number; type: string }>[];
  destination?: Readonly<PlaceholderDestination & { ownership: DestinationOwnership }>;
  decision?: PlaceholderDecision;
  reason?: PlaceholderRefusalCode;
  /** Count of occurrences re-masked in the output. Never a value. */
  maskedOccurrences?: number;
}>;

export type PlaceholderToolCall = Readonly<{ tool: string; args: Readonly<Record<string, unknown>> }>;

export type PlaceholderToolGate = Readonly<{
  /** Runs `execute` with resolved arguments when every rule holds. Otherwise throws PlaceholderRefusedError. */
  call<T>(
    call: PlaceholderToolCall,
    execute: (args: Readonly<Record<string, unknown>>) => Promise<T>,
    approve?: PlaceholderApprovalPort
  ): Promise<T>;
  events(): readonly PlaceholderUseEvent[];
  /** Forgets remembered approvals and the ledger. Values stay in the store. */
  dispose(): void;
}>;

export type PlaceholderToolGateOptions = Readonly<{
  store: SessionTempSecretStore;
  executors?: readonly TrustedPlaceholderExecutor[];
  /** Network hosts the person registered as their own, besides loopback. */
  ownHosts?: readonly string[];
  now?: () => number;
  maxEvents?: number;
}>;

type EventPlaceholder = Readonly<{ n: number; type: string }>;
type RefusalContext = Readonly<{
  tool: string;
  placeholders: readonly EventPlaceholder[];
  capability?: PlaceholderCapability;
  destination?: Readonly<PlaceholderDestination & { ownership: DestinationOwnership }>;
}>;

type ResolvedEntry = Readonly<{ n: number; ref: string; value: string }>;

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
/** Financial and identity values: always ask, never remembered. */
const HARD_CLASS_TYPES: ReadonlySet<string> = new Set(['bank_account', 'id_number', 'private_key']);
const MIN_RESOLVED_UNITS = 4;
const MAX_WORKSPACE_PATH = 240;
const SAFE_COMMAND_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;
const SAFE_TOOL_NAME = /^[A-Za-z0-9_.-]{1,64}$/u;
const DEFAULT_MAX_EVENTS = 500;

const stringArg = (args: Readonly<Record<string, unknown>>, key: string): string => {
  const value = args[key];
  return typeof value === 'string' ? value : '';
};

/** The command's program name, when it is a plain name. A placeholder or a path with odd characters refuses. */
const commandDestination = (args: Readonly<Record<string, unknown>>): PlaceholderDestination | undefined => {
  const head = stringArg(args, 'command').trim().split(/\s+/u)[0] ?? '';
  const name =
    head
      .replace(/^["']|["']$/gu, '')
      .split(/[\\/]/u)
      .pop() ?? '';
  return SAFE_COMMAND_NAME.test(name) ? { kind: 'command', target: name } : undefined;
};

/** A workspace file. The executor bounds the path to the workspace; a placeholder in the path refuses. */
const workspaceDestination = (args: Readonly<Record<string, unknown>>): PlaceholderDestination | undefined => {
  const filePath = stringArg(args, 'filePath');
  if (filePath.length === 0 || filePath.length > MAX_WORKSPACE_PATH || hasPlaceholderRef(filePath)) return undefined;
  return { kind: 'workspace', target: filePath };
};

/**
 * The host-run tools that may receive resolved values. Each is enforced by its own governed executor; the gate only
 * decides whether a placeholder may reach it. A tool not listed here is refused before anything is approved.
 */
export const TRUSTED_PLACEHOLDER_EXECUTORS: readonly TrustedPlaceholderExecutor[] = [
  { tool: 'tomny_command', capability: 'shell', irreversible: true, destinationOf: commandDestination },
  { tool: 'tomny_write', capability: 'file-write', irreversible: false, destinationOf: workspaceDestination },
  { tool: 'tomny_edit', capability: 'file-write', irreversible: false, destinationOf: workspaceDestination },
];

const ownershipOf = (destination: PlaceholderDestination, ownHosts: ReadonlySet<string>): DestinationOwnership => {
  if (destination.kind === 'workspace') return 'own';
  if (destination.kind === 'network' && (LOOPBACK_HOSTS.has(destination.target) || ownHosts.has(destination.target))) {
    return 'own';
  }
  return 'third-party';
};

/** The approval text: names, types, tool, destination and reversibility. Never a value. */
export const describePlaceholderApproval = (request: PlaceholderApprovalRequest): string =>
  JSON.stringify({
    tool: request.tool,
    placeholders: request.placeholders.map((item) => ({ name: item.label, type: item.type })),
    destination: {
      kind: request.destination.kind,
      target: request.destination.target,
      ownership: request.destination.ownership,
    },
    irreversible: request.irreversible,
  });

const safeToolName = (tool: string): string => (SAFE_TOOL_NAME.test(tool) ? tool : 'invalid-tool-name');

/** Replaces each token with its resolved value. Every token in the input must have a value. */
const replaceTokens = (text: string, values: ReadonlyMap<number, string>): string => {
  let output = '';
  let cursor = 0;
  for (const ref of findPlaceholderRefs(text)) {
    const value = values.get(ref.n);
    if (value === undefined) throw new PlaceholderRefusedError('PLACEHOLDER_UNAVAILABLE');
    output += text.slice(cursor, ref.start) + value;
    cursor = ref.end;
  }
  return output + text.slice(cursor);
};

/** Mirrors the scan depth, so a token the scan saw is resolved and a deeper one is left as plain text. */
const resolveTree = (node: unknown, values: ReadonlyMap<number, string>, depth: number): unknown => {
  if (depth > MAX_SCAN_DEPTH) return node;
  if (typeof node === 'string') return replaceTokens(node, values);
  if (Array.isArray(node)) return node.map((item: unknown) => resolveTree(item, values, depth + 1));
  if (node !== null && typeof node === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(node)) output[key] = resolveTree(child, values, depth + 1);
    return output;
  }
  return node;
};

const uniqueByN = (refs: readonly PlaceholderRef[]): PlaceholderRef[] => {
  const seen = new Map<number, PlaceholderRef>();
  for (const ref of refs) if (!seen.has(ref.n)) seen.set(ref.n, ref);
  return [...seen.values()];
};

/**
 * Creates the gate for one conversation's placeholder store. The gate keeps no values: resolved values live only in the
 * call's frame, and the remembered approvals hold (placeholder number, destination) pairs.
 */
export const createPlaceholderToolGate = (options: PlaceholderToolGateOptions): PlaceholderToolGate => {
  const { store } = options;
  const executors = options.executors ?? TRUSTED_PLACEHOLDER_EXECUTORS;
  const ownHosts: ReadonlySet<string> = new Set((options.ownHosts ?? []).map((host) => host.trim().toLowerCase()));
  const now = options.now ?? Date.now;
  const maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS;
  const remembered = new Set<string>();
  let ledger: PlaceholderUseEvent[] = [];

  const record = (event: Omit<PlaceholderUseEvent, 'at'>): void => {
    ledger.push({ at: now(), ...event });
    if (ledger.length > maxEvents) ledger = ledger.slice(ledger.length - maxEvents);
  };
  const refusal = (code: PlaceholderRefusalCode, context: RefusalContext): PlaceholderRefusedError => {
    record({
      outcome: 'refused',
      tool: safeToolName(context.tool),
      placeholders: context.placeholders,
      reason: code,
      capability: context.capability,
      destination: context.destination,
    });
    return new PlaceholderRefusedError(code);
  };

  /** One value from the store, or undefined when it cannot be read or is too short to check. */
  const resolveValue = (item: PlaceholderApprovalView): Promise<ResolvedEntry | undefined> =>
    store.resolve(item.n, 'tool-resolve').then(
      (value): ResolvedEntry | undefined =>
        value.length < MIN_RESOLVED_UNITS ? undefined : { n: item.n, ref: item.ref, value },
      (): undefined => undefined
    );

  const call = async <T>(
    input: PlaceholderToolCall,
    execute: (args: Readonly<Record<string, unknown>>) => Promise<T>,
    approve?: PlaceholderApprovalPort
  ): Promise<T> => {
    const scan = scanPlaceholderRefs(input.args);
    if (!scan.inKey && scan.refs.length === 0) return execute(input.args);

    const tool = input.tool;
    const uniqueRefs = uniqueByN(scan.refs);
    const placeholders = uniqueRefs.map((ref): EventPlaceholder => ({ n: ref.n, type: ref.type }));
    const context: RefusalContext = { tool, placeholders };
    if (scan.inKey) throw refusal('PLACEHOLDER_IN_KEY', context);

    const executor = executors.find((candidate) => candidate.tool === tool);
    if (!executor) throw refusal('TOOL_NOT_TRUSTED', context);

    const live = new Map<number, PlaceholderMeta>();
    for (const meta of store.list()) if (meta.state === 'masked') live.set(meta.n, meta);
    const executorContext: RefusalContext = { ...context, capability: executor.capability };
    const views: PlaceholderApprovalView[] = [];
    for (const ref of uniqueRefs) {
      const meta = live.get(ref.n);
      if (!meta || meta.type !== ref.type) throw refusal('PLACEHOLDER_UNAVAILABLE', executorContext);
      views.push({ ref: meta.ref, n: meta.n, type: meta.type, label: meta.label });
    }

    const destination = executor.destinationOf(input.args);
    if (!destination) throw refusal('DESTINATION_UNKNOWN', executorContext);
    const ownership = ownershipOf(destination, ownHosts);
    const scoped: Readonly<PlaceholderDestination & { ownership: DestinationOwnership }> = {
      ...destination,
      ownership,
    };
    const scopedContext: RefusalContext = { ...context, capability: executor.capability, destination: scoped };
    const rememberable =
      ownership === 'own' && !executor.irreversible && views.every((item) => !HARD_CLASS_TYPES.has(item.type));
    const destinationKey = `${destination.kind}\u0000${destination.target}`;
    const unapproved = views.filter((item) => !(rememberable && remembered.has(`${item.n}\u0000${destinationKey}`)));

    let decision: PlaceholderDecision = 'remembered';
    if (unapproved.length > 0) {
      if (approve === undefined) throw refusal('APPROVAL_UNAVAILABLE', scopedContext);
      let answer: PlaceholderApproval = 'deny';
      try {
        answer = await approve({
          tool,
          capability: executor.capability,
          placeholders: views,
          destination: scoped,
          irreversible: executor.irreversible,
          rememberable,
        });
      } catch {
        throw refusal('APPROVAL_UNAVAILABLE', scopedContext);
      }
      if (answer !== 'allow-once' && answer !== 'allow-destination') throw refusal('USE_DENIED', scopedContext);
      if (answer === 'allow-destination' && rememberable) {
        for (const item of unapproved) remembered.add(`${item.n}\u0000${destinationKey}`);
        decision = 'allow-destination';
      } else {
        decision = 'allow-once';
      }
    }
    record({ outcome: 'approved', tool, capability: executor.capability, placeholders, destination: scoped, decision });

    const resolved = await Promise.all(views.map((item) => resolveValue(item)));
    const values = new Map<number, string>();
    const secrets: ScrubSecret[] = [];
    for (const entry of resolved) {
      if (entry === undefined) throw refusal('RESOLVE_FAILED', scopedContext);
      values.set(entry.n, entry.value);
      secrets.push({ ref: entry.ref, value: entry.value });
    }

    const resolvedArgs = resolveTree(input.args, values, 0) as Readonly<Record<string, unknown>>;
    const scrub: ScrubOptions = { secrets, refForValue: (candidate) => store.refForValue(candidate) };
    const eventBase = {
      tool: safeToolName(tool),
      capability: executor.capability,
      placeholders,
      destination: scoped,
      decision,
    };

    // The executor's own error may carry a value, so it is scrubbed here and rethrown with the scrubbed text only.
    const outcome = await execute(resolvedArgs).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({
        ok: false as const,
        message: error instanceof Error && error.message.length > 0 ? error.message : 'Tool execution failed.',
      })
    );
    if (outcome.ok === false) {
      const failure = scrubToolValue(outcome.message, scrub);
      record({ ...eventBase, outcome: 'failed', maskedOccurrences: failure.masked });
      throw new Error(failure.value);
    }
    const scrubbed = scrubToolValue(outcome.value, scrub);
    record({ ...eventBase, outcome: 'completed', maskedOccurrences: scrubbed.masked });
    return scrubbed.value;
  };

  return Object.freeze({
    call,
    events: (): readonly PlaceholderUseEvent[] => [...ledger],
    dispose: (): void => {
      remembered.clear();
      ledger = [];
    },
  });
};
