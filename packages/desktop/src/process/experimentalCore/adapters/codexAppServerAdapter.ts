/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';

import { withPersistentAgentRetry } from '@process/agentRuntime/retryPolicy';

import { withCodexTurnInput } from './attachmentPayload';
import type { CliCommandDiscovery } from '@/common/chat/slash/types';
import {
  dedupeCoreMcpServers,
  formatSpawnLabel,
  requireWorkspace,
  throwIfAborted,
  type CoreAdapter,
  type CoreAdapterEvent,
  type CoreRunInput,
  type DetectedCoreTarget,
} from './coreAdapter';
import type { ExperimentalCoreModel, ExperimentalPermissionMode } from '../experimentalCoreProtocol';

type JsonRecord = Record<string, unknown>;
type PendingRequest = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
const MAX_PENDING_REQUESTS = 64;
const RPC_TIMEOUT_MS = 60_000;
type ActiveTurn = {
  threadId: string;
  turnId?: string;
  emit: (event: CoreAdapterEvent) => void;
  resolve: () => void;
  reject: (error: Error) => void;
};

const isRecord = (value: unknown): value is JsonRecord => value !== null && typeof value === 'object';

const stringProp = (record: JsonRecord, key: string): string => {
  const value = record[key];
  return typeof value === 'string' ? value : '';
};

const toolInputFromCodexItem = (item: JsonRecord): unknown =>
  item.input ?? item.arguments ?? item.rawInput ?? item.raw_input ?? item.params;

