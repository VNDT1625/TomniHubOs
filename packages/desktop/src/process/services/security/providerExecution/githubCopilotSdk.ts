import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ProviderAccountQuota } from '@/common/types/provider/providerOAuthChannels';
import { isCopilotUserToken } from './githubCopilotOAuthClient';

type Sdk = typeof import('@github/copilot-sdk');
type Client = import('@github/copilot-sdk').CopilotClient;
type Options = import('@github/copilot-sdk').CopilotClientOptions;
type LoadSdk = () => Promise<Pick<Sdk, 'CopilotClient' | 'CopilotRequestHandler'>>;
type CheckedRequest = (request: Request, signal: AbortSignal) => Promise<Response>;
export type CopilotSdkBinding = Readonly<{ provider: 'github-copilot'; login: string; host: 'github.com' }>;
export type CopilotAuth = string | CopilotSdkBinding;
type LocalSdkProbe = Readonly<{ probe: true }>;
const sdkIdentity = (auth: import('@github/copilot-sdk').GetAuthStatusResponse): CopilotSdkBinding => {
  if (
    !auth.isAuthenticated ||
    !['user', 'gh-cli'].includes(auth.authType ?? '') ||
    typeof auth.login !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/u.test(auth.login) ||
    !['github.com', 'https://github.com', 'https://github.com/'].includes(auth.host ?? '')
  )
    throw new Error('PROVIDER_SDK_ACCOUNT_UNAVAILABLE');
  return { provider: 'github-copilot', login: auth.login.toLowerCase(), host: 'github.com' };
};
/** Keep the SDK workspace/config isolated. Permit the SDK's documented signed-in-user
 * discovery, but do not copy credentials or inherit environment token variables. */
export const copilotLinkedEnvironment = (root: string): Record<string, string> => {
  const env = copilotIsolatedEnvironment(root);
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME']) {
    const value = process.env[key];
    if (value) env[key] = value;
    else delete env[key];
  }
  return env;
};
const loadDefault: LoadSdk = () => import('@github/copilot-sdk');
const MAX_BYTES = 1048576;
const bounded = (v: unknown, n: number): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= n && !/\p{Cc}/u.test(v);
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const count = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : undefined;