const spawnTarget = (target: DetectedCoreTarget): ChildProcessWithoutNullStreams => {
  if (!target.command) throw new Error(`${target.name} executable was not found.`);
  return spawn(target.command, target.args, {
    cwd: process.cwd(),
    env: process.env,
    windowsHide: true,
    shell: process.platform === 'win32' && /\.(cmd|bat)$/iu.test(target.command),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
};

export const codexSandboxForPermission = (
  permissionMode: ExperimentalPermissionMode
): 'read-only' | 'workspace-write' | 'danger-full-access' => {
  if (permissionMode === 'read-only') return 'read-only';
  if (permissionMode === 'full-access') return 'danger-full-access';
  return 'workspace-write';
};

/** App-server announces conversational items as lifecycle frames; they are not work steps. */
export const shouldDisplayCodexItemStep = (itemType: string): boolean =>
  !['usermessage', 'agentmessage'].includes(itemType.trim().toLowerCase());

const parseModelKey = (key?: string): { model?: string; effort?: string } => {
  if (!key) return {};
  const [model, effort] = key.split('::');
  return { model: model || undefined, effort: effort || undefined };
};

/** Direct Codex app-server v2 client. It never calls tomnycore. */
export const codexMcpConfig = (servers: CoreRunInput['mcpServers']): Record<string, unknown> | undefined => {
  const unique = dedupeCoreMcpServers(servers ?? []);
  if (unique.length === 0) return undefined;
  return {
    mcp_servers: Object.fromEntries(
      unique.map((server) => {
        const config =
          server.transport === 'stdio'
            ? {
                command: server.command,
                args: server.args ?? [],
                ...(server.cwd ? { cwd: server.cwd } : {}),
                ...(server.env?.length
                  ? { env: Object.fromEntries(server.env.map((entry) => [entry.name, entry.value])) }
                  : {}),
              }
            : {
                url: server.url,
                ...(server.headers?.length
                  ? { http_headers: Object.fromEntries(server.headers.map((header) => [header.name, header.value])) }
                  : {}),
              };
        return [server.name, { ...config, enabled: true, required: true }];
      })
    ),
  };
};

/** Keep one logical Codex turn alive while a loopback gateway credential pool recovers. */
export const runCodexWithRetry = async (input: CoreRunInput, operation: () => Promise<void>): Promise<void> =>
  withPersistentAgentRetry({
    signal: input.signal,
    operation,
    agentLabel: input.target.name.trim() || 'Codex',
    onBeforeRetry: () => input.emit({ type: 'delta', text: '', mode: 'replace' }),
    onStatus: (status) => input.emit({ type: 'status', text: status.message }),
  });

export class CodexAppServerAdapter implements CoreAdapter {
  public readonly protocol = 'codex-app-server' as const;
  private child?: ChildProcessWithoutNullStreams;
  private target?: DetectedCoreTarget;
  private initialized?: Promise<void>;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
    private activeTurn?: ActiveTurn;
  private nativeLogin?: { id: string; timer: ReturnType<typeof setTimeout> };
  private nativeLoginStarting = false;
    private stderrTail = '';
    private readonly skillsByWorkspace = new Map<string, Map<string, string>>();
  private readonly skillListeners = new Map<string, Map<string, (catalog: CliCommandDiscovery) => void>>();
    private readonly threadsBySession = new Map<string, string>();
    private operations = 0;
    private runningTurn = false;

  public constructor(private readonly rpcTimeoutMs = RPC_TIMEOUT_MS, private readonly now = Date.now) {}
  private lastUsedAt = Date.now();

  private async withOperation<T>(work: () => Promise<T>): Promise<T> {
    this.operations += 1;
    try {
      return await work();
    } finally {
      this.operations -= 1;
            this.lastUsedAt = this.now();
    }
  }

  public reclaimIdleResources(pressure: 'constrained' | 'critical'): void {
    if (!this.child || this.operations || this.pending.size || this.activeTurn || this.nativeLogin || this.nativeLoginStarting ||
        this.threadsBySession.size || this.skillListeners.size ||
        this.now() - this.lastUsedAt < (pressure === 'critical' ? 15_000 : 60_000)) return;
    this.resetProcess();
  }

    public async listModels(target: DetectedCoreTarget): Promise<ExperimentalCoreModel[]> {
    return this.withOperation(() => this.discoverModels(target));
  }

    public async nativeAccount(target: DetectedCoreTarget, action: 'read' | 'connect' | 'cancel', openBrowser: (url: string) => Promise<void>) {
    return this.withOperation(async () => {
      await this.ensureStarted(target);
      if (action === 'cancel') {
        if (this.nativeLoginStarting) throw new Error('CODEX_LOGIN_BUSY');
        if (this.nativeLogin) {
          const current = this.nativeLogin;
          await this.request('account/login/cancel', { loginId: current.id });
          if (this.nativeLogin === current) this.clearNativeLogin();
        }
      }
      if (this.nativeLogin || this.nativeLoginStarting) return { status: 'pending' as const };
      const result = await this.request('account/read', { refreshToken: false });
      if (!isRecord(result) || !('account' in result)) throw new Error('CODEX_ACCOUNT_RESPONSE_INVALID');
            if (this.nativeLogin || this.nativeLoginStarting) return { status: 'pending' as const };
      if (result.account === null) {
        if (action !== 'connect') return { status: 'signed-out' as const };
        if (this.runningTurn || this.activeTurn || this.threadsBySession.size) throw new Error('CODEX_LOGIN_BUSY');
        this.nativeLoginStarting = true;
        try {
          const login = await this.request('account/login/start', { type: 'chatgpt' });
          if (!isRecord(login) || login.type !== 'chatgpt' || typeof login.loginId !== 'string' || !login.loginId || login.loginId.length > 128) throw new Error('CODEX_LOGIN_RESPONSE_INVALID');
          const id = login.loginId;
          try {
            const url = new URL(typeof login.authUrl === 'string' ? login.authUrl : '');
            if (url.origin !== 'https://auth.openai.com' || url.username || url.password || url.hash) throw new Error('CODEX_LOGIN_URL_INVALID');
            const timer = setTimeout(() => {
              if (this.nativeLogin?.id !== id) return;
              void this.request('account/login/cancel', { loginId: id }).catch((): undefined => undefined).finally(() => {
                if (this.nativeLogin?.id === id) this.clearNativeLogin();
              });
            }, 10 * 60_000);
            timer.unref?.();
            this.nativeLogin = { id, timer };
            await openBrowser(url.href);
            return { status: 'pending' as const };
          } catch {
            await this.request('account/login/cancel', { loginId: id }).catch((): undefined => undefined);
            this.clearNativeLogin();
            throw new Error('CODEX_LOGIN_BROWSER_FAILED');
          }
        } finally { this.nativeLoginStarting = false; }
      }
      if (!isRecord(result.account) || result.account.type !== 'chatgpt') return { status: 'other-account' as const };
      const account = result.account;
      const identity = typeof account.email === 'string' && account.email.length <= 512 && !/[\x00-\x1f\x7f]/u.test(account.email) ? account.email : undefined;
      const plan = typeof account.planType === 'string' && /^[a-zA-Z0-9_-]{1,64}$/u.test(account.planType) ? account.planType : undefined;
            const models = await this.discoverModels(target).catch((): ExperimentalCoreModel[] => []);
      // Use only the normalized, documented rate-limit fields; do not expose raw RPC payloads.
      const usage = await this.request('account/rateLimits/read', {}).catch((): null => null);
      const limits = isRecord(usage) && isRecord(usage.rateLimits) ? usage.rateLimits : null;
      const windows = ['primary', 'secondary'].flatMap((key) => {
        const window = limits?.[key];
        if (!isRecord(window) || typeof window.usedPercent !== 'number' || !Number.isFinite(window.usedPercent) || window.usedPercent < 0 || window.usedPercent > 100) return [];
        return [{ kind: key, usedPercent: window.usedPercent, ...(typeof window.windowDurationMins === 'number' && Number.isSafeInteger(window.windowDurationMins) && window.windowDurationMins > 0 ? { minutes: window.windowDurationMins } : {}) }];
      });
      // Ensure an account change during the catalog/usage reads does not publish stale information.
      const latest = await this.request('account/read', { refreshToken: false });
      if (!isRecord(latest) || !isRecord(latest.account) || latest.account.type !== 'chatgpt' ||
          latest.userId !== result.userId || latest.account.email !== account.email || latest.account.planType !== account.planType ||
          latest.account.workspaceName !== account.workspaceName) throw new Error('CODEX_ACCOUNT_CHANGED');
      return { status: 'connected' as const, identity, plan, models: models.map(({key,label}) => ({key,label})), windows };
    });
  }

  private clearNativeLogin(): void {
    if (this.nativeLogin) clearTimeout(this.nativeLogin.timer);
    this.nativeLogin = undefined;
  }

  private async discoverModels(target: DetectedCoreTarget): Promise<ExperimentalCoreModel[]> {
    await this.ensureStarted(target);
    const response = await this.request('model/list', { includeHidden: false, limit: 100 });
    if (!isRecord(response) || !Array.isArray(response.data)) return [];
    const models: ExperimentalCoreModel[] = [];
    for (const item of response.data) {
      if (!isRecord(item)) continue;
      const modelId = typeof item.model === 'string' ? item.model : typeof item.id === 'string' ? item.id : '';
      if (!modelId) continue;
      const displayName = typeof item.displayName === 'string' ? item.displayName : modelId;
      const efforts = Array.isArray(item.supportedReasoningEfforts) ? item.supportedReasoningEfforts : [];
      const defaultEffort = typeof item.defaultReasoningEffort === 'string' ? item.defaultReasoningEffort : '';
      if (efforts.length === 0) {
        models.push({ key: modelId, modelId, label: displayName, isDefault: item.isDefault === true });
        continue;
      }
      for (const rawEffort of efforts) {
        if (!isRecord(rawEffort) || typeof rawEffort.reasoningEffort !== 'string') continue;
        const effort = rawEffort.reasoningEffort;
        models.push({
          key: `${modelId}::${effort}`,
          modelId,
          label: `${displayName} (${effort})`,
          isDefault: item.isDefault === true && effort === defaultEffort,
        });
      }
    }
    return models;
  }

    /** Codex exposes skills through skills/list (not a TUI slash-command registry).
   * Give them explicit /skill:<name> aliases rather than inventing unsupported built-in slash commands. */
    public async listCommands(
    target: DetectedCoreTarget, workspace: string, logicalSessionId = '',
        onUpdate?: (catalog: CliCommandDiscovery) => void
  ): Promise<CliCommandDiscovery> {
    return this.withOperation(() => this.discoverCommands(target, workspace, logicalSessionId, onUpdate));
  }

  private async discoverCommands(
    target: DetectedCoreTarget, workspace: string, logicalSessionId: string,
    onUpdate?: (catalog: CliCommandDiscovery) => void
  ): Promise<CliCommandDiscovery> {
        const cwd = requireWorkspace(workspace);
    try {
      await this.ensureStarted(target);
      // Process initialization clears stale subscribers from the previous Codex instance.
      if (onUpdate) {
        const subscribers = this.skillListeners.get(cwd) ?? new Map();
        subscribers.set(logicalSessionId, onUpdate);
        this.skillListeners.set(cwd, subscribers);
      }
      const response = await this.request('skills/list', { cwds: [cwd], forceReload: true });
      if (!isRecord(response) || !Array.isArray(response.data)) return { status: 'unsupported', commands: [] };
      const paths = new Map<string, string>();
      const commands: Array<{ name: string; description: string }> = [];
      for (const group of response.data.slice(0, 64)) {
        if (!isRecord(group) || group.cwd !== cwd || !Array.isArray(group.skills)) continue;
        for (const raw of group.skills.slice(0, 2_048)) {
          if (!isRecord(raw) || raw.enabled === false) continue;
          const name = typeof raw.name === 'string' ? raw.name : '';
          const skillPath = typeof raw.path === 'string' ? raw.path : '';
          if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,71}$/u.test(name) || !skillPath || paths.has(name)) continue;
          paths.set(name, skillPath);
          const description = typeof raw.description === 'string' ? raw.description.slice(0, 300) : '';
          commands.push({ name: `skill:${name}`, description: `Codex skill: ${description}` });
          if (commands.length >= 1_024) break;
        }
        if (commands.length >= 1_024) break;
      }
      this.skillsByWorkspace.set(cwd, paths);
            return { status: 'available', commands, origin: 'codex-app-server' };
    } catch {
      return { status: 'unavailable', commands: [] };
    }
  }

    public releaseCommands(logicalSessionId: string): void {
    for (const [cwd, subscribers] of this.skillListeners) {
      subscribers.delete(logicalSessionId);
      if (subscribers.size === 0) this.skillListeners.delete(cwd);
    }
    for (const key of this.threadsBySession.keys()) {
      const identity: unknown = JSON.parse(key);
      if (Array.isArray(identity) && identity[1] === logicalSessionId) this.threadsBySession.delete(key);
    }
  }

  public async run(input: CoreRunInput): Promise<void> {
        if (this.runningTurn) throw new Error('Codex app-server is already processing a turn.');
    this.runningTurn = true;
    try {
      await this.withOperation(() => runCodexWithRetry(input, () => this.runAttempt(input)));
    } finally {
      this.runningTurn = false;
    }
  }

  private async runAttempt(input: CoreRunInput): Promise<void> {
    throwIfAborted(input.signal);
    await this.ensureStarted(input.target);
    if (this.activeTurn) throw new Error('Codex app-server is already processing a turn.');

    const cwd = requireWorkspace(input.workspace);
        const selected = parseModelKey(input.modelKey);
    const key = JSON.stringify([cwd, input.sessionId]);
    let threadId = input.persistentSession ? this.threadsBySession.get(key) : undefined;
    if (!threadId) {
      input.emit({ type: 'status', text: 'Starting a Codex app-server thread...' });
      const started = await this.request('thread/start', {
        cwd,
        model: selected.model,
        approvalPolicy: 'never',
        sandbox: codexSandboxForPermission(input.permissionMode),
        ephemeral: true,
        config: codexMcpConfig(input.mcpServers),
      });
      if (!isRecord(started) || !isRecord(started.thread) || typeof started.thread.id !== 'string') {
        throw new Error('Codex app-server returned an invalid thread/start response.');
      }
      threadId = started.thread.id;
      if (input.persistentSession) this.threadsBySession.set(key, threadId);
    }
    const skillMatch = /^\/skill:([a-zA-Z0-9][a-zA-Z0-9_.-]{0,71})(?=\s|$)/u.exec(input.prompt);
    const skill = skillMatch?.[1];
    const skillPath = skill ? this.skillsByWorkspace.get(cwd)?.get(skill) : undefined;
    if (skill && !skillPath) throw new Error('CODEX_SKILL_NOT_DISCOVERED');
    const codexPrompt = skill
      ? `$${skill}${input.prompt.slice(skillMatch![0].length)}`
      : input.prompt;

    await withCodexTurnInput(
            codexPrompt,
      input.attachments,
      (turnInput) =>
        new Promise<void>((resolve, reject) => {
          if (skill && skillPath) turnInput.push({ type: 'skill', name: skill, path: skillPath });
          let turn: ActiveTurn;
          const onAbort = (): void => {
            if (turn.turnId)
              void this.request('turn/interrupt', { threadId, turnId: turn.turnId }).catch((): void => undefined);
            this.finishTurn(new Error('The request was cancelled.'));
          };
          const cleanup = (): void => input.signal.removeEventListener('abort', onAbort);
          turn = {
            threadId,
            emit: input.emit,
            resolve: () => {
              cleanup();
              resolve();
            },
                        reject: (error) => {
              cleanup();
              this.threadsBySession.delete(key);
              reject(error);
            },
          };
          this.activeTurn = turn;
          input.signal.addEventListener('abort', onAbort, { once: true });
          void this.request('turn/start', {
            threadId,
            input: turnInput,
            model: selected.model,
            effort: selected.effort,
          })
            .then((response) => {
              if (this.activeTurn !== turn) return;
              if (isRecord(response) && isRecord(response.turn) && typeof response.turn.id === 'string') {
                turn.turnId = response.turn.id;
              }
            })
                        .catch((error) => {
              if (this.activeTurn === turn) this.finishTurn(error instanceof Error ? error : new Error(String(error)));
            });
        })
    );
  }

    public async dispose(): Promise<void> {
    this.resetProcess();
  }

  private resetProcess(): void {
        const child = this.child;
    this.clearNativeLogin();
    this.child = undefined;
    this.failAll(new Error('Codex app-server was disposed.'));
    child?.kill();
        this.initialized = undefined;
    this.threadsBySession.clear();
        this.skillsByWorkspace.clear();
    this.skillListeners.clear();
  }

  private async ensureStarted(target: DetectedCoreTarget): Promise<void> {
        if (this.child && !this.child.killed && this.target?.command === target.command && this.target?.id === target.id && JSON.stringify(this.target.args) === JSON.stringify(target.args)) {
      await this.initialized;
      return;
    }
        if (this.child && (this.activeTurn || this.pending.size || this.nativeLogin || this.nativeLoginStarting || this.runningTurn && this.operations > 1)) {
      throw new Error('Cannot replace a busy Codex app-server.');
    }
    this.resetProcess();
    this.stderrTail = '';
    this.target = target;
    const child = spawnTarget(target);
    this.child = child;
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
            if (this.child === child) this.stderrTail = `${this.stderrTail}${chunk}`.slice(-4000);
    });
        createInterface({ input: child.stdout }).on('line', (line) => { if (this.child === child) this.onLine(line); });
    child.once('error', (error) => {
      if (this.child !== child) return;
      this.failAll(error);
      this.resetProcess();
    });
    child.once('exit', (code) => {
      if (this.child !== child) return;
      const suffix = this.stderrTail.trim() ? `\n${this.stderrTail.trim()}` : '';
      this.failAll(new Error(`${formatSpawnLabel(target)} exited with code ${String(code)}.${suffix}`));
            this.resetProcess();
    });
    this.initialized = (async () => {
      await this.request('initialize', {
        clientInfo: { name: 'tomny-direct-core', title: 'Tomny Direct Core', version: '0.1.0' },
        capabilities: null,
      });
            if (this.child !== child) throw new Error('Codex startup was invalidated.');
      this.notify('initialized');
    })();
    try {
      await this.initialized;
    } catch (error) {
      if (this.child === child) this.resetProcess();
      throw error;
    }
  }

  private request(method: string, params?: JsonRecord): Promise<unknown> {
    const child = this.child;
    if (!child || child.killed) return Promise.reject(new Error('Codex app-server is not running.'));
        if (this.pending.size >= MAX_PENDING_REQUESTS) return Promise.reject(new Error('Codex RPC queue is full.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Codex RPC deadline exceeded.'));
            }, this.rpcTimeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`, (error) => {
        if (!error) return;
                clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      });
    });
  }

  private notify(method: string, params?: JsonRecord): void {
    this.child?.stdin.write(`${JSON.stringify({ method, params })}\n`);
  }

  private onLine(line: string): void {
    let message: JsonRecord;
    try {
      const parsed: unknown = JSON.parse(line);
      if (!isRecord(parsed)) return;
      message = parsed;
    } catch {
      return;
    }
    if (typeof message.id === 'number') {
      const pending = this.pending.get(message.id);
      if (!pending) return;
            this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (isRecord(message.error)) {
        pending.reject(
          new Error(typeof message.error.message === 'string' ? message.error.message : JSON.stringify(message.error))
        );
      } else {
        pending.resolve(message.result);
      }
      return;
    }
        const method = typeof message.method === 'string' ? message.method : '';
    const params = isRecord(message.params) ? message.params : {};
        if (method === 'account/login/completed' && this.nativeLogin?.id === params.loginId) {
      this.clearNativeLogin();
      return;
    }
    if (method === 'skills/changed' && this.target) {
      const target = this.target;
      for (const [cwd, subscribers] of this.skillListeners) {
        void this.listCommands(target, cwd).then((catalog) => {
          for (const listener of subscribers.values()) {
            try { listener(catalog); } catch (error) { console.warn('[Codex skills] listener failed', error); }
          }
        }).catch((error) => console.warn('[Codex skills] refresh failed', error));
      }
      return;
    }
        const turn = this.activeTurn;
    if (!turn) return;
    // A delayed notification from an interrupted thread must not mutate a new turn.
    if (typeof params.threadId === 'string' && params.threadId !== turn.threadId) return;
    const incomingTurnId = typeof params.turnId === 'string' ? params.turnId : isRecord(params.turn) ? stringProp(params.turn, 'id') : '';
    if (turn.turnId && incomingTurnId && incomingTurnId !== turn.turnId) return;
    if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
      turn.emit({ type: 'delta', text: params.delta, mode: 'append' });
      return;
    }
    if (method.toLowerCase().includes('reasoning') && typeof params.delta === 'string') {
      turn.emit({ type: 'thinking', text: params.delta });
      return;
    }
    if (method === 'item/started' || method === 'item/completed') {
      const item = isRecord(params.item) ? params.item : params;
      const itemType = stringProp(item, 'type');
      if (!shouldDisplayCodexItemStep(itemType)) return;
            // A raw shell command is an argument, never a safe tool title.
      const title = stringProp(item, 'title') || stringProp(item, 'name') || itemType;
      if (/tool|command|exec|mcp|filechange|fileread|websearch|applypatch|file_search/iu.test(itemType)
        || /tool|command|exec|mcp/iu.test(title)) {
        if (method === 'item/started') {
          const event: CoreAdapterEvent = {
            type: 'tool-call',
            tool: title || 'Codex tool',
            callId: stringProp(item, 'id'),
            text: title || method,
            phase: 'running',
            ...(toolInputFromCodexItem(item) !== undefined ? { input: toolInputFromCodexItem(item) } : {}),
          };
          turn.emit(event);
        } else {
          const event: CoreAdapterEvent = {
            type: 'tool-result',
            tool: title || 'Codex tool',
            callId: stringProp(item, 'id'),
            text: title || method,
            outcome: stringProp(item, 'status') === 'failed' ? 'error' : 'success',
            ...(toolInputFromCodexItem(item) !== undefined ? { input: toolInputFromCodexItem(item) } : {}),
          };
          turn.emit(event);
        }
        return;
      }
      if (title) turn.emit({ type: 'step', text: title });
      return;
    }
    if (method === 'turn/completed') {
      const rawTurn = isRecord(params.turn) ? params.turn : {};
      if (rawTurn.status === 'failed') {
        const rawError = isRecord(rawTurn.error) ? rawTurn.error : {};
        this.finishTurn(new Error(typeof rawError.message === 'string' ? rawError.message : 'Codex turn failed.'));
      } else {
        this.finishTurn();
      }
    }
  }

  private finishTurn(error?: Error): void {
    const turn = this.activeTurn;
    if (!turn) return;
    this.activeTurn = undefined;
    if (error) turn.reject(error);
    else turn.resolve();
  }

  private failAll(error: Error): void {
        for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    this.finishTurn(error);
  }
}