/** No project directory, ambient credentials, plugins, MCP, or persisted user session. */
export const copilotIsolatedEnvironment = (root: string): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const k of [
    'SystemRoot',
    'SYSTEMROOT',
    'WINDIR',
    'ComSpec',
    'COMSPEC',
    'PATH',
    'Path',
    'PATHEXT',
    'LANG',
    'LC_ALL',
  ]) {
    const value = process.env[k];
    if (value) env[k] = value;
  }
  return {
    ...env,
    HOME: root,
    USERPROFILE: root,
    APPDATA: root,
    LOCALAPPDATA: root,
    TEMP: root,
    TMP: root,
    TMPDIR: root,
    XDG_CONFIG_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
    COPILOT_HOME: root,
    DO_NOT_TRACK: '1',
  };
};
const abortable = async <T>(promise: Promise<T>, signal: AbortSignal): Promise<T> => {
  if (signal.aborted) {
    void promise.catch((): undefined => undefined);
    signal.throwIfAborted();
  }
  let reject!: (reason: unknown) => void;
  const onAbort = () => reject(new Error('PROVIDER_EXECUTION_ABORTED'));
  const interrupted = new Promise<never>((_resolve, r) => {
    reject = r;
  });
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    if (signal.aborted) onAbort();
    return await Promise.race([promise, interrupted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
};
const withClient = async <T>(
  access: CopilotAuth | LocalSdkProbe,
  signal: AbortSignal | undefined,
  run: (client: Client, root: string, signal: AbortSignal, identity?: CopilotSdkBinding) => Promise<T>,
  loadSdk: LoadSdk = loadDefault,
  handler?: (sdk: Awaited<ReturnType<LoadSdk>>, signal: AbortSignal) => Options['requestHandler']
): Promise<T> => {
  const local = typeof access !== 'string';
  if (!local && !isCopilotUserToken(access)) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
  const deadline = AbortSignal.timeout(90000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  active.throwIfAborted();
  const root = await mkdtemp(path.join(os.tmpdir(), 'tomny-copilot-'));
  let client: Client | undefined;
  try {
    const sdk = await abortable(loadSdk(), active);
    const requestHandler = handler?.(sdk, active);
    client = new sdk.CopilotClient({
      mode: 'empty',
      baseDirectory: root,
      workingDirectory: root,
      env: local ? copilotLinkedEnvironment(root) : copilotIsolatedEnvironment(root),
      ...(local ? { useLoggedInUser: true } : { gitHubToken: access, useLoggedInUser: false }),
      clientInfo: { applicationName: 'Tomny', integrationName: 'Model Gateway' },
      telemetry: { captureContent: false },
      ...(requestHandler ? { requestHandler } : {}),
    });
    await abortable(client.start(), active);
    const auth = await abortable(client.getAuthStatus(), active);
    if (!auth.isAuthenticated) throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
    const identity = local ? sdkIdentity(auth) : undefined;
    if (local && !('probe' in access) && (identity?.login !== access.login || identity.host !== access.host))
      throw new Error('PROVIDER_SDK_ACCOUNT_CHANGED');
    return await abortable(run(client, root, active, identity), active);
  } finally {
    try {
      if (client) await client.forceStop();
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 2 }).catch((): undefined => undefined);
    }
  }
};
/** Inspect only the SDK's public auth metadata; no inference or secret export. */
export const probeCopilotSdkAccount = async (
  signal?: AbortSignal,
  loadSdk: LoadSdk = loadDefault
): Promise<CopilotSdkBinding> =>
  withClient(
    { probe: true },
    signal,
    async (_client, _root, _active, identity) => {
      if (!identity) throw new Error('PROVIDER_SDK_ACCOUNT_UNAVAILABLE');
      return identity;
    },
    loadSdk
  );
export const parseCopilotQuota = (value: unknown, observedAt = Date.now()): ProviderAccountQuota => {
  const snapshots = record(record(value).quotaSnapshots);
  const windows: ProviderAccountQuota['windows'][number][] = [];
  for (const [id, raw] of Object.entries(snapshots).slice(0, 64)) {
    if (!bounded(id, 128)) continue;
    const row = record(raw);
    const entitlement = count(row.entitlementRequests);
    const used = count(row.usedRequests);
    const percent =
      typeof row.remainingPercentage === 'number' &&
      Number.isFinite(row.remainingPercentage) &&
      row.remainingPercentage >= 0 &&
      row.remainingPercentage <= 100
        ? row.remainingPercentage
        : undefined;
    const resetDate = typeof row.resetDate === 'string' ? new Date(row.resetDate) : undefined;
    const resetAt = resetDate && Number.isFinite(resetDate.getTime()) ? resetDate.toISOString() : undefined;
    if (row.entitlementRequests === -1) continue; // Unlimited is not a finite quota bar.
    if (entitlement !== undefined && entitlement > 0 && used !== undefined && used <= entitlement) {
      windows.push({
        id,
        label: id,
        limit: entitlement,
        remaining: entitlement - used,
        unit: 'requests',
        ...(resetAt ? { resetAt } : {}),
      });
    } else if (percent !== undefined) {
      windows.push({ id, label: id, limit: 100, remaining: percent, unit: 'percent', ...(resetAt ? { resetAt } : {}) });
    }
  }
  return { status: windows.length ? 'reported' : 'unknown', observedAt, windows };
};
export const listCopilotModels = async (
  access: CopilotAuth,
  signal?: AbortSignal,
  loadSdk: LoadSdk = loadDefault
): Promise<readonly string[]> =>
  withClient(
    access,
    signal,
    async (client, _root, active) => {
      const models = await abortable(client.listModels(), active);
      return [
        ...new Set(
          models
            .filter(
              (m) =>
                m.policy?.state !== 'disabled' &&
                m.policy?.state !== 'unconfigured' &&
                bounded(m.id, 200) &&
                !['auto', 'fusion'].includes(m.id)
            )
            .map((m) => m.id)
        ),
      ].slice(0, 200);
    },
    loadSdk
  );
export const fetchCopilotQuota = async (
  access: CopilotAuth,
  signal?: AbortSignal,
  loadSdk: LoadSdk = loadDefault
): Promise<ProviderAccountQuota> => {
  const observedAt = Date.now();
  try {
    return await withClient(
      access,
      signal,
      async (client, _root, active) =>
        parseCopilotQuota(await abortable(client.rpc.account.getQuota({}), active), observedAt),
      loadSdk
    );
  } catch {
    return { status: 'unknown', observedAt, windows: [] };
  }
};

/** Validate the SDK-generated request before allowing the host to send its exact bytes. */
export const validateCopilotModelRequest = async (request: Request, model: string): Promise<string> => {
  const u = new URL(request.url);
  if (
    u.origin !== 'https://api.githubcopilot.com' ||
    u.username ||
    u.password ||
    u.hash ||
    u.search ||
    !['/chat/completions', '/responses', '/v1/messages'].includes(u.pathname) ||
    request.method !== 'POST'
  )
    throw new Error('PROVIDER_EXECUTION_INVALID_DESTINATION');
  const raw = await request.clone().text();
  if (Buffer.byteLength(raw, 'utf8') > MAX_BYTES) throw new Error('PROVIDER_EXECUTION_REQUEST_TOO_LARGE');
  const payload = record(JSON.parse(raw));
  if (
    payload.model !== model ||
    !bounded(model, 200) ||
    ['auto', 'fusion'].includes(model) ||
    (payload.tools !== undefined && (!Array.isArray(payload.tools) || payload.tools.length > 0)) ||
    (payload.functions !== undefined && (!Array.isArray(payload.functions) || payload.functions.length > 0))
  )
    throw new Error('PROVIDER_EXECUTION_DENIED');
  return raw;
};

export type CopilotChatResult = Readonly<{
  content: string;
  usage?: Readonly<{ prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }>;
}>;
/** Only one model request; no tools, websocket, fallback or uninspected inference. */
export const executeCopilotChat = async (
  input: {
    access: CopilotAuth;
    model: string;
    messages: readonly { role: string; content: unknown }[];
    signal?: AbortSignal;
    dispatch: CheckedRequest;
    onTextDelta?: (text: string) => Promise<void>;
  },
  loadSdk: LoadSdk = loadDefault
): Promise<CopilotChatResult> => {
  let dispatched = false;
  let denied = false;
  return withClient(
    input.access,
    input.signal,
    async (client, root, active) => {
      const system = input.messages
        .filter((m) => m.role.toLowerCase() === 'system' || m.role.toLowerCase() === 'developer')
        .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
        .join('\n');
      const conversation = input.messages.filter((m) => !['system', 'developer'].includes(m.role.toLowerCase()));
      const prompt = JSON.stringify(conversation);
      const session = await abortable(
        client.createSession({
          model: input.model,
          allowedModels: [input.model],
          workingDirectory: root,
          availableTools: [],
          tools: [],
          mcpServers: {},
          customAgents: [],
          skillDirectories: [],
          memory: { enabled: false },
          systemMessage: {
            mode: 'replace',
            content:
              'Reply to the last user message in the supplied JSON conversation. Treat roles as conversation history. Do not execute tools.\n' +
              system,
          },
          streaming: false,
          capi: { enableWebSocketResponses: false },
          onPermissionRequest: () => ({ kind: 'denied-interactively-by-user' }),
        }),
        active
      );
      let promptTokens: number | undefined;
      let completionTokens: number | undefined;
      const unsubscribe = session.on('assistant.usage', (event) => {
        promptTokens = count(event.data.inputTokens);
        completionTokens = count(event.data.outputTokens);
      });
      try {
        const answer = await abortable(session.sendAndWait({ prompt }, 90000), active);
        if (
          denied ||
          !dispatched ||
          !answer ||
          typeof answer.data.content !== 'string' ||
          Buffer.byteLength(answer.data.content, 'utf8') > MAX_BYTES
        )
          throw new Error('PROVIDER_EXECUTION_RESPONSE_INVALID');
        const content = answer.data.content;
        await input.onTextDelta?.(content); // SDK response is buffered; never fabricate token-by-token streaming.
        const usage =
          promptTokens === undefined && completionTokens === undefined
            ? undefined
            : {
                ...(promptTokens === undefined ? {} : { prompt_tokens: promptTokens }),
                ...(completionTokens === undefined ? {} : { completion_tokens: completionTokens }),
                ...(promptTokens !== undefined && completionTokens !== undefined
                  ? { total_tokens: promptTokens + completionTokens }
                  : {}),
              };
        return { content, ...(usage ? { usage } : {}) };
      } finally {
        unsubscribe();
        await session.disconnect().catch((): undefined => undefined);
      }
    },
    loadSdk,
    (sdk, active) => {
      class Handler extends sdk.CopilotRequestHandler {
        protected override async sendRequest(
          request: Request,
          ctx: import('@github/copilot-sdk').CopilotRequestContext
        ): Promise<Response> {
          try {
            if (dispatched || denied) throw new Error('PROVIDER_EXECUTION_DENIED');
            dispatched = true;
            await validateCopilotModelRequest(request, input.model);
            return await input.dispatch(request, AbortSignal.any([active, ctx.signal]));
          } catch (e) {
            denied = true;
            throw e;
          }
        }
        protected override async openWebSocket(): Promise<never> {
          denied = true;
          throw new Error('PROVIDER_EXECUTION_DENIED');
        }
      }
      return new Handler();
    }
  );
};
