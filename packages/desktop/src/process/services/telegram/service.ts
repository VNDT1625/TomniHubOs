import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { PersonalSttStore } from './personalStt';
import type { FusionSuggestion } from './sttFusion';
import { canRequestVoiceRecovery, safeVoiceRecoveryCandidates } from './voiceRecovery';
import { renderVoiceProgress, renderVoiceCorrectionStages, voiceCorrectionSourceLabel, type VoiceProgressStage } from './voiceProgress';
import { renderTelegramReplyHtml } from './formatReply';
import { renderTelegramAgentToolActivity } from './forwardAgentReply';
import { createOmniTrafficRecorder } from '../../omni-gateway/omniTrafficRecorder';
import { redactSecretText } from '../../agentRuntime/agentMesh/security';
import { parseTelegramAgentQuestion, type TelegramAgentQuestion } from './agentQuestion';
import { readTelegramArtifact, splitOutputArtifactManifest, type TelegramArtifact } from './outgoingArtifacts';
import { copyLocalTelegramFile, resolveLocalTelegramFile, resolveTelegramTransferPolicy, streamTelegramResponseToFile,
  telegramDownloadUrl, TELEGRAM_MAX_BATCH_BYTES, type TelegramFileTransferSettings } from './fileTransfer';
import { mkdir, readFile, realpath, rename, stat, writeFile, unlink } from 'node:fs/promises';
import * as path from 'node:path';
import type {
    IChannelPairingRequest,
  IChannelPendingVerification,
  IChannelPluginStatus,
  IChannelSession,
  IChannelUser,
} from '@/common/types/channel/channel';
import type { TProviderWithModel } from '@/common/config/storage';
import type { NativeConversationService } from '@process/services/database/nativeConversation';
import type { SecretVault } from '@process/agentRuntime/secretVault';
import { filterTranscriptNoise } from './sttFusion';
import {
  MAX_VOICE_BYTES,
    checkVoice,
  cleanTranscript,
  filenameFor,
  parseVoiceCallback,
  voiceCallbackData,
  VoiceSetupError,
  type TelegramVoiceInfo,
  type VoiceTranscriber,
} from './voice';
import {
  TELEGRAM_UPLOAD_DIRECTORY,
  STAGED_ATTACHMENT_TTL_MS,
  pruneExpiredTelegramAttachments,
  pickAttachment,
  splitTelegramText,
  storedAttachmentName,
  type TelegramAttachment,
  type TelegramAttachmentMessage,
} from './attachments';

type TelegramUser = { id: number; username?: string; first_name?: string; last_name?: string };
type TelegramMessage = TelegramAttachmentMessage & {
  chat: { id: number; type?: string };
  from?: TelegramUser;
  text?: string;
  caption?: string;
  voice?: TelegramVoiceInfo;
    audio?: TelegramVoiceInfo;
  message_id?: number;
  reply_to_message?: { message_id?: number };
};
type TelegramCallbackQuery = { id: string; from: TelegramUser; data?: string; message?: { chat: { id: number; type?: string }; message_id?: number } };
type TelegramUpdate = { update_id: number; message?: TelegramMessage; callback_query?: TelegramCallbackQuery };
type TelegramBot = { id: number; username?: string };
type TelegramResult<T> = { ok: boolean; result?: T; description?: string };

/** Only bot-owned progress messages are registered for auto deletion. */
type ProgressReceipts = { chatId: number; ids: Set<number>; requestId?: string; preserve?: boolean };
const MAX_TELEGRAM_AGENT_TOOL_STEPS = 24;
type VoiceProgress = ((stage: VoiceProgressStage, detail?: string) => Promise<void>) & {
  receipts: ProgressReceipts;
};

type State = {
  version: 1;
  enabled: boolean;
  secretHandle?: string;
  botUsername?: string;
  offset: number;
  pairings: IChannelPairingRequest[];
  users: IChannelUser[];
    sessions: IChannelSession[];
  /** Unverified Desktop-approved requests cannot execute any Agent command. */
  pendingVerifications?: Array<{
    platformUserId: string; chatId: number; displayName?: string;
    salt: string; digest: string; expiresAt: number; attempts: number;
  }>;
};

export type TelegramChannelEvents = {
  pairingRequested: (value: IChannelPairingRequest) => void;
  userAuthorized: (value: IChannelUser) => void;
  statusChanged: (value: IChannelPluginStatus) => void;
};

export type TelegramChannelDeps = {
  statePath: string;
  /** Main-owned local diagnostics directory. */
  monitorRootPath?: string;
  vault: SecretVault;
  conversations: NativeConversationService;
  events: TelegramChannelEvents;
    fetchImpl?: typeof fetch;
  /** Main-owned transfer setting; a local endpoint must be loopback and explicitly enabled. */
  readFileTransferSettings?: () => Promise<TelegramFileTransferSettings | undefined>;
  readSettings: () => Promise<{
    model?: TProviderWithModel;
        agent?: { agent_type: string; backend?: string; id?: string; custom_agent_id?: string; name?: string };
    /** Configured locally in Desktop Settings, never by a Telegram sender. */
    permissionMode?: string;
    computerControl?: boolean;
  }>;
  /**
   * Turns a voice message into text. Without it the bot says that voice is not set up. The audio goes to
   * whatever service this function calls, so it is Main's to provide and is only used under the same governed
   * egress admission as every other Telegram call.
   */
  transcribeVoice?: VoiceTranscriber;
  /** Looks up the configured transcriber each time, so a change in settings applies without a restart. */
  resolveVoiceTranscriber?: () => Promise<VoiceTranscriber | undefined>;
  /** Per-authorized-speaker local STT hints and verified transcripts (no model permissions). */
  personalStt?: PersonalSttStore;
    /** Main-owned Telegram Agent progress pacing; tests can disable delays. */
  agentProgressMinIntervalMs?: number;
  /** Optional, user-triggered, governed model invocation. Never called automatically. */
  recoverVoiceText?: (heard: string, partial?: string) => Promise<unknown>;
  /** Observe Laya's candidate ranking only; never changes a transcript or grants execution. */
  shadowRankVoice?: (heard: string, candidate: string) => Promise<unknown>;
  /** Resolve a directory for Telegram independently of open/recent chats; never send without one. */
  resolveWorkspace?: () => Promise<string | undefined>;
  /** Read-only diagnostic: whether a voice model is configured and installed. */
  readVoiceModelStatus?: () => Promise<string>;
  readVoicePrompt?: () => Promise<string>;
  useVocabularyHints?: () => Promise<boolean>;
  learnAppChatVocabulary?: (userId: string) => Promise<void>;
  /** Main-only online-account gate. */
  requireAuthenticatedAccount?: () => void;
  /**
   * Main-owned governed egress admission. Undefined is deny: a saved Telegram
   * configuration must never resume polling merely because an account signed in.
   */
  isExternalAuthorityGranted?: () => boolean;
  /** Main-owned revocation signal; it aborts an in-flight long poll. */
  subscribeExternalAuthorityRevocation?: (listener: () => void) => () => void;
};

const emptyState = (): State => ({
  version: 1,
  enabled: false,
  offset: 0,
  pairings: [],
  users: [],
  sessions: [],
});

const displayName = (user: TelegramUser): string =>
  user.username?.trim() ? `@${user.username.trim().replace(/^@/u, '')}`
    : [user.first_name, user.last_name].filter(Boolean).join(' ') || String(user.id);

const firstTelegramChatTitle = (message: string): string =>
  message.trim().split(/\r?\n/u)[0].replace(/\s+/gu, ' ').slice(0, 50).trim();

/** Telegram only receives textual assistant output, never a serialized tool/metadata payload. */
const messageText = (value: unknown, depth = 0): string => {
  if (typeof value === 'string') return value;
  if (depth >= 5) return '';
  if (Array.isArray(value)) return value.map((part) => messageText(part, depth + 1)).join('');
  if (!value || typeof value !== 'object') return '';
  const record = value as Record<string, unknown>;
  if (typeof record.content === 'string' || Array.isArray(record.content) || record.content && typeof record.content === 'object') {
    return messageText(record.content, depth + 1);
  }
  return typeof record.text === 'string' ? record.text : '';
};

export class TelegramChannelService {
  private state: State = emptyState();
  private ready: Promise<void>;
  private pollAbort?: AbortController;
  private pollPromise?: Promise<void>;
  /** Transcripts awaiting one speaker click to learn corrections and send the text to Agent. */
  private readonly pendingVoice = new Map<
    string,
    { chatId: number; platformUserId: string; original: string; text: string; suggested?: string; source?: 'C' | 'A' | 'B' | 'M' | 'LLM'; fusion?: { suggestions: readonly FusionSuggestion[]; applied: string }; recovering?: boolean; aiRequested?: boolean; alternatives: string[]; expiresAt: number; receipts: ProgressReceipts }
  >();
      private readonly awaitingCorrection = new Map<string, string>();
  /** Pending two-voice choice is speaker-bound and expires with its two transcripts. */
  private readonly voiceBundles = new Map<string, { ids: [string, string]; chatId: number; platformUserId: string; expiresAt: number }>();
  private readonly bundleByVoice = new Map<string, string>();
  /** Sequential voice dispatch releases only on a terminal native Agent event. */
    private readonly voiceCompletionWaiters = new Map<number, { finish: (completed: boolean) => void; timer: ReturnType<typeof setTimeout> }>();

    private awaitVoiceTurn(chatId: number): Promise<boolean> {
    this.finishVoiceTurn(chatId, false);
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => this.finishVoiceTurn(chatId, false), 5 * 60_000);
      timer.unref?.();
      this.voiceCompletionWaiters.set(chatId, { finish: resolve, timer });
    });
  }

  private finishVoiceTurn(chatId: number, completed = true): void {
    const waiting = this.voiceCompletionWaiters.get(chatId);
    if (!waiting) return;
    this.voiceCompletionWaiters.delete(chatId);
    clearTimeout(waiting.timer);
    waiting.finish(completed);
  }
        private readonly verificationPrompts = new Map<number, number>();
  /** OTPs exist only in Main memory, never in the persisted Telegram state. */
  private readonly verificationCodes = new Map<string, { code: string; expiresAt: number }>();
  private readonly agentQuestions = new Map<string, {
    chatId: number; platformUserId: string; conversationId: string;
    question: TelegramAgentQuestion; messageId: number; expiresAt: number;
  }>();
    private readonly fetchImpl: typeof fetch;
    private readonly traffic: ReturnType<typeof createOmniTrafficRecorder>;
  /** Per-chat bounded asynchronous queue: a long-running Agent must never block Telegram getUpdates or /commands. */
    private readonly agentWork = new Map<number, { tail: Promise<void>; count: number }>();
  /** Last reported stage per native Telegram conversation. Distinct stages use distinct messages. */
    private readonly agentStages = new Map<string, 'initializing' | 'submitted' | 'running'>();
    private readonly agentStatusQueues = new Map<number, Promise<void>>();
  /** FIFO of independently tracked requests; concurrent chat turns never delete one another's receipts. */
    private readonly agentReceiptGroups = new Map<string, ProgressReceipts[]>();
  /** One terminal trace per Agent turn; the oldest pending turn is completed first. */
    private readonly agentTurnTraces = new Map<string, string[]>();
  /** Per-turn tool call IDs, not arguments or results; prevents duplicate Telegram notices. */
  private readonly agentToolCalls = new Map<string, { seen: Set<string>; overflowNotified: boolean }>();
  private readonly lastAgentStatusAt = new Map<number, number>();
  /** Recently accepted (chat, message) pairs: a replayed update must not run twice. Bounded, 10-minute TTL. */
  private readonly recentMessageIds = new Map<string, number>();
  /** Pairing prompts already answered per platform user, so a loop cannot flood the owner's approval list. */
  private readonly pairingPromptCounts = new Map<string, number>();
  private static readonly RECENT_MESSAGE_TTL_MS = 10 * 60_000;
  private static readonly RECENT_MESSAGE_LIMIT = 256;
  private static readonly PAIRING_LIMIT = 32;
  private static readonly PAIRING_PROMPT_LIMIT = 3;

    private completeAgentTrace(conversationId: string, status: 'done' | 'waiting' | 'failed', result: string): void {
    this.agentToolCalls.delete(conversationId);
    const pending = this.agentTurnTraces.get(conversationId);
    const id = pending?.shift();
    if (id) this.traffic?.finish(id, status, { result });
    if (pending && !pending.length) this.agentTurnTraces.delete(conversationId);
  }

      private newProgressReceipts(chatId: number, preserve = false): ProgressReceipts {
    return { chatId, ids: new Set<number>(), preserve };
  }

  /** Metadata-only audit line: never receives user text, file IDs, prompts or tokens. */
  private audit(event: string, outcome: 'allowed' | 'denied', reason: string, chatId?: number): void {
    console.info('[Telegram][audit]', JSON.stringify({
      event,
      outcome,
      reason,
      chatId: typeof chatId === 'number' && Number.isFinite(chatId) ? chatId : null,
      at: new Date().toISOString(),
    }));
  }

  /** True when this exact (chat, message) pair was already accepted; bounds the map and expires old keys. */
  private isReplayedMessage(chatId: number, messageId: number | undefined): boolean {
    if (!Number.isSafeInteger(messageId) || messageId! <= 0) return false;
    const now = Date.now();
    for (const [key, acceptedAt] of this.recentMessageIds) {
      if (now - acceptedAt > TelegramChannelService.RECENT_MESSAGE_TTL_MS) this.recentMessageIds.delete(key);
    }
    const key = `${chatId}:${messageId}`;
    if (this.recentMessageIds.has(key)) return true;
    this.recentMessageIds.set(key, now);
    while (this.recentMessageIds.size > TelegramChannelService.RECENT_MESSAGE_LIMIT) {
      const oldest = this.recentMessageIds.keys().next().value;
      if (oldest === undefined) break;
      this.recentMessageIds.delete(oldest);
    }
    return false;
  }

  /** The returned ID must come from a new sendMessage, never a user voice/reply. */
  private async sendProgressReceipt(group: ProgressReceipts, text: string): Promise<void> {
    const sent = await this.call<{ message_id?: number }>(await this.token(), 'sendMessage', {
      chat_id: group.chatId, text,
    });
        if (!group.preserve && Number.isSafeInteger(sent.message_id) && sent.message_id! > 0 && group.ids.size < 32) {
      group.ids.add(sent.message_id!);
    }
  }

    /** Never delete the user's message or Agent answer: only tracked bot receipt IDs. */
    private async removeProgressReceipts(group: ProgressReceipts): Promise<void> {
    // Voice/STT working messages remain temporary; Agent timeline messages are permanent.
    if (group.preserve) return;
    const ids = [...group.ids];
    group.ids.clear();
    if (!ids.length) return;
    const traceId = this.traffic?.begin(`cleanup-${Date.now()}`, 'Desktop → Telegram', 'progress.cleanup',
      { messageCount: ids.length });
    let success = 0;
    let failed = 0;
    try {
      const token = await this.token();
      // Limit Telegram API pressure; one request per known bot-owned message.
      for (let index = 0; index < ids.length; index += 4) {
        const outcomes = await Promise.allSettled(ids.slice(index, index + 4).map((messageId) =>
          this.call(token, 'deleteMessage', { chat_id: group.chatId, message_id: messageId })
        ));
        for (const outcome of outcomes) {
          if (outcome.status === 'fulfilled') success += 1;
          else failed += 1;
        }
      }
    } catch {
      failed = ids.length - success;
    }
    if (traceId) this.traffic?.finish(traceId, failed ? 'failed' : 'done',
      { responseCount: success, messageCount: ids.length, result: failed ? 'partial_cleanup' : 'all_removed' });
    if (failed) console.warn('[Telegram] Progress cleanup incomplete:', failed, 'of', ids.length);
    // A deletion failure must not prevent the Agent from delivering its final reply.
  }

  private shiftAgentReceipts(conversationId: string, group: ProgressReceipts): void {
    const current = this.agentReceiptGroups.get(conversationId);
    if (!current) return;
    const index = current.indexOf(group);
    if (index >= 0) current.splice(index, 1);
    if (!current.length) this.agentReceiptGroups.delete(conversationId);
  }

  /** Preserve message order without making Agent startup wait for Telegram network latency. */
    private postAgentStage(chatId: number, text: string, group?: ProgressReceipts): void {
    const previous = this.agentStatusQueues.get(chatId) ?? Promise.resolve();
    const tail = previous.catch((): void => undefined)
            .then(async () => {
        if (!this.state.enabled || !this.isExternalAuthorityGranted()) return;
        // Telegram limits chat messages to roughly one per second. Never delay Agent execution.
        const interval = this.deps.agentProgressMinIntervalMs ?? 1050;
        const wait = Math.max(0, (this.lastAgentStatusAt.get(chatId) ?? 0) + interval - Date.now());
        if (wait) await new Promise<void>((resolve) => setTimeout(resolve, wait));
        this.lastAgentStatusAt.set(chatId, Date.now());
        await (group ? this.sendProgressReceipt(group, text) : this.sendTelegram(chatId, text));
      })
      .catch(() => console.warn('[Telegram] Agent stage receipt could not be delivered.'));
    this.agentStatusQueues.set(chatId, tail);
    void tail.finally(() => {
      if (this.agentStatusQueues.get(chatId) === tail) this.agentStatusQueues.delete(chatId);
    });
  }
    private readonly lastForwardedMessage = new Map<string, string>();
  /** Serialize artifact batches per paired chat so overlapping Agent turns do not interleave files. */
    private readonly artifactQueues = new Map<number, Promise<void>>();

    private async uploadBatch(chatId: number, workspace: string, references: readonly string[], receipts?: ProgressReceipts): Promise<number> {
    const policy = await this.filePolicy();
    let missing = 0;
    let total = 0;
        let completed = 0;
    for (const reference of references) {
      // Telegram recommends no more than about one message/second per chat.
      if (completed > 0) await new Promise((resolve) => setTimeout(resolve, 1100));
      // Sequential uploads bound per-chat pressure and preserve attachment order.
      const artifact = await readTelegramArtifact(workspace, reference, policy.maxOutgoingBytes);
            if (!artifact || total + artifact.size > TELEGRAM_MAX_BATCH_BYTES) { missing += 1; completed += 1; continue; }
      total += artifact.size;
      try { await this.sendTelegramArtifact(chatId, artifact); }
      catch { missing += 1; }
      completed += 1;
      if (references.length > 5 && completed % 5 === 0 && completed < references.length) {
                await (receipts
          ? this.sendProgressReceipt(receipts, `📤 Đã xử lý ${completed}/${references.length} tệp…`)
          : this.sendTelegram(chatId, `📤 Đã xử lý ${completed}/${references.length} tệp…`))
          .catch((): void => undefined);
      }
    }
    return missing;
  }

    private async queuedUploadBatch(chatId: number, workspace: string, references: readonly string[], receipts?: ProgressReceipts): Promise<number> {
    const previous = this.artifactQueues.get(chatId) ?? Promise.resolve();
    let finish: () => void = () => {};
    const settled = new Promise<void>((resolve) => { finish = resolve; });
    this.artifactQueues.set(chatId, settled);
    try {
      await previous;
            return await this.uploadBatch(chatId, workspace, references, receipts);
    } finally {
      finish();
      if (this.artifactQueues.get(chatId) === settled) this.artifactQueues.delete(chatId);
    }
  }
  private readonly forwardingMessageIds = new Map<string, string>();
    private readonly restoredTelegramTitles = new Set<string>();
    private stagedCleanupStarted = false;
  /** Serialize writes so Telegram polling and conversation creation cannot rename the same temp file. */
  private stateSaveTail: Promise<void> = Promise.resolve();

  /** Perform a bounded cleanup for persisted Telegram session workspaces on startup. */
  private cleanupRecoveredStaging(): void {
    if (this.stagedCleanupStarted) return;
    this.stagedCleanupStarted = true;
    const workspaces = [...new Set(this.state.sessions.map((session) => session.workspace))]
      .filter((workspace): workspace is string => typeof workspace === 'string' && path.isAbsolute(workspace))
      .slice(0, 64);
    void Promise.allSettled(workspaces.map((workspace) => pruneExpiredTelegramAttachments(workspace)));
  }
  /** Latest verified sender name supplied by the Telegram update, rather than a hardcoded group label. */
  private readonly telegramNames = new Map<string, string>();
  /** Per-session, one-use remote permission prompts. No broad "always allow" through Telegram. */
  private readonly pendingPermissions = new Map<string, {
    permissionId: string; chatId: number; platformUserId: string; expiresAt: number;
  }>();
  private readonly forwardedPermissionIds = new Set<string>();
  /** Telegram typing lasts about five seconds; refresh while awaiting Agent response. */
  private readonly typing = new Map<number, { timer: ReturnType<typeof setInterval>; deadline: ReturnType<typeof setTimeout> }>();

  public constructor(private readonly deps: TelegramChannelDeps) {
        this.fetchImpl = deps.fetchImpl ?? fetch;
    this.traffic = createOmniTrafficRecorder(deps.monitorRootPath);
    this.ready = this.load();
    deps.subscribeExternalAuthorityRevocation?.(() => {
      void this.suspendPolling();
    });
  }

  public async status(): Promise<IChannelPluginStatus> {
    await this.ready;
    return {
      id: 'telegram',
      type: 'telegram',
      name: 'Telegram',
      enabled: this.state.enabled,
      connected: Boolean(this.state.enabled && this.state.botUsername),
      status: this.state.enabled ? 'running' : 'disabled',
      activeUsers: this.state.users.length,
      botUsername: this.state.botUsername,
      hasToken: Boolean(this.state.secretHandle),
    };
  }

  public async test(token: string): Promise<{ success: boolean; bot_username?: string; error?: string }> {
    try {
      this.requireExternalAuthority();
      const bot = await this.call<TelegramBot>(token.trim(), 'getMe');
      return { success: true, bot_username: bot.username };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  public async enable(token: string): Promise<void> {
    this.requireExecutionAccess();
    this.requireExternalAuthority();
    await this.ready;
    const normalizedToken = token.trim() || (await this.token());
    const bot = await this.call<TelegramBot>(normalizedToken, 'getMe');
    if (token.trim()) {
      if (this.state.secretHandle) await this.deps.vault.remove(this.state.secretHandle);
      const secret = await this.deps.vault.put(
        {
          label: 'Telegram Bot Token',
          kind: 'token',
          fields: ['token'],
          binding: { surfaces: ['telegram'], purposes: ['telegram-bot'], targets: ['telegram'] },
        },
        { token: normalizedToken }
      );
      this.state.secretHandle = secret.handle;
    }
    this.state.botUsername = bot.username;
    this.state.enabled = true;
    await this.save();
    this.deps.events.statusChanged(await this.status());
        this.cleanupRecoveredStaging();
    this.startPolling();
  }

  public async disable(): Promise<void> {
    await this.ready;
        this.state.enabled = false;
    this.lastAgentStatusAt.clear();
    this.stopAllTyping();
    await this.suspendPolling();
    await this.save();
    this.deps.events.statusChanged(await this.status());
  }

    /**
   * Desktop Agent outbound notification. Reuses the native bot vault and
   * verified private pairing; never accepts a caller-supplied chat id.
   */
    public async notificationReady(): Promise<boolean> {
    await this.ready;
    try {
      this.requireExecutionAccess();
      return this.isExternalAuthorityGranted() && Boolean(this.state.enabled && this.state.secretHandle && this.state.botUsername) &&
        this.state.users.filter(entry => entry.platformType === 'telegram').length === 1;
    } catch {
      return false;
    }
  }

  public async notifyPairedUser(
    message: string,
        approve: (detail: string) => Promise<boolean>,
    signal?: AbortSignal,
    scopeActive: () => boolean = () => true
  ): Promise<{ delivered: true }> {
    await this.ready;
    const check = () => {
            signal?.throwIfAborted();
      if (!scopeActive()) throw new Error('TELEGRAM_NOTIFICATION_DENIED');
      this.requireExecutionAccess();
      this.requireExternalAuthority();
      if (!this.state.enabled || !this.state.secretHandle || !this.state.botUsername) {
        throw new Error('TELEGRAM_NOT_CONFIGURED');
      }
    };
    check();
    const safe = redactSecretText(message);
    if (!message.trim() || message.length > 1000 || safe.redacted) throw new Error('TELEGRAM_NOTIFICATION_INVALID_OR_SECRET');
    const users = this.state.users.filter((entry) => entry.platformType === 'telegram');
    if (users.length !== 1) throw new Error('TELEGRAM_NOTIFICATION_REQUIRES_ONE_VERIFIED_RECIPIENT');
    const user = users[0];
    const chatId = Number(user.platformUserId);
    if (!Number.isSafeInteger(chatId) || chatId <= 0) throw new Error('TELEGRAM_NOTIFICATION_INVALID_RECIPIENT');
    const handle = this.state.secretHandle;
    const stillAuthorized = () => {
      check();
      if (this.state.secretHandle !== handle || this.state.users.filter((entry) => entry.platformType === 'telegram').length !== 1 ||
          !this.state.users.some((entry) => entry.id === user.id && entry.platformUserId === user.platformUserId)) {
        throw new Error('TELEGRAM_NOTIFICATION_RECIPIENT_CHANGED');
      }
    };
    if (!(await approve('Send Telegram notification to verified private chat ' + chatId + ':\n' + message))) {
      throw new Error('TELEGRAM_NOTIFICATION_DENIED');
    }
    stillAuthorized();
    try {
      const credential = await this.token();
      stillAuthorized();
            if (message.includes(credential)) throw new Error('TELEGRAM_NOTIFICATION_INVALID_OR_SECRET');
      await this.call(credential, 'sendMessage', { chat_id: chatId, text: message }, signal, stillAuthorized);
    } catch {
      throw new Error('TELEGRAM_NOTIFICATION_DELIVERY_FAILED');
    }
    return { delivered: true };
  }

  public async pendingPairings(): Promise<IChannelPairingRequest[]> {
    await this.ready;
    const now = Date.now();
    this.state.pairings = this.state.pairings.filter((item) => item.expiresAt > now);
    return structuredClone(this.state.pairings);
  }

  public async authorizedUsers(): Promise<IChannelUser[]> {
    await this.ready;
    return structuredClone(this.state.users);
  }

  public async activeSessions(): Promise<IChannelSession[]> {
    await this.ready;
    return structuredClone(this.state.sessions);
  }

    /**
   * First factor: Desktop approves the Telegram identity.
   * Second factor: Desktop reveals a NEW one-time 6-digit code which must be
   * entered by the same Telegram sender before any Agent access is granted.
   */
  public async approve(code: string): Promise<{ verificationCode: string; expiresAt: number }> {
    this.requireExecutionAccess();
    this.requireExternalAuthority();
    await this.ready;
    const pairing = this.state.pairings.find((item) => item.code === code && item.expiresAt > Date.now());
    if (!pairing) throw new Error('Pairing code is invalid or expired.');
    const verificationCode = String(randomInt(100_000, 1_000_000));
    const salt = randomUUID();
    const expiresAt = Date.now() + 5 * 60_000;
    const digest = await this.verificationDigest(salt, pairing.platformUserId, verificationCode);
    this.state.pendingVerifications = (this.state.pendingVerifications ?? [])
      .filter((entry) => entry.expiresAt > Date.now() && entry.platformUserId !== pairing.platformUserId);
    this.state.pendingVerifications.push({
      platformUserId: pairing.platformUserId, chatId: Number(pairing.platformUserId),
      displayName: pairing.display_name, salt, digest, expiresAt, attempts: 0,
        });
    this.state.pairings = this.state.pairings.filter((item) => item.code !== code);
    this.verificationCodes.set(pairing.platformUserId, { code: verificationCode, expiresAt });
    await this.save();
    // Do not reveal the secret over Telegram; only the authenticated Desktop sees it.
    await this.sendVerificationPrompt(Number(pairing.platformUserId)).catch((): void => undefined);
    return { verificationCode, expiresAt };
  }

        /** Desktop may list unfinished OTP challenges without receiving any OTP secrets. */
  public async pendingVerificationRequests(): Promise<IChannelPendingVerification[]> {
    this.requireExecutionAccess();
    await this.ready;
    return (this.state.pendingVerifications ?? [])
      .filter((entry) => entry.expiresAt > Date.now() && entry.attempts < 5
        && !this.state.users.some((user) => user.platformUserId === entry.platformUserId))
      .map((entry) => ({ platformUserId: entry.platformUserId, display_name: entry.displayName, expiresAt: entry.expiresAt }));
  }

  /** Reopen the same OTP; after an app restart rotate it because only its HMAC survives on disk. */
  public async revealVerification(platformUserId: string): Promise<{ verificationCode: string; expiresAt: number }> {
    this.requireExecutionAccess();
    this.requireExternalAuthority();
    await this.ready;
    const pending = (this.state.pendingVerifications ?? []).find((entry) =>
      entry.platformUserId === platformUserId && entry.expiresAt > Date.now() && entry.attempts < 5
      && !this.state.users.some((user) => user.platformUserId === entry.platformUserId));
    if (!pending) throw new Error('Mã xác minh đã hết hạn hoặc đã sử dụng. Hãy gửi /start trong Telegram để ghép cặp lại.');
    const cached = this.verificationCodes.get(platformUserId);
    if (cached && cached.expiresAt === pending.expiresAt) {
      return { verificationCode: cached.code, expiresAt: cached.expiresAt };
    }
    // The Desktop restarted: replace the unreadable HMAC, retaining the expiry and failed-attempt budget.
    const verificationCode = String(randomInt(100_000, 1_000_000));
    pending.salt = randomUUID();
    pending.digest = await this.verificationDigest(pending.salt, platformUserId, verificationCode);
    this.verificationCodes.set(platformUserId, { code: verificationCode, expiresAt: pending.expiresAt });
    await this.save();
    return { verificationCode, expiresAt: pending.expiresAt };
  }

    private async verificationDigest(salt: string, userId: string, code: string): Promise<string> {
    // A six-digit code is brute-forceable offline if only a salted hash is stored.
    // Bind its digest to the bot credential held in SecretVault (never persisted).
    return createHmac('sha256', await this.token())
      .update(`telegram-verify:v1:${salt}:${userId}:${code}`).digest('hex');
  }

  private async sendVerificationPrompt(chatId: number): Promise<void> {
    const sent = await this.call<{ message_id?: number }>(await this.token(), 'sendMessage', {
      chat_id: chatId,
      text: '🔐 Desktop đã đồng ý ghép cặp. Nhập mã xác minh 6 chữ số đang hiển thị trên Desktop trong 5 phút. Chưa có quyền Agent cho tới khi xác minh xong.',
      reply_markup: { force_reply: true, input_field_placeholder: 'Mã xác minh 6 số' },
    });
    if (Number.isSafeInteger(sent.message_id)) this.verificationPrompts.set(chatId, sent.message_id!);
  }

  private async verifyPairing(platformUserId: string, chatId: number, code: string): Promise<boolean> {
    const match = (this.state.pendingVerifications ?? []).find((entry) =>
      entry.platformUserId === platformUserId && entry.chatId === chatId);
    if (!match || match.expiresAt <= Date.now() || match.attempts >= 5) return false;
    match.attempts += 1;
    const expected = Buffer.from(match.digest, 'hex');
    const actual = Buffer.from(await this.verificationDigest(match.salt, platformUserId, code), 'hex');
    const valid = /^\d{6}$/u.test(code) && timingSafeEqual(expected, actual);
        if (valid || match.attempts >= 5) {
      this.state.pendingVerifications = this.state.pendingVerifications?.filter((entry) => entry !== match);
      this.verificationCodes.delete(platformUserId);
    }
    if (valid) {
      const user: IChannelUser = {
        id: randomUUID(), platformUserId, platformType: 'telegram',
        display_name: match.displayName, authorizedAt: Date.now(),
      };
      if (!this.state.users.some((entry) => entry.platformUserId === platformUserId)) {
        this.state.users.push(user);
        this.deps.events.userAuthorized(user);
      }
    }
    await this.save();
    return valid;
  }

  public async reject(code: string): Promise<void> {
    await this.ready;
        this.state.pairings = this.state.pairings.filter((item) => item.code !== code);
    await this.save();
  }

    public async revoke(userId: string): Promise<void> {
    await this.ready;
    const user = this.state.users.find((item) => item.id === userId);
    if (!user) return;
    // Revoke authorization synchronously before any slow cleanup. Never let a
    // user's STT deletion or a stuck Agent job block polling for other users.
    this.state.users = this.state.users.filter((item) => item.id !== userId);
    const revokedConversations = this.state.sessions
      .filter((item) => item.user_id === userId)
      .map((item) => item.conversation_id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
    this.state.sessions = this.state.sessions.filter((item) => item.user_id !== userId);
    const chatId = Number(user.platformUserId);
    this.stopTyping(chatId);
    this.agentWork.delete(chatId);
    this.agentStatusQueues.delete(chatId);
    this.lastAgentStatusAt.delete(chatId);
    this.artifactQueues.delete(chatId);
    this.telegramNames.delete(user.platformUserId);
    this.awaitingCorrection.delete(user.platformUserId);
    this.state.pendingVerifications = (this.state.pendingVerifications ?? []).filter((entry) => entry.platformUserId !== user.platformUserId);
    this.state.pairings = this.state.pairings.filter((entry) => entry.platformUserId !== user.platformUserId);
    this.verificationCodes.delete(user.platformUserId);
    for (const [id, entry] of this.pendingVoice) if (entry.platformUserId === user.platformUserId) this.pendingVoice.delete(id);
    for (const [id, entry] of this.agentQuestions) if (entry.platformUserId === user.platformUserId) this.agentQuestions.delete(id);
    for (const [id, entry] of this.pendingPermissions) if (entry.platformUserId === user.platformUserId) this.pendingPermissions.delete(id);
    for (const [id, entry] of this.voiceBundles) if (entry.platformUserId === user.platformUserId) this.voiceBundles.delete(id);
    await this.save();
    // Personal data deletion is isolated from bot liveness. A failure is logged,
    // not propagated into the shared Telegram update loop.
    void this.deps.personalStt?.forget(user.platformUserId).catch(() =>
      console.warn('[Telegram] Could not clear revoked user STT data.'));
    // An in-flight turn must stop with the authorization. Cancellation is never
    // awaited, so a slow Agent cannot delay revocation or block other users.
    for (const conversationId of revokedConversations) {
      void this.deps.conversations.cancel?.(conversationId).catch((): void => undefined);
    }
    this.audit('authorization_revoked', 'denied', 'user_revoked', chatId);
  }

  public async syncSettings(): Promise<void> {
    await this.ready;
    const settings = await this.deps.readSettings();
    await Promise.all(
      this.state.sessions.map(async (session) => {
        if (!session.conversation_id) return;
        const conversation = await this.deps.conversations.get(session.conversation_id);
        if (!conversation) return;
        await this.deps.conversations.update(
          conversation.id,
          {
            ...(settings.model ? { model: settings.model } : {}),
            extra: {
              ...conversation.extra,
              backend: settings.agent?.backend,
              custom_agent_id: settings.agent?.id ?? settings.agent?.custom_agent_id,
              agent_name: settings.agent?.name,
            },
          },
          false
        );
      })
    );
  }

  public async resume(): Promise<void> {
    this.requireExecutionAccess();
    await this.ready;
        if (this.state.enabled && this.isExternalAuthorityGranted()) {
      this.cleanupRecoveredStaging();
      this.startPolling();
      // Repair old "Telegram · username" titles without waiting for a new message.
      // Bounded and non-blocking: polling and slash commands remain responsive.
      void Promise.allSettled(
        this.state.sessions.slice(-24).map((session) => this.restoreLegacyTelegramTitle(session.conversation_id))
      );
    }
  }

  /** Stops network polling without changing the user's enabled configuration. */
  public async suspendPolling(): Promise<void> {
    this.stopAllTyping();
    await this.ready;
    const polling = this.pollPromise;
    this.pollAbort?.abort();
    await polling?.catch((_error: unknown): void => undefined);
  }

    /** Mirror the Overview tool steps for the active, paired Telegram turn only. */
  public async forwardAgentStep(payload: unknown): Promise<void> {
    await this.ready;
    try {
      this.requireExecutionAccess();
      this.requireExternalAuthority();
    } catch { return; }
    if (!payload || typeof payload !== 'object') return;
    const event = payload as { conversation_id?: unknown; type?: unknown; data?: unknown; hidden?: unknown };
    if (event.type !== 'tool_group' || event.hidden === true || typeof event.conversation_id !== 'string'
      || !Array.isArray(event.data)) return;
    const conversationId = event.conversation_id;
    const session = this.state.sessions.find((entry) => entry.conversation_id === conversationId);
    const group = this.agentReceiptGroups.get(conversationId)?.[0];
    if (!session?.chatId || !group || !this.agentStages.has(conversationId)) return;
    const progress = this.agentToolCalls.get(conversationId);
    if (!progress) return;
    for (const raw of event.data.slice(0, 32)) {
      if (!raw || typeof raw !== 'object') continue;
      const step = raw as { call_id?: unknown; name?: unknown; status?: unknown };
            // ACP/Codex can supply natural-language tool titles containing spaces.
      // Never forward those titles verbatim: the renderer classifies actions and
      // only allows screened file basenames, not args, commands, URLs or output.
      if (typeof step.call_id !== 'string' || !step.call_id || step.call_id.length > 200
        || typeof step.name !== 'string' || !step.name.trim() || step.name.length > 120
                || [...step.name].some((char) => char.charCodeAt(0) < 32) || step.name.includes('[REDACTED]')
        || step.name === 'ToolMap' || !['Executing', 'Success', 'Error', 'Canceled'].includes(String(step.status))) continue;
      if (progress.seen.has(step.call_id)) continue;
      if (progress.seen.size >= MAX_TELEGRAM_AGENT_TOOL_STEPS) {
        if (!progress.overflowNotified) {
          progress.overflowNotified = true;
          this.postAgentStage(Number(session.chatId),
            `📋 Agent đã gọi hơn ${MAX_TELEGRAM_AGENT_TOOL_STEPS} công cụ. Các bước còn lại xem trong Overview.`, group);
        }
        break;
      }
            progress.seen.add(step.call_id);
      if (this.agentStages.get(conversationId) !== 'running') {
        this.agentStages.set(conversationId, 'running');
        this.postAgentStage(Number(session.chatId),
          '🤖 Agent đang thực thi yêu cầu. Đang chờ kết quả từ model hoặc công cụ.', group);
      }
            const message = renderTelegramAgentToolActivity(raw);
      if (message) this.postAgentStage(Number(session.chatId), message, group);
    }
  }

  public async forwardCompleted(payload: unknown): Promise<void> {
    await this.ready;
    try {
      this.requireExecutionAccess();
      this.requireExternalAuthority();
    } catch {
      return;
    }
    if (!payload || typeof payload !== 'object') return;
    const event = payload as {
      session_id?: unknown;
      conversation_id?: unknown;
      state?: unknown;
      last_message?: { id?: string; type?: string; content?: unknown };
    };
    // The native completion event uses session_id, unlike the send API's conversation_id.
    const conversationId = typeof event.session_id === 'string'
      ? event.session_id : event.conversation_id;
    if (typeof conversationId !== 'string') return;
        const session = this.state.sessions.find((entry) => entry.conversation_id === conversationId);
    const group = this.agentReceiptGroups.get(conversationId)?.[0];
    if (session?.chatId && event.state !== 'initializing' && event.state !== 'ai_generating') {
      this.stopTyping(Number(session.chatId));
    }
        if (!session?.chatId) return;
    if (event.state === 'ai_generating') {
      const previous = this.agentStages.get(conversationId);
      if (previous && previous !== 'running') {
        this.agentStages.set(conversationId, 'running');
                this.postAgentStage(Number(session.chatId), '🤖 Agent đang thực thi yêu cầu. Đang chờ kết quả từ model hoặc công cụ.', group);
      }
      return;
    }
    if (event.state === 'initializing') return;
            if (event.state === 'error' || event.state === 'stopped') {
      this.finishVoiceTurn(Number(session.chatId), false);
            this.completeAgentTrace(conversationId, 'failed', event.state);
      const active = this.agentStages.delete(conversationId);
                  if (active) this.postAgentStage(Number(session.chatId),
        event.state === 'error' ? '❌ Agent gặp lỗi khi thực thi. Hãy kiểm tra Desktop.' : '⏹️ Phiên Agent đã dừng.');
      // Keep the failure/stopped notification, remove only temporary stages.
      if (group) {
        this.shiftAgentReceipts(conversationId, group);
        void this.agentStatusQueues.get(Number(session.chatId))?.then(() => this.removeProgressReceipts(group));
      }
      if (event.state === 'error' && !active)
        await this.sendTelegram(Number(session.chatId), '⚠️ Agent gặp lỗi khi xử lý yêu cầu. Vui lòng kiểm tra cuộc trò chuyện trong Tomny.');
      return;
    }
    // A native completion may carry an empty last_message even when the visible
    // assistant answer has already been saved. The finish response has the same
    // assistant message id and can also trigger this forwarding path.
    const final = event.last_message;
    let text = final && (!final.type || final.type === 'text') ? messageText(final.content) : '';
    let identity = final?.id || '';
    if (!text.trim() && identity) {
      const history = await this.deps.conversations.history(conversationId, 1, 20, 'desc');
      // Never forward an old assistant turn or a user/tool message as the current answer.
      const matching = identity
        ? history.items.find((item) => item.id === identity && item.type === 'text' && item.position === 'left')
        : history.items.find((item) => item.type === 'text' && item.position === 'left');
      if (matching) {
        text = messageText(matching.content);
        identity = matching.id;
      }
    }
        const question = parseTelegramAgentQuestion(text);
    if (question) {
      const user = this.state.users.find((entry) => entry.id === session.user_id);
            if (user) {
        if (identity && this.lastForwardedMessage.get(conversationId) === identity) return;
                await this.sendAgentQuestion(Number(session.chatId), user.platformUserId, conversationId, question);
        this.completeAgentTrace(conversationId, 'waiting', 'user_question');
        if (identity) this.lastForwardedMessage.set(conversationId, identity);
        if (group) {
          this.shiftAgentReceipts(conversationId, group);
          await this.removeProgressReceipts(group);
        }
        return;
      }
    }
    const output = splitOutputArtifactManifest(text);
                if (!output.message.trim() && !output.references.length) {
      this.finishVoiceTurn(Number(session.chatId), false);
            this.completeAgentTrace(conversationId, 'failed', 'no_reply');
      console.warn('[Telegram] Agent turn ended without a forwardable assistant text message.');
            if (this.agentStages.delete(conversationId)) {
        this.postAgentStage(Number(session.chatId),
          '⚠️ Agent kết thúc lượt xử lý nhưng chưa có câu trả lời hoặc tệp để gửi. Hãy kiểm tra lịch sử trong Desktop.');
      }
      if (group) {
        this.shiftAgentReceipts(conversationId, group);
        void this.agentStatusQueues.get(Number(session.chatId))?.then(() => this.removeProgressReceipts(group));
      }
      return;
    }
    if (identity && (this.lastForwardedMessage.get(conversationId) === identity
      || this.forwardingMessageIds.get(conversationId) === identity)) return;
        if (identity) this.forwardingMessageIds.set(conversationId, identity);
        let delivered = false;
    try {
      if (this.agentStages.delete(conversationId)) {
                this.postAgentStage(Number(session.chatId), '✅ Agent đã hoàn thành xử lý. Đang chuyển kết quả về Telegram.', group);
      }
            // Final delivery may wait for previously queued stage notices, but Agent
      // startup and tool execution must never wait for Telegram status network calls.
      await this.agentStatusQueues.get(Number(session.chatId));
      // One response renders identically in Desktop via [[TOMNY_FILES]] and
      // in Telegram via actual uploaded media, never a local filesystem path.
      for (const part of splitTelegramText(output.message, 3000)) {
        await this.sendFormattedAgentReply(Number(session.chatId), part);
      }
                  if (output.references.length > 3) {
                await (group
          ? this.sendProgressReceipt(group, `📤 Đang gửi ${output.references.length} tệp đính kèm theo thứ tự…`)
          : this.sendTelegram(Number(session.chatId), `📤 Đang gửi ${output.references.length} tệp đính kèm theo thứ tự…`))
          .catch((): void => undefined);
      }
            const missing = await this.queuedUploadBatch(Number(session.chatId), session.workspace, output.references, group);
      if (output.references.length > 3) {
                await (group && missing === 0
          ? this.sendProgressReceipt(group, `📤 Đã xử lý ${output.references.length} tệp: tất cả gửi thành công.`)
          : this.sendTelegram(Number(session.chatId),
            `📤 Đã xử lý ${output.references.length} tệp: ${output.references.length - missing} gửi thành công, ${missing} thất bại.`))
          .catch((): void => undefined);
      }
      if (missing) await this.sendTelegram(Number(session.chatId),
        `⚠️ ${missing} tệp đính kèm không thể gửi. Kiểm tra file trong Tomny Desktop.`).catch((): void => undefined);
      if (identity) {
        this.lastForwardedMessage.set(conversationId, identity);
        if (this.lastForwardedMessage.size > 128) this.lastForwardedMessage.delete(this.lastForwardedMessage.keys().next().value!);
      }
            await this.restoreLegacyTelegramTitle(conversationId).catch((): void => undefined);
            // Only a successfully delivered final Agent answer permits cleanup.
            delivered = Boolean(output.message.trim() || output.references.length > missing);
      this.completeAgentTrace(conversationId, delivered ? 'done' : 'failed', delivered ? 'reply_delivered' : 'no_deliverable_output');
            if (group && delivered) {
        this.shiftAgentReceipts(conversationId, group);
        await this.removeProgressReceipts(group);
      }
                        } catch (error) {
      this.completeAgentTrace(conversationId, 'failed', 'telegram_delivery_failed');
      throw error;
    } finally {
      this.finishVoiceTurn(Number(session.chatId), delivered);
      if (identity && this.forwardingMessageIds.get(conversationId) === identity) {
        this.forwardingMessageIds.delete(conversationId);
      }
    }
  }

  /**
   * Forward ONLY native conversation permissions belonging to a paired Telegram session.
   * Generic desktop/core approvals must not be exposed to an unrelated Telegram user.
   */
  public async forwardPermission(payload: unknown): Promise<void> {
    await this.ready;
    try {
      this.requireExecutionAccess();
      this.requireExternalAuthority();
    } catch { return; }
    if (!payload || typeof payload !== 'object') return;
    const event = payload as { conversation_id?: unknown; type?: unknown; data?: unknown };
    const data = event.data && typeof event.data === 'object' ? event.data as Record<string, unknown> : {};
    const conversationId = event.conversation_id;
    const permissionId = data.native_core_permission_id;
    if (event.type !== 'permission' || typeof conversationId !== 'string'
      || typeof permissionId !== 'string' || !permissionId || permissionId.length > 160) return;
    const session = this.state.sessions.find((item) => item.conversation_id === conversationId);
    const user = this.state.users.find((entry) => entry.id === session?.user_id);
    if (!session?.chatId || !user || !/^\d{1,20}$/u.test(user.platformUserId)) return;
    const key = `${conversationId}:${permissionId}`;
    if (this.forwardedPermissionIds.has(key)) return;
    this.forwardedPermissionIds.add(key);
    if (this.forwardedPermissionIds.size > 128) {
      this.forwardedPermissionIds.delete(this.forwardedPermissionIds.values().next().value!);
    }
    const now = Date.now();
    for (const [id, value] of this.pendingPermissions) if (value.expiresAt <= now) this.pendingPermissions.delete(id);
    if (this.pendingPermissions.size >= 40) this.pendingPermissions.delete(this.pendingPermissions.keys().next().value!);
    const id = randomUUID().replaceAll('-', '').slice(0, 16);
    const chatId = Number(session.chatId);
    this.pendingPermissions.set(id, {
      permissionId, chatId, platformUserId: user.platformUserId, expiresAt: now + 10 * 60_000,
    });
    // Deliberately omit untrusted arguments from the Telegram notification:
    // a tool input might contain secrets, private file contents or auth headers.
    const title = typeof data.title === 'string'
      ? data.title.replace(/[^\p{L}\p{N}._ -]/gu, '').slice(0, 64) : 'công cụ';
    try {
            const sent = await this.call<{ message_id?: number }>(await this.token(), 'sendMessage', {
        chat_id: chatId,
        text: `🔐 Agent yêu cầu cấp quyền chạy: ${title || 'công cụ'}\nQuyền này chỉ áp dụng một lần cho cuộc chat này. Mở desktop để xem đầy đủ tham số trước khi duyệt nếu cần.\nHết hạn sau 10 phút.`,
        reply_markup: { inline_keyboard: [[
          { text: '✅ Cho phép một lần', callback_data: `tp:y:${id}` },
          { text: '❌ Từ chối', callback_data: `tp:n:${id}` },
        ]] },
            });
      const receipts = this.agentReceiptGroups.get(conversationId)?.[0];
      if (receipts && Number.isSafeInteger(sent.message_id) && sent.message_id! > 0) {
        if (receipts.ids.size < 32) receipts.ids.add(sent.message_id!);
      }
    } catch (error) {
      this.pendingPermissions.delete(id);
      this.forwardedPermissionIds.delete(key);
      throw error;
    }
  }

    /**
   * Native Agent question UI: inline choices or Telegram ForceReply.
   * Never trust an option click to grant native permissions.
   */
  private async sendAgentQuestion(
    chatId: number, platformUserId: string, conversationId: string, question: TelegramAgentQuestion
  ): Promise<void> {
    const id = randomUUID().slice(0, 12);
    const replyMarkup = question.options.length
      ? { inline_keyboard: question.options.map((label, index) => [
        { text: label, callback_data: `aq:${id}:${index}` },
      ]) }
      : { force_reply: true, input_field_placeholder: question.placeholder || 'Nhập câu trả lời của bạn' };
    const sent = await this.call<{ message_id?: number }>(await this.token(), 'sendMessage', {
      chat_id: chatId, text: `❓ Agent cần bạn làm rõ:\n${question.prompt}\n\nHãy trả lời để Agent tiếp tục.`,
      reply_markup: replyMarkup,
    });
    if (!Number.isSafeInteger(sent.message_id)) return;
    for (const [key, value] of this.agentQuestions) {
      if (value.expiresAt <= Date.now()) this.agentQuestions.delete(key);
    }
    if (this.agentQuestions.size >= 24) this.agentQuestions.delete(this.agentQuestions.keys().next().value!);
    this.agentQuestions.set(id, { chatId, platformUserId, conversationId, question,
      messageId: sent.message_id!, expiresAt: Date.now() + 10 * 60_000 });
  }

  private async answerAgentQuestion(
    id: string, chatId: number, platformUserId: string, text: string
  ): Promise<boolean> {
    const pending = this.agentQuestions.get(id);
    if (!pending || pending.chatId !== chatId || pending.platformUserId !== platformUserId
      || pending.expiresAt < Date.now() || !text.trim() || text.length > 2000) return false;
    const user = this.state.users.find((entry) => entry.platformUserId === platformUserId);
    const session = this.state.sessions.find((entry) => entry.chatId === String(chatId)
      && entry.user_id === user?.id && entry.conversation_id === pending.conversationId);
    if (!user || !session) return false;
    const accepted = this.queueAgentWork(chatId, async () => {
      await this.deliverToAgent(chatId, user, platformUserId,
        `Trả lời câu hỏi của Agent: ${pending.question.prompt}\nPhản hồi của người dùng: ${text.trim()}`);
    });
    if (!accepted) return false;
    this.agentQuestions.delete(id);
    await this.call(await this.token(), 'deleteMessage', {
      chat_id: chatId, message_id: pending.messageId,
    }).catch((): void => undefined);
    return true;
  }

  /** Rename legacy Telegram chats using the actual first user message, never the Telegram display name. */
  private async restoreLegacyTelegramTitle(conversationId: string): Promise<void> {
    if (this.restoredTelegramTitles.has(conversationId)) return;
    if (typeof this.deps.conversations.get !== 'function') return;
    const conversation = await this.deps.conversations.get(conversationId);
    if (!conversation) return;
    const currentName = conversation.name?.trim() ?? '';
    if (!currentName.startsWith('Telegram · ')) {
      this.restoredTelegramTitles.add(conversationId);
      return;
    }
    const history = await this.deps.conversations.history(conversationId, 1, 30, 'asc');
    const first = history.items.find((item) => item.type === 'text' && item.position === 'right');
    const title = first && first.type === 'text' ? firstTelegramChatTitle(messageText(first.content)) : '';
    if (!title) return;
    await this.deps.conversations.update(conversationId, { name: title });
    this.restoredTelegramTitles.add(conversationId);
  }

  /** Detach potentially long Agent/STT operations from the Telegram poll loop, preserving order within a chat. */
  private queueAgentWork(chatId: number, run: () => Promise<void>): boolean {
    const existing = this.agentWork.get(chatId);
    if (existing && existing.count >= 5) return false;
    const queue = existing ?? { tail: Promise.resolve(), count: 0 };
    queue.count += 1;
    this.agentWork.set(chatId, queue);
            const monitored = async (): Promise<void> => {
      // A long provider/tool call must not silently look like a dead Telegram bot.
      // Report once; do not release the serial queue while work may still be executing.
      const slow = setTimeout(() => console.warn('[Telegram] Agent/STT work exceeded 120s; subsequent chat requests remain queued.'), 120_000);
      slow.unref?.();
      try { await run(); } finally { clearTimeout(slow); }
    };
    queue.tail = queue.tail.then(monitored).catch(async (error: unknown) => {
      // Never leak stack traces or provider credentials into a Telegram chat.
      console.warn('[Telegram] Agent work failed:', error instanceof Error ? error.name : 'UnknownError');
      this.stopTyping(chatId);
      await this.sendTelegram(chatId, '⚠️ Không chuyển được yêu cầu tới Agent. Hãy thử lại hoặc kiểm tra Tomny.').catch((): void => undefined);
    }).finally(() => {
      queue.count -= 1;
      if (!queue.count && this.agentWork.get(chatId) === queue) this.agentWork.delete(chatId);
    });
    return true;
  }

  private async load(): Promise<void> {
    try {
      const parsed = JSON.parse(await readFile(this.deps.statePath, 'utf8')) as State;
            if (parsed.version === 1) this.state = { ...parsed, pendingVerifications: parsed.pendingVerifications ?? [] };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

    private async save(): Promise<void> {
    const perform = async (): Promise<void> => {
      await mkdir(path.dirname(this.deps.statePath), { recursive: true });
      const temp = `${this.deps.statePath}.${randomUUID()}.tmp`;
      try {
        await writeFile(temp, JSON.stringify(this.state, null, 2), { encoding: 'utf8', mode: 0o600 });
        await rename(temp, this.deps.statePath);
      } finally {
        await unlink(temp).catch((): void => undefined);
      }
    };
    const pending = this.stateSaveTail.then(perform, perform);
    this.stateSaveTail = pending.catch((): void => undefined);
    await pending;
  }

  private async token(): Promise<string> {
    if (!this.state.secretHandle) throw new Error('Telegram bot token is not configured.');
    const value = await this.deps.vault.resolve({
      handle: this.state.secretHandle,
      surface: 'telegram',
      purpose: 'telegram-bot',
      target: 'telegram',
      fields: ['token'],
    });
    return value.token;
  }

    private async filePolicy() {
    return resolveTelegramTransferPolicy(await this.deps.readFileTransferSettings?.());
  }

  private requireExecutionAccess(): void {
    this.deps.requireAuthenticatedAccount?.();
  }

  private isExternalAuthorityGranted(): boolean {
    return this.deps.isExternalAuthorityGranted?.() === true;
  }

  private requireExternalAuthority(): void {
    if (!this.isExternalAuthorityGranted()) throw new Error('TELEGRAM_EXTERNAL_AUTHORITY_REQUIRED');
  }

  private async call<T>(
    token: string,
    method: string,
    body?: Record<string, unknown>,
        signal?: AbortSignal,
    beforeRequest?: () => void
  ): Promise<T> {
    this.requireExternalAuthority();
    if (!token) throw new Error('Telegram bot token is required.');
            const policy = await this.filePolicy();
    const timeoutMs = method === 'getUpdates' ? 40_000 : 15_000;
    const deadline = AbortSignal.timeout(timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const traceId = method === 'getUpdates' ? undefined : this.traffic?.begin(`api-${Date.now()}`, 'Telegram API', method,
      { method, timeoutMs, hasText: typeof body?.text === 'string', bytes: typeof body?.text === 'string' ? body.text.length : 0 });
        try {
    beforeRequest?.();
    combinedSignal.throwIfAborted();
    const response = await this.fetchImpl(`${policy.apiBase}/bot${token}/${method}`, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'content-type': 'application/json' } : undefined,
            body: body ? JSON.stringify(body) : undefined,
      ...(beforeRequest ? { redirect: 'error' as const } : {}),

            signal: combinedSignal,
    });
    const result = (await response.json()) as TelegramResult<T>;
    if (!response.ok || !result.ok || result.result === undefined) {
      throw new Error(result.description || `Telegram API failed (${response.status}).`);
    }
        if (traceId) this.traffic?.finish(traceId, 'done', { success: true, responseCount: Array.isArray(result.result) ? result.result.length : 1 });
    else if (method === 'getUpdates' && Array.isArray(result.result) && result.result.length)
      this.traffic?.stage(`poll-${Date.now()}`, 'telegram.getUpdates', 'done', { method }, { updates: result.result.length });
    return result.result;
    } catch (error) {
      if (traceId) this.traffic?.finish(traceId, 'failed', { success: false, errorType: error instanceof Error ? error.name : 'UnknownError' });
      throw error;
    }
  }

  private async sendTelegram(chatId: number, text: string): Promise<void> {
    this.requireExternalAuthority();
    await this.call(await this.token(), 'sendMessage', { chat_id: chatId, text });
  }

  /** Telegram Bot API multipart upload; chat-id locked to the owning native Telegram session. */
    private async sendTelegramArtifact(chatId: number, artifact: TelegramArtifact): Promise<void> {
    this.requireExecutionAccess();
    this.requireExternalAuthority();
        const token = await this.token();
    const policy = await this.filePolicy();
    const method = artifact.kind === 'photo' ? 'sendPhoto'
      : artifact.kind === 'video' ? 'sendVideo'
      : artifact.kind === 'animation' ? 'sendAnimation' : 'sendDocument';
    const field = artifact.kind === 'photo' ? 'photo'
      : artifact.kind === 'video' ? 'video'
      : artifact.kind === 'animation' ? 'animation' : 'document';
    if (policy.mode === 'local') {
      // Only an explicitly manifested, path-confined Agent output reaches the local server.
      await this.call(token, method, { chat_id: chatId, [field]: pathToFileURL(artifact.filePath).href });
      return;
    }
    const mime = artifact.kind === 'photo'
      ? artifact.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg'
      : artifact.kind === 'video' ? 'video/mp4'
      : artifact.kind === 'animation' ? 'image/gif' : 'application/octet-stream';
    const data = new FormData();
    data.append('chat_id', String(chatId));
    data.append(field, await openAsBlob(artifact.filePath, { type: mime }), artifact.name);
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await this.fetchImpl(`${policy.apiBase}/bot${token}/${method}`, { method: 'POST', body: data });
      if (response.ok && (await response.json() as TelegramResult<unknown>).ok === true) return;
      if (response.status !== 429 || attempt > 0) throw new Error('TELEGRAM_ARTIFACT_DELIVERY_FAILED');
      // Retry only confirmed rate limits. Ambiguous delivery errors can duplicate an upload.
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }

  /** Display the same basic Markdown semantics as desktop chat using Telegram-safe HTML. */
  private async sendFormattedAgentReply(chatId: number, markdown: string): Promise<void> {
    // Agent output is untrusted: a secret echoed back must not leave the machine,
    // so every outbound reply crosses the Secret Firewall before formatting.
    const safe = redactSecretText(markdown);
    if (safe.redacted) this.audit('outbound_secret_redacted', 'denied', 'secret_firewall', chatId);
    const html = renderTelegramReplyHtml(safe.text);
    try {
      await this.call(await this.token(), 'sendMessage', { chat_id: chatId, text: html, parse_mode: 'HTML' });
    } catch (error) {
      // Only formatting rejection warrants a plain-text retry. Network errors
      // are propagated to avoid accidentally posting the same reply twice.
      if (!/parse entities|unsupported start tag|can't find end of/i.test(String(error))) throw error;
      await this.sendTelegram(chatId, safe.text);
    }
  }

  private stopTyping(chatId: number): void {
    const active = this.typing.get(chatId);
    if (!active) return;
    clearInterval(active.timer);
    clearTimeout(active.deadline);
    this.typing.delete(chatId);
  }

  private stopAllTyping(): void {
    for (const chatId of this.typing.keys()) this.stopTyping(chatId);
  }

  /** Native Telegram animated ellipsis; short-lived chat action, not fake response text. */
  private startTyping(chatId: number): void {
    if (this.typing.has(chatId)) return;
    const ping = (): void => {
      void this.token().then((token) => this.call(token, 'sendChatAction', {
        chat_id: chatId, action: 'typing',
      })).catch((): void => undefined);
    };
    const timer = setInterval(ping, 4_000);
    const deadline = setTimeout(() => this.stopTyping(chatId), 5 * 60_000);
    timer.unref?.();
    deadline.unref?.();
    this.typing.set(chatId, { timer, deadline });
    ping();
  }

    /**
   * Each voice stage gets its OWN Telegram message. Only heartbeats and stage
   * completion edit that stage's message; never repurpose it for another stage.
   */
      private beginVoiceProgress(chatId: number, requestId: string): VoiceProgress {
        const receipts = this.newProgressReceipts(chatId);
    receipts.requestId = requestId;
    let messageId: number | undefined;
    let current: VoiceProgressStage | undefined;
    let enteredAt = Date.now();
    let heartbeat: NodeJS.Timeout | undefined;
    let pending: Promise<void> = Promise.resolve();

    const publish = (stage: VoiceProgressStage, detail?: string, newStage = false): Promise<void> => {
      pending = pending.then(async () => {
        try {
          const token = await this.token();
          if (!newStage && messageId !== undefined) {
            try {
              await this.call(token, 'editMessageText', {
                chat_id: chatId, message_id: messageId, text: renderVoiceProgress(stage, detail),
              });
              return;
            } catch {
              console.warn('[Telegram] Could not update voice step; keeping its last state.');
            }
          }
          // A new stage ALWAYS uses a new Telegram message.
          const sent = await this.call<{ message_id?: number }>(
            token, 'sendMessage', { chat_id: chatId, text: renderVoiceProgress(stage, detail) }
          );
                    messageId = Number.isSafeInteger(sent.message_id) && sent.message_id! > 0 ? sent.message_id : undefined;
          if (messageId && receipts.ids.size < 32) receipts.ids.add(messageId);
        } catch {
          // Status failures must never prevent STT or user approval.
          console.warn('[Telegram] Could not post voice step status.');
          if (newStage) messageId = undefined;
        }
      });
      return pending;
    };

    const progress = async (stage: VoiceProgressStage, detail?: string): Promise<void> => {
      if (current === stage && detail === undefined) return;
      const previous = current;
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = undefined;
      if (previous && previous !== stage && messageId !== undefined && previous !== 'confirming') {
        // Preserve history: only mark the previous message done.
        pending = pending.then(async () => {
          try {
            await this.call(await this.token(), 'editMessageText', {
              chat_id: chatId, message_id: messageId,
              text: renderVoiceProgress(previous, undefined, stage === 'error' ? 'working' : 'completed'),
            });
          } catch { /* A missing Telegram message must not stall the next stage. */ }
        });
      }
      const isNew = stage !== previous;
      current = stage;
      if (isNew) enteredAt = Date.now();
            const update = publish(stage, detail, isNew);
      if (isNew) this.traffic?.stage(requestId, `voice.${stage}`, stage === 'error' ? 'failed' : stage === 'confirming' ? 'waiting' : 'done',
        { stage }, { result: stage });
      if (stage !== 'confirming' && stage !== 'error') {
        heartbeat = setInterval(() => {
          if (current !== stage) return;
          const elapsed = Math.max(1, Math.floor((Date.now() - enteredAt) / 1000));
          void publish(stage, `⏱ Đã chờ ${elapsed} giây; hệ thống vẫn đang xử lý.`);
        }, 15_000);
        heartbeat.unref?.();
      }
      await update;
    };
            // Send immediately without holding the long-poll loop for a remote API call.
    void progress('queued').catch((): void => undefined);
    this.traffic?.stage(requestId, 'voice.received', 'done', { hasVoice: true }, { result: 'queued' });
    return Object.assign(progress, { receipts });
  }

  private startPolling(): void {
    this.requireExternalAuthority();
    if (this.pollPromise) return;
    this.pollAbort = new AbortController();
    const signal = this.pollAbort.signal;
    this.pollPromise = this.poll(signal).finally(() => {
      this.pollPromise = undefined;
      this.pollAbort = undefined;
    });
  }

  private async poll(signal: AbortSignal): Promise<void> {
    let failures = 0;
        while (!signal.aborted && this.state.enabled) {
      if (!this.isExternalAuthorityGranted()) return;
      let pollStage: 'getUpdates' | 'handleUpdate' | 'save' = 'getUpdates';
      try {
        this.requireExternalAuthority();
        const updates = await this.call<TelegramUpdate[]>(
          await this.token(),
          'getUpdates',
          { offset: this.state.offset, timeout: 25, allowed_updates: ['message', 'callback_query'] },
          signal
        );
        failures = 0;
                for (const update of updates) {
          pollStage = 'handleUpdate';
          this.state.offset = Math.max(this.state.offset, update.update_id + 1);
          await this.handleUpdate(update);
        }
                        if (updates.length) {
          pollStage = 'save';
          await this.save();
        }
      } catch (error) {
        if (signal.aborted) return;
        failures += 1;
        // Log stage and error CLASS only: never log Telegram URLs, payloads or credentials.
        if (failures === 1 || failures % 5 === 0) {
          console.warn('[Telegram] Poll iteration failed:', pollStage, error instanceof Error ? error.name : 'UnknownError', 'retry:', failures);
        }
        await new Promise((resolve) => setTimeout(resolve, Math.min(30_000, 1_000 * 2 ** Math.min(failures, 5))));
      }
    }
  }

  /**
   * A voice message: fetch the audio, turn it into text, and ask once before sending it. Speech
   * recognition can mishear, and the text may start real work on this computer, so a button press is always
   * needed to run it.
   */
  private async handleVoice(
    chatId: number, platformUserId: string, voice: TelegramVoiceInfo,
            progress: VoiceProgress,
    requestId: string
  ): Promise<void> {
    await progress('downloading');
    const transcribe = this.deps.transcribeVoice ?? (await this.deps.resolveVoiceTranscriber?.());
    if (!transcribe) {
      await progress('error');
      await this.sendTelegram(
        chatId,
        '🎙️ Nhận diện giọng nói chưa được bật trong Tomny. Hãy gửi tin nhắn văn bản, hoặc bật dịch vụ nhận diện giọng nói trong cài đặt.'
      );
      return;
    }
        const verdict = checkVoice(voice);
    this.traffic?.stage(requestId, 'voice.validation', verdict.ok ? 'done' : 'failed',
      { hasVoice: true, bytes: voice.file_size ?? 0 }, { result: verdict.ok ? 'accepted' : 'rejected' });
    if (verdict.ok === false) {
      await progress('error');
      await this.sendTelegram(chatId, `🎙️ ${verdict.reason}`);
      return;
    }
    let transcript = '';
    try {
      if (this.state.users.length === 1) await this.deps.learnAppChatVocabulary?.(platformUserId).catch((): void => undefined);
                  const downloadId = this.traffic?.begin(requestId, 'Telegram → Desktop', 'voice.download', { bytes: voice.file_size ?? 0 });
      let downloaded: Awaited<ReturnType<typeof this.downloadFile>>;
      try {
        downloaded = await this.downloadFile(voice.file_id, MAX_VOICE_BYTES);
        if (downloadId) this.traffic?.finish(downloadId, 'done', { bytes: downloaded.bytes.length, result: 'downloaded' });
      } catch (error) {
        if (downloadId) this.traffic?.finish(downloadId, 'failed', { errorType: error instanceof Error ? error.name : 'UnknownError' });
        throw error;
      }
      const { bytes, filePath } = downloaded;
      const mimeType = voice.mime_type ?? 'audio/ogg';
      await progress('transcribing');
      const prompt = this.deps.personalStt && (await this.deps.useVocabularyHints?.()) === true
        ? await this.deps.personalStt.promptFor(platformUserId, (await this.deps.readVoicePrompt?.()) ?? '')
        : undefined;
            const sttId = this.traffic?.begin(requestId, 'Desktop → STT', 'voice.transcribe', { bytes: bytes.length, mime: mimeType });
      try {
        transcript = cleanTranscript(await transcribe({ bytes, mimeType, filename: filenameFor(filePath, mimeType) }, undefined, { prompt }));
        if (sttId) this.traffic?.finish(sttId, 'done', { result: 'transcribed', bytes: transcript.length });
      } catch (error) {
        if (sttId) this.traffic?.finish(sttId, 'failed', { errorType: error instanceof Error ? error.name : 'UnknownError' });
        throw error;
      }
    } catch (error) {
      await progress('error');
      await this.sendTelegram(
        chatId,
        error instanceof VoiceSetupError
          ? `🎙️ ${error.userMessage}`
          : '🎙️ Không xử lý được tin nhắn thoại. Hãy thử lại hoặc gửi tin nhắn văn bản.'
      );
      return;
    }
        const noiseResult = filterTranscriptNoise(transcript);
    if (noiseResult.changed) {
      // This is transcript-level repetition filtering, not acoustic denoising.
            await this.sendProgressReceipt(progress.receipts, [
        '🧹 Lọc lặp bất thường trong phiên âm',
        `Phát hiện ${noiseResult.removedRuns} đoạn lặp liên tục; đã loại ${noiseResult.removedTokens} lượt từ lặp.`,
        `Phiên âm trước lọc: «${transcript.slice(0, 160)}»`,
        `Sau lọc: «${noiseResult.text.slice(0, 160) || '(không còn lời nói rõ ràng)'}»`,
        'Bạn vẫn cần xác nhận hoặc sửa câu trước khi Agent thực thi.',
      ].join('\n')).catch((): void => undefined);
    }
    transcript = noiseResult.text;
    if (!transcript) {
      await progress('error');
      await this.sendTelegram(chatId, noiseResult.changed
        ? '🎙️ Chỉ phát hiện âm lặp hoặc ký tự kéo dài, chưa đủ nội dung để nhận lệnh. Hãy ghi âm lại ở nơi yên tĩnh hơn.'
                : '🎙️ Không nghe rõ nội dung. Hãy nói lại rõ hơn.');
      await this.call(await this.token(), 'sendMessage', {
        chat_id: chatId,
        text: '❓ Bạn có thể gõ lại yêu cầu hoặc gửi voice mới. STT chưa gửi lệnh cho Agent.',
        reply_markup: { force_reply: true, input_field_placeholder: 'Nhập lại yêu cầu' },
      }).catch((): void => undefined);
      return;
    }
    await progress('correcting');
    const now = Date.now();
    for (const [key, entry] of this.pendingVoice) if (entry.expiresAt <= now) this.pendingVoice.delete(key);
    while (this.pendingVoice.size >= 20) {
      const oldest = this.pendingVoice.keys().next().value;
      if (oldest === undefined) break;
      this.pendingVoice.delete(oldest);
    }
    const id = randomUUID().slice(0, 12);
    const correctionTrace = await this.deps.personalStt?.proposeWithTrace(platformUserId, transcript);
    const suggestion = correctionTrace?.selected;
    const fromConfirmedCorrection = suggestion?.source === 'C';
    this.pendingVoice.set(id, {
            chatId, platformUserId, original: transcript, receipts: progress.receipts,
      // C is an exact explicitly confirmed correction; prefill it but still requires new speaker approval.
      text: fromConfirmedCorrection ? suggestion.text : transcript,
      suggested: fromConfirmedCorrection ? undefined : suggestion?.text,
      source: suggestion?.source,
      fusion: suggestion?.source === 'M' && correctionTrace?.fusion?.length
        ? { suggestions: correctionTrace.fusion, applied: suggestion.text }
        : undefined,
      alternatives: [],
      expiresAt: now + 5 * 60_000,
    });
    // Shadow evaluation is neither an input to decision-making nor a precondition to the UI.
    if (suggestion && suggestion.source !== 'C' && this.deps.shadowRankVoice) {
      void this.deps.shadowRankVoice(transcript, suggestion.text).catch((): void => undefined);
    }
            await progress('correcting', `🎧 Phiên âm gốc: «${transcript.slice(0, 160)}»`);
    for (const receipt of renderVoiceCorrectionStages(correctionTrace)) {
            // Each correction method has its own message, even when no suggestion is found.
      // oxlint-disable-next-line eslint(no-await-in-loop) -- preserve chronological Telegram stage order.
            await this.sendProgressReceipt(progress.receipts, receipt).catch((): void => undefined);
    }
        await progress('confirming');
    await this.sendVoiceConfirmation(id);
    const previous = [...this.pendingVoice].find(([candidateId, item]) =>
      candidateId !== id && !this.bundleByVoice.has(candidateId)
      && item.chatId === chatId && item.platformUserId === platformUserId
      && item.expiresAt > Date.now());
    if (previous) {
      const bundleId = randomUUID().slice(0, 12);
      const ids: [string, string] = [previous[0], id];
      this.voiceBundles.set(bundleId, { ids, chatId, platformUserId, expiresAt: Date.now() + 5 * 60_000 });
      ids.forEach((voiceId) => this.bundleByVoice.set(voiceId, bundleId));
      await this.sendVoiceBundleChoice(bundleId);
    }
  }

  private async sendVoiceBundleChoice(bundleId: string): Promise<void> {
    const bundle = this.voiceBundles.get(bundleId);
    if (!bundle) return;
    const first = this.pendingVoice.get(bundle.ids[0]);
    const second = this.pendingVoice.get(bundle.ids[1]);
    if (!first || !second) return;
    const sent = await this.call<{ message_id?: number }>(await this.token(), 'sendMessage', {
      chat_id: bundle.chatId,
      text: [
        '🎙️ Đã nhận 2 voice — chọn cách gửi:',
        `1. «${first.text.slice(0, 220)}»`,
        `2. «${second.text.slice(0, 220)}»`,
        'Gửi lần lượt: chờ Agent hoàn thành voice 1 trước khi gửi voice 2.',
        'Ghép chung: tạo một yêu cầu từ hai đoạn theo đúng thứ tự.',
      ].join('\n'),
      reply_markup: { inline_keyboard: [
        [{ text: '➡️ Gửi lần lượt', callback_data: `vb:s:${bundleId}` }],
        [{ text: '🔗 Ghép thành một yêu cầu', callback_data: `vb:c:${bundleId}` }],
      ] },
    });
    if (Number.isSafeInteger(sent.message_id)) first.receipts.ids.add(sent.message_id!);
  }

  private async confirmVoiceBundle(bundleId: string, mode: 's' | 'c', platformUserId: string, chatId: number): Promise<boolean> {
    const bundle = this.voiceBundles.get(bundleId);
    if (!bundle || bundle.platformUserId !== platformUserId || bundle.chatId !== chatId
      || bundle.expiresAt <= Date.now()) return false;
    const first = this.pendingVoice.get(bundle.ids[0]);
    const second = this.pendingVoice.get(bundle.ids[1]);
    const authorized = this.state.users.find((entry) => entry.platformUserId === platformUserId);
    if (!first || !second || !authorized) return false;
    const texts = mode === 'c' ? [first.text + '\n' + second.text] : [first.text, second.text];
    if (!texts.every((value) => value.trim())) return false;
    const accepted = this.queueAgentWork(chatId, async () => {
      for (let index = 0; index < texts.length; index += 1) {
        // Only the sequential mode waits for the previous native completion event.
        const finished = mode === 's' && index === 0 ? this.awaitVoiceTurn(chatId) : undefined;
        const sent = await this.deliverToAgent(chatId, authorized, platformUserId, texts[index]);
        if (!sent) this.finishVoiceTurn(chatId);
                if (finished && sent && !(await finished)) {
          await this.sendTelegram(chatId,
            '⚠️ Agent chưa xác nhận kết thúc voice 1. Voice 2 không được tự động gửi để tránh chồng lệnh. Hãy kiểm tra Agent rồi gửi lại voice 2.');
          return;
        }
      }
    });
    if (!accepted) return false;
    // Consume immediately to prevent double callback dispatch.
    this.voiceBundles.delete(bundleId);
    for (const voiceId of bundle.ids) {
      this.bundleByVoice.delete(voiceId);
      this.pendingVoice.delete(voiceId);
    }
    this.awaitingCorrection.delete(platformUserId);
    void Promise.all([this.removeProgressReceipts(first.receipts), this.removeProgressReceipts(second.receipts)]);
        const learned = await Promise.allSettled([
      this.deps.personalStt?.confirmApprovedVoice(platformUserId, first.original, first.text, first.fusion),
      this.deps.personalStt?.confirmApprovedVoice(platformUserId, second.original, second.text, second.fusion),
    ]);
    if (learned.some((outcome) => outcome.status === 'rejected')) {
      await this.sendTelegram(chatId, '⚠️ Chưa lưu được đầy đủ dữ liệu học STT/CM cho hai voice. Dùng /stt trong chat riêng để kiểm tra.').catch((): void => undefined);
    }
    return true;
  }

  /** One speaker-owned approval both accepts the transcript and queues its execution. */
  private async sendVoiceConfirmation(id: string): Promise<void> {
    const pending = this.pendingVoice.get(id);
    if (!pending) return;
    const remembered = pending.source === 'C' && pending.text !== pending.original
      ? `\n\n✅ Đã nhớ câu bạn sửa trước đó: «${pending.text}»`
      : '';
    const proposed = pending.suggested
      ? `\n\n💡 Gợi ý chưa chọn — ${voiceCorrectionSourceLabel(pending.source)}: «${pending.suggested}»`
      : '';
    const edited = pending.text !== pending.original && !remembered && !proposed
      ? `\n\nCâu đang chọn: «${pending.text}»`
      : '';
    const alternatives = pending.alternatives.length
      ? '\n\n🤖 AI chỉ gợi ý, bạn cần chọn và xác nhận:\n' +
        pending.alternatives.map((value, index) => `${index + 1}. ${value}`).join('\n')
      : '';
        const sent = await this.call<{ message_id?: number }>(await this.token(), 'sendMessage', {
      chat_id: pending.chatId,
      text: `🎙️ Đã nghe:\n«${pending.original}»${remembered}${proposed}${edited}${alternatives}\n\n📨 Câu sẽ gửi cho Agent: «${pending.text}»\n\nBấm ✅ để đồng thời xác nhận phiên âm, lưu bản sửa (nếu có) và gửi ngay cho Agent. Không cần xác nhận lần hai.`,
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Đúng & thực hiện', callback_data: voiceCallbackData('ok', id) },
            { text: '❌ Hủy', callback_data: voiceCallbackData('no', id) },
          ],
                      [
            ...(pending.suggested ? [{ text: '💡 Dùng gợi ý', callback_data: voiceCallbackData('use', id) }] : []),
                        { text: '✏️ Sửa phiên âm', callback_data: voiceCallbackData('fix', id) },
            { text: '➕ Bổ sung voice', callback_data: voiceCallbackData('add', id) },
          ],
          ...pending.alternatives.map((_, index) => [{
            text: `🤖 Chọn đề xuất ${index + 1}`,
            callback_data: voiceCallbackData((`p${index + 1}`) as 'p1' | 'p2' | 'p3', id),
          }]),
          ...(this.deps.recoverVoiceText && !pending.aiRequested && canRequestVoiceRecovery(pending.original)
            ? [[{ text: '🤖 Nhờ AI đề xuất (gửi văn bản đến model; tốn token)', callback_data: voiceCallbackData('ai', id) }]]
            : []),
        ],
            },
    });
    if (Number.isSafeInteger(sent.message_id) && sent.message_id! > 0 && pending.receipts.ids.size < 32) {
      pending.receipts.ids.add(sent.message_id!);
    }
  }

  /** Downloads a file the user sent through the Bot API, refusing anything over `maxBytes`. */
  private async downloadFile(fileId: string, maxBytes: number): Promise<{ bytes: Uint8Array; filePath: string }> {
    const token = await this.token();
    const file = await this.call<{ file_path?: string; file_size?: number }>(token, 'getFile', { file_id: fileId });
    if (!file.file_path) throw new Error('TELEGRAM_FILE_PATH_MISSING');
    if (file.file_size !== undefined && file.file_size > maxBytes) throw new Error('TELEGRAM_FILE_TOO_LARGE');
    this.requireExternalAuthority();
            const policy = await this.filePolicy();
    if (policy.mode === 'local' && path.isAbsolute(file.file_path)) {
      const safeFile = await resolveLocalTelegramFile(file.file_path, policy.localFilesRoot);
      const bytes = new Uint8Array(await readFile(safeFile));
      if (!bytes.length || bytes.length > maxBytes) throw new Error('TELEGRAM_FILE_TOO_LARGE');
      return { bytes, filePath: file.file_path };
    }
    const response = await this.fetchImpl(telegramDownloadUrl(policy, token, file.file_path));
    if (!response.ok) throw new Error(`TELEGRAM_FILE_HTTP_${response.status}`);
    const declared = Number(response.headers.get('content-length') ?? 0);
    if (declared > maxBytes) throw new Error('TELEGRAM_FILE_TOO_LARGE');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > maxBytes) throw new Error('TELEGRAM_FILE_SIZE');
    return { bytes, filePath: file.file_path };
  }

      /** Stage a received image, GIF, document or video only for Agent access, never execute it. */
  private async handleAttachment(
    chatId: number,
    authorized: IChannelUser,
    platformUserId: string,
    attachment: TelegramAttachment,
    caption: string
  ): Promise<void> {
    const session = await this.sessionFor(chatId, authorized, platformUserId, caption || `Tệp ${attachment.name}`);
    if (!session) return;
    let stored: string;
    try {
            const policy = await this.filePolicy();
      const token = await this.token();
      const file = await this.call<{ file_path?: string; file_size?: number }>(token, 'getFile', { file_id: attachment.fileId });
      if (!file.file_path) throw new Error('TELEGRAM_FILE_PATH_MISSING');
      if (file.file_size !== undefined && file.file_size > policy.maxIncomingBytes) throw new Error('TELEGRAM_FILE_TOO_LARGE');
      await pruneExpiredTelegramAttachments(session.workspace);
      const directory = path.join(session.workspace, TELEGRAM_UPLOAD_DIRECTORY);
                  await mkdir(directory, { recursive: true });
      const realWorkspace = await realpath(session.workspace);
      const realDirectory = await realpath(directory);
      if (path.normalize(realDirectory).toLowerCase()
        !== path.normalize(path.join(realWorkspace, TELEGRAM_UPLOAD_DIRECTORY)).toLowerCase()) {
        throw new Error('TELEGRAM_STAGING_PATH_REDIRECTED');
      }
      stored = path.join(realDirectory, storedAttachmentName(attachment.name, new Date(), randomUUID().slice(0, 6)));
            this.requireExternalAuthority();
      if (policy.mode === 'local' && path.isAbsolute(file.file_path)) {
        await copyLocalTelegramFile(file.file_path, policy.localFilesRoot, stored, policy.maxIncomingBytes);
      } else {
                const response = await this.fetchImpl(telegramDownloadUrl(policy, token, file.file_path), {
          signal: AbortSignal.timeout(30 * 60_000),
        });
        await streamTelegramResponseToFile(response, stored, policy.maxIncomingBytes);
      }
      // A Telegram attachment is transient input, NOT an automatic saved artifact.
      // The Agent can explicitly save a copy elsewhere if the user requests it.
      const expiration = setTimeout(() => {
        void unlink(stored).catch((): void => undefined);
                  }, STAGED_ATTACHMENT_TTL_MS);
      expiration.unref?.();
        } catch (error) {
      // Do not log Bot API URLs or secrets; only an internal safe failure marker.
      console.warn('[Telegram] Attachment staging failed:', error instanceof Error ? error.message.replace(/bot\d+:[^/\s]+/gu, 'bot[hidden]') : 'unknown');
      await this.sendTelegram(chatId, '📎 Không nhận được tệp. Hãy thử lại hoặc gửi tệp nhỏ hơn.');
      return;
    }
    session.lastActivity = Date.now();
    await this.deps.conversations.send({
      conversation_id: session.conversation_id,
      input: caption || `📎 ${path.basename(stored)}`,
      files: [stored],
    });
  }

  /** A press on the confirm or cancel button under a transcript. Only the person who spoke can press it. */
  private async handleCallback(query: TelegramCallbackQuery): Promise<void> {
    const parsed = parseVoiceCallback(query.data);
    const token = await this.token();
    const answer = (text: string): Promise<unknown> =>
      this.call(token, 'answerCallbackQuery', { callback_query_id: query.id, text }).catch((): undefined => undefined);
            const platformUserId = String(query.from.id);
    const questionAction = /^aq:([a-f0-9-]{12}):([0-4])$/u.exec(query.data ?? '');
    if (questionAction) {
      const pending = this.agentQuestions.get(questionAction[1]);
      const selection = pending?.question.options[Number(questionAction[2])];
      const accepted = selection ? await this.answerAgentQuestion(questionAction[1],
        query.message?.chat.id ?? 0, platformUserId, selection) : false;
      await answer(accepted ? 'Đã gửi câu trả lời cho Agent.' :
        'Câu hỏi đã hết hạn hoặc không thuộc tài khoản này.');
      return;
    }
    const bundleAction = /^vb:([sc]):([a-f0-9-]{12})$/u.exec(query.data ?? '');
    if (bundleAction) {
      const ok = await this.confirmVoiceBundle(bundleAction[2], bundleAction[1] as 's' | 'c',
        platformUserId, query.message?.chat.id ?? 0);
      await answer(ok ? 'Đã xác nhận hai voice và đưa vào hàng đợi Agent.' :
        'Lựa chọn đã hết hạn, không hợp lệ hoặc hàng đợi Agent đầy.');
      return;
    }
    const remote = /^tp:([yn]):([a-f0-9]{16})$/u.exec(query.data ?? '');
    if (remote) {
      const pending = this.pendingPermissions.get(remote[2]);
      const paired = this.state.users.some((user) => user.platformUserId === platformUserId);
      if (!paired || !pending || pending.expiresAt <= Date.now()
        || pending.platformUserId !== platformUserId || pending.chatId !== query.message?.chat.id) {
        await answer('Quyền đã hết hạn hoặc không thuộc tài khoản này.');
        return;
      }
      this.pendingPermissions.delete(remote[2]);
      // An existing desktop approval can race this callback. The runtime's
      // resolution result is authoritative; never claim success on false.
      const resolved = await this.deps.conversations.resolvePermission(pending.permissionId, remote[1] === 'y')
        .catch(() => false);
      const status = resolved ? remote[1] === 'y' ? '✅ Đã cho phép một lần.' : '❌ Đã từ chối.'
        : '⌛ Yêu cầu không còn hiệu lực; kiểm tra trong desktop.';
      await answer(status);
      if (Number.isSafeInteger(query.message?.message_id)) {
        await this.call(token, 'editMessageText', {
          chat_id: pending.chatId,
          message_id: query.message!.message_id,
          text: `🔐 Quyền ${pending.permissionId.slice(0, 24)}: ${status}`,
        }).catch((): void => undefined);
      }
      return;
    }
    if (!parsed) return;
    const authorized = this.state.users.find((item) => item.platformUserId === platformUserId);
    if (parsed.action === 'done') {
      // Legacy buttons cannot create delayed duplicate learning events.
      await answer('Hệ thống ghi nhớ phiên âm được xác nhận; không cần nút này nữa.');
      return;
    }
    const pending = this.pendingVoice.get(parsed.id);
    if (!authorized || !pending || pending.platformUserId !== platformUserId || pending.expiresAt <= Date.now()) {
      await answer('Lệnh đã hết hạn hoặc không thuộc về bạn.');
      return;
    }
        if (parsed.action === 'add') {
      await answer('Hãy gửi tiếp voice thứ hai. Bạn sẽ được chọn ghép chung hoặc gửi lần lượt.');
      return;
    }
    if (parsed.action === 'ok' && this.bundleByVoice.has(parsed.id)) {
      await answer('Có hai voice đang chờ. Hãy chọn Gửi lần lượt hoặc Ghép chung trong thông báo mới.');
      return;
    }
    if (parsed.action === 'no') {
      const bundleId = this.bundleByVoice.get(parsed.id);
      if (bundleId) {
        const bundle = this.voiceBundles.get(bundleId);
        for (const voiceId of bundle?.ids ?? []) this.bundleByVoice.delete(voiceId);
        this.voiceBundles.delete(bundleId);
      }
      this.pendingVoice.delete(parsed.id);
            this.awaitingCorrection.delete(platformUserId);
      await answer('Đã hủy.');
      void this.removeProgressReceipts(pending.receipts);
      return;
    }
        if (parsed.action === 'fix') {
      // Keep only the new correction prompt; old STT steps no longer aid the edit.
      void this.removeProgressReceipts(pending.receipts);
      this.awaitingCorrection.set(platformUserId, parsed.id);
      await answer('Hãy gửi nội dung phiên âm chính xác bằng tin nhắn văn bản.');
                  const edited = await this.call<{ message_id?: number }>(await this.token(), 'sendMessage', {
        chat_id: pending.chatId,
        text: `✏️ Phiên âm cần sửa: «${pending.text.slice(0, 600)}»\nHãy nhập lại câu đúng bên dưới. Sau đó xác nhận để thực thi.`,
        reply_markup: { force_reply: true, input_field_placeholder: 'Nhập câu đã chỉnh sửa' },
      }).catch((): undefined => undefined);
      if (edited && Number.isSafeInteger(edited.message_id)) pending.receipts.ids.add(edited.message_id!);
      return;
    }
    if (parsed.action === 'use' && pending.suggested) {
      pending.text = pending.suggested;
      pending.suggested = undefined;
      pending.alternatives = [];
      await answer('Đã chọn gợi ý. Hãy xác nhận đúng phiên âm.');
      await this.sendVoiceConfirmation(parsed.id);
      return;
    }
    if (/^p[123]$/u.test(parsed.action)) {
      const index = Number(parsed.action.slice(1)) - 1;
      const chosen = pending.alternatives[index];
      if (!chosen) { await answer('Gợi ý không còn hợp lệ.'); return; }
      pending.text = chosen;
      pending.suggested = undefined;
      pending.alternatives = [];
      pending.source = 'LLM';
      await answer('Đã chọn đề xuất AI. Hãy kiểm tra và xác nhận câu.');
      await this.sendVoiceConfirmation(parsed.id);
      return;
    }
    if (parsed.action === 'ai') {
      if (!this.deps.recoverVoiceText || pending.recovering || pending.aiRequested || !canRequestVoiceRecovery(pending.original)) {
        await answer('Không thể dùng AI cho câu này (chưa cấu hình hoặc có thông tin nhạy cảm).');
        return;
      }
      pending.recovering = true;
      pending.aiRequested = true; // One model call per voice, including failures and repeated button presses.
      await answer('Đang yêu cầu AI đề xuất cách hiểu khác…');
            // Recovery can wait on a remote model for a long time. Do not block
      // getUpdates: otherwise /status, revoke, new voices and all users stall
      // until this one provider call finishes (a restart only masks the stall).
      void (async (): Promise<void> => {
        try {
          // This is the only path that may spend LLM tokens, entered by an explicit speaker click.
          const raw = await this.deps.recoverVoiceText!(pending.original, pending.suggested ?? pending.text);
          if (this.pendingVoice.get(parsed.id) !== pending || pending.expiresAt <= Date.now()) return;
          pending.alternatives = safeVoiceRecoveryCandidates(pending.original, raw);
          if (!pending.alternatives.length) {
            await this.sendTelegram(pending.chatId, '🤖 AI chưa tìm được câu thay thế an toàn. Hãy chọn ✏️ Sửa phiên âm.');
            return;
          }
          await this.sendVoiceConfirmation(parsed.id);
        } catch {
          if (this.pendingVoice.get(parsed.id) === pending) {
            await this.sendTelegram(pending.chatId, '🤖 AI hiện không khả dụng. Bạn có thể sửa phiên âm thủ công.')
              .catch((): void => undefined);
          }
        } finally {
          pending.recovering = false;
        }
      })();
      return;
    }
    // A single explicit approval both commits the speaker's transcript correction
    // and queues the selected text. No second "go" button is ever offered.
    // Reject old/stale go callbacks to avoid bypassing the visible approval.
    if (parsed.action === 'go') {
      await answer('Nút cũ không còn hợp lệ. Vui lòng gửi voice mới và dùng ✅ Đúng & thực hiện.');
      return;
    }
    if (parsed.action !== 'ok') return;
    if (!pending.text.trim()) { await answer('Câu phiên âm trống.'); return; }
    const approved = pending.text;
    const original = pending.original;
    // Consume BEFORE awaiting storage or Agent. Replayed callbacks must not
    // increment vocabulary, duplicate C mappings, or send a second command.
    this.pendingVoice.delete(parsed.id);
    this.awaitingCorrection.delete(platformUserId);
                await answer('Đã xác nhận phiên âm. Đang gửi cho Agent và cập nhật bộ nhớ STT nếu đủ điều kiện…');
    // Delete only this voice request's bot receipts, never the user's voice message.
    void this.removeProgressReceipts(pending.receipts);
    let learningReport = '🧠 Chưa bật bộ nhớ STT';
    try {
      // Learning is based ONLY on the user's final approved words, not Agent
      // completion. A/B are learned even when STT was already correct; C only
      // learns a changed original→approved pair. No second success button.
            const learned = await this.deps.personalStt?.confirmApprovedVoice(platformUserId, original, approved, pending.fusion);
      if (learned) {
                learningReport = '🧠 Đã lưu dữ liệu hiệu chỉnh; chỉ bộ nhớ từ theo ngữ cảnh (CM) được dùng để hỏi lại. A/B/C được giữ để đối chứng, không sửa phiên âm. Gửi /stt để kiểm tra.';
      }
    } catch {
      learningReport = '⚠️ Lưu STT thất bại';
      await this.sendTelegram(pending.chatId, '⚠️ Chưa lưu được dữ liệu hiệu chỉnh giọng nói; vẫn thử gửi câu đã xác nhận cho Agent.')
        .catch((): void => undefined);
    }
                                        const agentReceipts = this.newProgressReceipts(pending.chatId, true);
    agentReceipts.requestId = pending.receipts.requestId;
        this.postAgentStage(pending.chatId, `✅ Đã xác nhận nội dung: «${approved.slice(0, 160)}». Đang chuyển yêu cầu vào hàng đợi Agent.\n${learningReport}`, agentReceipts);
    if (!this.queueAgentWork(pending.chatId, () =>
      this.deliverToAgent(pending.chatId, authorized, platformUserId, approved, agentReceipts).then((): undefined => undefined)
    )) {
      await this.sendTelegram(pending.chatId, '⏳ Agent đang bận và hàng đợi đầy. Phiên âm đã xác nhận được ghi nhớ; hãy gửi yêu cầu lại sau.');
      void this.agentStatusQueues.get(pending.chatId)?.then(() => this.removeProgressReceipts(agentReceipts));
    }
  }

  private async handleUpdate(update: TelegramUpdate): Promise<void> {
    if (update.callback_query) {
      // A paired user must never authorize work through a group callback.
      if (update.callback_query.message?.chat?.type && update.callback_query.message.chat.type !== 'private') {
        this.audit('non_private_callback', 'denied', 'chat_type', update.callback_query.message?.chat?.id);
        return;
      }
      if ((update.callback_query.message?.chat?.id ?? 0) < 0) {
        this.audit('non_private_callback', 'denied', 'negative_chat_id', update.callback_query.message?.chat?.id);
        return;
      }
      await this.handleCallback(update.callback_query);
      return;
    }
    const message = update.message;
    const user = message?.from;
    if (message && this.isReplayedMessage(message.chat.id, message.message_id)) {
      this.audit('replayed_message', 'denied', 'duplicate_message_id', message.chat.id);
      return;
    }
    const text = message?.text?.trim();
    // Telegram's microphone sends message.voice; selecting a .wav/.mp3 file may instead send message.document.
    const document = message?.document;
    const audioFile = document && /\.(?:wav|mp3|m4a|ogg|oga|opus|flac|aac|webm)$/iu.test(document.file_name ?? '')
      && (!document.mime_type || /^audio\//iu.test(document.mime_type)
        || document.mime_type === 'application/octet-stream')
      ? document : undefined;
    const audioExtension = /\.([a-z0-9]+)$/iu.exec(audioFile?.file_name ?? '')?.[1]?.toLowerCase();
    const audioMime = audioFile?.mime_type && /^audio\//iu.test(audioFile.mime_type)
      ? audioFile.mime_type : audioExtension === 'mp3' ? 'audio/mpeg'
        : audioExtension === 'm4a' ? 'audio/x-m4a'
          : audioExtension === 'ogg' || audioExtension === 'oga' ? 'audio/ogg'
            : audioExtension === 'opus' ? 'audio/opus'
              : audioExtension === 'flac' ? 'audio/flac'
                : audioExtension === 'aac' ? 'audio/aac'
                  : audioExtension === 'webm' ? 'audio/webm' : 'audio/wav';
    const voice = message?.voice ?? message?.audio ?? (audioFile
      ? { file_id: audioFile.file_id, file_size: audioFile.file_size, mime_type: audioMime }
      : undefined);
            // Voice intake must not wait on local transfer-policy configuration I/O.
    const pick = message && voice && !text ? ({ kind: 'none' } as const)
      : message ? pickAttachment(message, (await this.filePolicy()).maxIncomingBytes) : ({ kind: 'none' } as const);
        if (!message || !user || (!text && !voice && pick.kind === 'none')) return;
    // Paired users can also speak in groups. Only their private DM is an authorized control surface.
    if (message.chat.type && message.chat.type !== 'private') {
      this.audit('non_private_message', 'denied', 'chat_type', message.chat.id);
      return;
    }
        const platformUserId = String(user.id);
    const authorized = this.state.users.find((item) => item.platformUserId === platformUserId);
    if (!authorized) {
      const verification = (this.state.pendingVerifications ?? []).find((entry) =>
        entry.platformUserId === platformUserId && entry.chatId === message.chat.id
        && entry.expiresAt > Date.now() && entry.attempts < 5);
      if (verification) {
        const submitted = text?.match(/^(?:\/verify\s+)?(\d{6})$/u)?.[1];
        if (submitted) {
          const valid = await this.verifyPairing(platformUserId, message.chat.id, submitted);
          // Best effort: hide one-time codes in user's chat history when Telegram permits.
          if (Number.isSafeInteger(message.message_id)) {
            await this.call(await this.token(), 'deleteMessage', {
              chat_id: message.chat.id, message_id: message.message_id,
            }).catch((): void => undefined);
          }
          if (valid) {
            this.audit('pairing_verified', 'allowed', 'verification_code', message.chat.id);
            await this.sendTelegram(message.chat.id, '✅ Đã xác minh thành công. Telegram đã được cấp quyền truy cập Tomny.');
          } else {
            this.audit('pairing_verification_failed', 'denied', 'invalid_or_expired_code', message.chat.id);
            const left = (this.state.pendingVerifications ?? []).find((entry) =>
              entry.platformUserId === platformUserId)?.attempts;
            await this.sendTelegram(message.chat.id, left === undefined
              ? '🔒 Hết số lần thử. Yêu cầu chủ máy phê duyệt ghép cặp lại.'
              : `🔒 Mã chưa đúng. Còn ${5 - left} lần thử.`);
          }
        } else {
          await this.sendTelegram(message.chat.id,
            '🔐 Đang chờ mã xác minh 6 chữ số từ Desktop. Chưa thể dùng Agent trước khi hoàn tất.');
        }
        return;
      }
      if (message.chat.id !== user.id) {
        this.audit('group_pairing', 'denied', 'non_private_pairing', message.chat.id);
        await this.sendTelegram(message.chat.id, '🔒 Chỉ hỗ trợ ghép cặp qua cuộc chat riêng với bot.');
        return;
      }
      const prompts = (this.pairingPromptCounts.get(platformUserId) ?? 0) + 1;
      this.pairingPromptCounts.set(platformUserId, prompts);
      if (prompts > TelegramChannelService.PAIRING_PROMPT_LIMIT) {
        this.audit('pairing_rate_limited', 'denied', 'too_many_pairing_prompts', message.chat.id);
        await this.sendTelegram(message.chat.id,
          '⏳ Yêu cầu ghép cặp đang chờ chủ máy duyệt. Vui lòng không gửi lại liên tục.');
        return;
      }
      let pairing = this.state.pairings.find(
        (item) => item.platformUserId === platformUserId && item.expiresAt > Date.now()
      );
      if (!pairing) {
        this.state.pairings = this.state.pairings
          .filter((item) => item.expiresAt > Date.now())
          .sort((left, right) => left.requestedAt - right.requestedAt);
        if (this.state.pairings.length >= TelegramChannelService.PAIRING_LIMIT) {
          this.state.pairings = this.state.pairings.slice(1 - TelegramChannelService.PAIRING_LIMIT);
        }
        pairing = {
          code: String(randomInt(100_000, 1_000_000)),
          platformUserId,
          platformType: 'telegram',
          display_name: displayName(user),
          requestedAt: Date.now(),
          expiresAt: Date.now() + 10 * 60_000,
        };
        this.state.pairings.push(pairing);
        await this.save();
        this.deps.events.pairingRequested(pairing);
      }
      await this.sendTelegram(message.chat.id, `Pairing code: ${pairing.code}. Approve it in Tomny settings.`);
      return;
    }

    // A negative chat id is a group, supergroup or channel even when Telegram omits `type`.
    // Paired users keep a private control surface: group text/voice never reaches Agent or STT.
    if (message.chat.id < 0) {
      this.audit('non_private_chat', 'denied', 'negative_chat_id', message.chat.id);
      // A slash command gets one clear notice; ordinary group chatter stays silent.
      if (text?.startsWith('/')) {
        await this.sendTelegram(message.chat.id, '🔒 Chỉ hỗ trợ lệnh trong cuộc chat riêng với bot.');
      }
      return;
    }

    // ForceReply text is bound to the precise bot question and the paired user.
    const replyTo = message.reply_to_message?.message_id;
    if (text && Number.isSafeInteger(replyTo)) {
      const question = [...this.agentQuestions].find(([, value]) =>
        value.messageId === replyTo && value.platformUserId === platformUserId
        && value.chatId === message.chat.id);
      if (question) {
        const accepted = await this.answerAgentQuestion(question[0], message.chat.id, platformUserId, text);
        if (!accepted) await this.sendTelegram(message.chat.id,
          '⌛ Câu hỏi đã hết hạn hoặc Agent đang bận. Hãy thử lại.');
        return;
      }
    }
    const telegramName = user.username?.trim() || user.first_name?.trim() || user.last_name?.trim()
      ? displayName(user) : authorized.display_name || platformUserId;
    this.telegramNames.set(platformUserId, telegramName);
    const existingSession = this.state.sessions.find((item) =>
      item.user_id === authorized.id && item.chatId === String(message.chat.id)
    );
    if (existingSession?.conversation_id) {
      void this.syncTelegramUserName(existingSession.conversation_id, platformUserId, telegramName)
        .catch(() => console.warn('[Telegram] Could not sync sender display name.'));
    }

    if (!text && voice) {
      // Acknowledge the audio immediately, even when STT waits behind another Agent job.
          const progress = this.beginVoiceProgress(message.chat.id, `tg-${update.update_id}`);
      if (!this.queueAgentWork(message.chat.id, async () => {
        try {
                    await this.handleVoice(message.chat.id, platformUserId, voice, progress, `tg-${update.update_id}`);
        } catch (error) {
          await progress('error');
          throw error;
        }
      })) {
        await progress('error');
        await this.sendTelegram(message.chat.id, '⏳ Đang xử lý nhiều yêu cầu. Hãy gửi voice lại sau.');
      }
      return;
    }
    if (pick.kind === 'rejected') {
      await this.sendTelegram(message.chat.id, `📎 ${pick.reason}`);
      return;
    }
    if (pick.kind === 'file') {
      const caption = message.caption?.trim() ?? '';
      if (!this.queueAgentWork(message.chat.id, () =>
        this.handleAttachment(message.chat.id, authorized, platformUserId, pick.attachment, caption)
      )) await this.sendTelegram(message.chat.id, '⏳ Agent đang bận. Hàng đợi tối đa 5 yêu cầu, hãy thử lại sau.');
      return;
    }
    if (!text) return;

        // Read-only, speaker-scoped diagnostic. Always read the saved file, not
    // an in-memory counter; no extra Telegram→Agent call or model token cost.
        if (text && /^\/(?:stt|sttstatus)(?:@[a-z0-9_]+)?$/iu.test(text)) {
      if (message.chat.id !== user.id) {
        await this.sendTelegram(message.chat.id, '🔒 Chỉ xem bộ từ vựng STT trong cuộc trò chuyện riêng với bot.');
        return;
      }
      if (!this.deps.personalStt) {
        await this.sendTelegram(message.chat.id, '🧠 Bộ nhớ STT cá nhân chưa được khởi tạo trên Desktop.');
        return;
      }
      const audit = await this.deps.personalStt.auditFor(platformUserId);
      const hintsEnabled = (await this.deps.useVocabularyHints?.().catch(() => false)) === true;
      await this.sendTelegram(message.chat.id, [
                '🧠 Bộ nhớ STT của bạn — đọc từ tệp đã lưu',
        '✅ Đang sử dụng: CM (bộ nhớ từ theo ngữ cảnh, chỉ gợi ý và hỏi lại).',
        '📚 Dữ liệu A/B/C bên dưới chỉ lưu để đối chứng, KHÔNG tham gia sửa phiên âm hiện tại.',
        audit.saved ? '💾 Đã có dữ liệu lưu trên đĩa' : '💾 Chưa có bản ghi STT của tài khoản này trên đĩa',
        `A · Từ vựng: ${audit.vocabularyCount} từ (thuật ngữ tiếng Anh: ${audit.englishCount})`,
        `B · Câu lệnh đã xác nhận: ${audit.commandCount}`,
        `C · Cặp nghe sai → sửa đúng: ${audit.correctionCount}`,
        `Gợi ý từ vựng cho Whisper: ${hintsEnabled ? 'Bật' : 'Tắt'}`,
        audit.topVocabulary.length ? `Từ đã ghi: ${audit.topVocabulary.join(', ')}` : 'Chưa có từ học được để hiển thị.',
                'Lưu ý: C chỉ tăng khi sửa khác phiên âm gốc; A/B vẫn ghi lịch sử để phân tích nhưng đã loại khỏi luồng hiệu chỉnh. CM học từ câu người nói xác nhận.',
      ].join('\n'));
      return;
    }
    const correctionId = this.awaitingCorrection.get(platformUserId);
    if (correctionId) {
      this.awaitingCorrection.delete(platformUserId);
      const pending = this.pendingVoice.get(correctionId);
      if (pending && pending.chatId === message.chat.id && pending.expiresAt > Date.now()) {
        pending.text = cleanTranscript(text);
        pending.suggested = undefined;
        pending.source = undefined;

        pending.alternatives = [];
        await this.sendVoiceConfirmation(correctionId);
      } else {
        await this.sendTelegram(message.chat.id, 'Lệnh thoại đã hết hạn. Vui lòng gửi voice mới.');
      }
      return;
    }

    const command = text.split(/\s+/)[0]?.toLowerCase();

    if (command === '/start' || command === '/help') {
      const helpMsg = [
        '👋 Xin chào! Đây là Tomny Hub Bot điều khiển từ xa.',
        '',
        '📌 Danh sách lệnh khả dụng:',
        '• /menu - Xem menu điều khiển & trạng thái hoạt động',
        '• /agent - Xem thông tin AI Agent đang sử dụng',
                '• /status - Xem trạng thái kết nối và môi trường',
                '• /stt - Xem bộ nhớ CM đang dùng và dữ liệu A/B/C lưu đối chứng',
        '• /new hoặc /reset - Khởi tạo phiên trò chuyện mới',
        '• /help - Xem lại hướng dẫn này',
        '',
        '💬 Hoặc gửi tin nhắn văn bản bất kỳ để Agent thực hiện nhiệm vụ.',
      ].join('\n');
      await this.sendTelegram(message.chat.id, helpMsg);
      return;
    }

    if (command === '/menu') {
      const settings = await this.deps.readSettings();
      const agent = settings.agent;
      const agentName = agent?.name || 'Tomny Agentic';
      const modelName =
        settings.model?.use_model || '⚠️ Chưa chọn Model (Vui lòng chọn Default Model trong Tomny Settings)';
      const menuMsg = [
        '📋 Tomny Hub Menu',
        '────────────────────',
        '🤖 Agent: ' + agentName,
        '🧠 Model: ' + modelName,
        '',
        '⚡ Lệnh nhanh:',
        '• /agent - Chi tiết Agent',
        '• /status - Trạng thái hệ thống',
        '• /new - Làm mới phiên chat',
        '• /help - Trợ giúp',
        '',
        '👉 Bạn có thể nhắn tin trực tiếp để Agent làm việc.',
      ].join('\n');
      await this.sendTelegram(message.chat.id, menuMsg);
      return;
    }

    if (command === '/agent') {
      const settings = await this.deps.readSettings();
      const agent = settings.agent;
      const agentName = agent?.name || 'Tomny Agentic';
      const backend = agent?.backend || agent?.agent_type || 'tomnyagentic';
      const agentMsg = [
        '🤖 Thông tin Agent điều khiển',
        '────────────────────',
        '• Tên: ' + agentName,
        '• Backend: ' + backend,
        '• Nền tảng: Tomny Hub Ecosystem',
        '',
        '💡 Để chọn Agent hoặc thay đổi Model, vui lòng mở Tomny Hub Desktop -> Settings -> Channels -> Telegram.',
      ].join('\n');
      await this.sendTelegram(message.chat.id, agentMsg);
      return;
    }

    if (command === '/status') {
      const settings = await this.deps.readSettings();
      const voiceStatus = await this.deps.readVoiceModelStatus?.().catch(() => 'Không xác định');
      const session = this.state.sessions.find(
        (entry) => entry.user_id === authorized.id && entry.chatId === String(message.chat.id)
      );
      const workspace = session?.workspace || await this.deps.resolveWorkspace?.().catch((): undefined => undefined);
      const statusMsg = [
        '⚡ Trạng thái Tomny Hub Remote',
        '────────────────────',
        '• Người dùng: ' + (authorized.display_name || platformUserId),
        '• Chat ID: ' + message.chat.id,
        '• Trạng thái Bot: Hoạt động (Connected)',
        '• Workspace: ' + (workspace ? path.basename(workspace) : 'Chưa có workspace nào mở'),
        '• Agent: ' + (settings.agent?.name || 'Tomny Agentic'),
                '• Model: ' + (settings.model?.use_model || '⚠️ Chưa chọn Model'),
        '• Computer Use: ' + (settings.computerControl === true && ['yolo', 'full-access'].includes(settings.permissionMode ?? '')
          ? 'Đã bật trên Desktop; dùng /new nếu cần tạo phiên mới' : 'Chưa được cấp quyền trên Desktop'),
        ...(voiceStatus ? ['• Nhận diện giọng nói: ' + voiceStatus] : []),
                '• Tiến trình voice: mỗi giai đoạn một tin nhắn; cập nhật thời gian trong giai đoạn đang xử lý',
      ].join('\n');
      await this.sendTelegram(message.chat.id, statusMsg);
      return;
    }

    if (command === '/new' || command === '/reset') {
      this.state.sessions = this.state.sessions.filter(
        (item) => !(item.user_id === authorized.id && item.chatId === String(message.chat.id))
      );
      await this.save();
      await this.sendTelegram(message.chat.id, '🔄 Đã làm mới phiên trò chuyện. Hãy gửi tin nhắn mới để bắt đầu!');
      return;
    }

    if (!this.queueAgentWork(message.chat.id, async () => {
      await this.deliverToAgent(message.chat.id, authorized, platformUserId, text);
    })) await this.sendTelegram(message.chat.id, '⏳ Agent đang bận. Hàng đợi tối đa 5 yêu cầu, hãy thử lại sau.');
  }

  /** Sends text to the agent of this chat, creating the conversation on first use. */
    private async deliverToAgent(
    chatId: number,
    authorized: IChannelUser,
    platformUserId: string,
    text: string,
        receipts: ProgressReceipts = this.newProgressReceipts(chatId, true)
  ): Promise<boolean> {
    this.startTyping(chatId);
    let session: IChannelSession | undefined;
    let stage: 'resolve-session' | 'submit-request' | 'notify-submitted' = 'resolve-session';
    this.postAgentStage(chatId, '⚙️ Khởi tạo phiên Agent: đang kiểm tra model, workspace và kết nối cuộc trò chuyện.', receipts);
    try {
      session = await this.sessionFor(chatId, authorized, platformUserId, text);
            if (!session) {
        this.stopTyping(chatId);
        void this.agentStatusQueues.get(chatId)?.then(() => this.removeProgressReceipts(receipts));
        return false;
      }
            session.lastActivity = Date.now();
                         this.agentStages.set(session.conversation_id, 'initializing');
             this.agentToolCalls.set(session.conversation_id, { seen: new Set<string>(), overflowNotified: false });
            const groups = this.agentReceiptGroups.get(session.conversation_id) ?? [];
      groups.push(receipts);
      this.agentReceiptGroups.set(session.conversation_id, groups);
            stage = 'submit-request';
      const traceId = this.traffic?.begin(receipts.requestId ?? `agent-${Date.now()}`, 'Telegram → Agent', 'conversation.turn',
        { hasText: true, bytes: text.length });
      if (traceId) {
        const turns = this.agentTurnTraces.get(session.conversation_id) ?? [];
        turns.push(traceId);
        this.agentTurnTraces.set(session.conversation_id, turns);
      }
      await this.deps.conversations.send({ conversation_id: session.conversation_id, input: text });
      if (this.agentStages.get(session.conversation_id) === 'initializing') {
                this.agentStages.set(session.conversation_id, 'submitted');
        stage = 'notify-submitted';
                this.postAgentStage(chatId, '📨 Agent đã nhận yêu cầu; đang chờ tiến trình thực thi hoặc phản hồi.', receipts);
      }
            } catch (error) {
            // Only log the internal stage, never a provider message or credential.
      console.warn('[Telegram] Agent handoff failed at stage:', stage);
      if (session?.conversation_id) this.completeAgentTrace(session.conversation_id, 'failed', 'send_failed');
      this.stopTyping(chatId);
            if (session?.conversation_id) {
        this.agentStages.delete(session.conversation_id);
        this.shiftAgentReceipts(session.conversation_id, receipts);
      }
      this.postAgentStage(chatId, '❌ Không thể khởi tạo hoặc chuyển yêu cầu tới Agent. Kiểm tra phiên và model trong Desktop.');
      void this.agentStatusQueues.get(chatId)?.then(() => this.removeProgressReceipts(receipts));
      throw error;
    }
    await this.deps.personalStt?.observeChat(platformUserId, text).catch((): void => undefined);
    return true;
  }

  /** Update old Telegram conversations when the sender's real username becomes available. */
  private async syncTelegramUserName(conversationId: string, platformUserId: string, name: string): Promise<void> {
    const conversation = await this.deps.conversations.get(conversationId);
    if (!conversation || conversation.source !== 'telegram') return;
    if (conversation.extra?.telegram_user_name === name && conversation.extra?.telegram_user_id === platformUserId) return;
    await this.deps.conversations.update(conversationId, {
      extra: { ...conversation.extra, telegram_user_name: name, telegram_user_id: platformUserId },
    });
  }

  /** The conversation of this chat, created on first use. Tells the user and returns undefined when it cannot be. */
  private async sessionFor(
    chatId: number,
    authorized: IChannelUser,
    platformUserId: string,
    firstMessage?: string
  ): Promise<IChannelSession | undefined> {
    // Work queued before Desktop revoked this user (up to 5 jobs per chat) must not start a session afterwards.
    if (!this.state.users.some((entry) => entry.id === authorized.id)) return undefined;
    const currentSettings = await this.deps.readSettings();
    if (!currentSettings.model?.use_model) {
      await this.sendTelegram(
        chatId,
        'Chua chon Default Model cho Telegram trong Tomny Hub Settings. Vui long chon Default Model.'
      );
      return undefined;
    }

    let session = this.state.sessions.find((item) => item.user_id === authorized.id && item.chatId === String(chatId));
    const reusedExistingSession = Boolean(session?.conversation_id);
    if (!session?.conversation_id) {
      const workspace = await this.deps.resolveWorkspace?.().catch((): undefined => undefined);
      if (!workspace || !path.isAbsolute(workspace)) {
        await this.sendTelegram(chatId, '⚠️ Chưa có workspace hợp lệ. Hãy kiểm tra Settings → Channels → Telegram → Workspace.');
        return undefined;
      }
            const settings = currentSettings;
      const model: TProviderWithModel = settings.model ?? {
        id: 'tomny',
        platform: 'tomny',
        name: 'Tomny default',
        base_url: '',
        api_key: '',
        use_model: '',
      };
      const agent = settings.agent;
            const type = agent?.backend === 'codex' ? 'codex' : agent?.agent_type === 'acp' ? 'acp' : 'tomnyagentic';
      // Only a local Desktop opt-in plus the selected full-access mode can grant Computer Use.
      // MCP app/window launch and input still require explicit on-device approvals.
            const enableComputerControl = type === 'tomnyagentic'
        && settings.computerControl === true
        && (settings.permissionMode === 'yolo' || settings.permissionMode === 'full-access');
      // OpenClaw ACP has its own exec/browser tools. Full ACP permission requires a
      // separate explicit Desktop selection; the previous generic 'yolo' default
      // never implies remote full-access for an ACP session.
      const allowOpenClawAcp = type === 'acp' && agent?.backend === 'openclaw'
        && settings.permissionMode === 'full-access';
      const conversation = await this.deps.conversations.create({
        type,
        name: firstTelegramChatTitle(firstMessage ?? '') || 'Cuộc trò chuyện',
        model,
        extra: {
          workspace,
          telegram_user_name: this.telegramNames.get(platformUserId) || authorized.display_name || platformUserId,
          telegram_user_id: platformUserId,
          backend: agent?.backend,
          custom_agent_id: agent?.id ?? agent?.custom_agent_id,
                    agent_name: agent?.name,
                    session_mode: enableComputerControl || allowOpenClawAcp ? 'full-access' : 'workspace-write',
          ...(enableComputerControl ? {
            super_mode: true,
            permission_scopes: ['browser.control'],
            capability_grants: ['surface.browser'],
          } : {}),
        },
      });
      await this.deps.conversations.update(conversation.id, {
        source: 'telegram',
        channel_chat_id: `user:${platformUserId}`,
      });
      session = {
        id: randomUUID(),
        user_id: authorized.id,
        agent_type: type,
        conversation_id: conversation.id,
        workspace,
        chatId: String(chatId),
        created_at: Date.now(),
        lastActivity: Date.now(),
      };
      this.state.sessions.push(session);
      await this.save();
    }
    // A previously selected folder may have been deleted or disconnected.
    // Do not silently redirect an existing conversation into a different workspace.
    const usable = await stat(session.workspace).then((info) => info.isDirectory()).catch(() => false);
    if (!usable) {
      await this.sendTelegram(chatId, '⚠️ Workspace của cuộc chat không còn tồn tại. Hãy chọn lại thư mục rồi gửi /new để tạo phiên mới.');
      return undefined;
    }
        if (reusedExistingSession) {
      // An old privileged conversation must not keep taking remote input after Desktop revokes the opt-in.
      // Never promote an existing less-privileged conversation from a Telegram message either.
      const existing = await this.deps.conversations.get(session.conversation_id);
      const agent = currentSettings.agent;
                  const wantsControl = (agent?.backend !== 'codex' && agent?.agent_type !== 'acp'
        && currentSettings.computerControl === true
        && (currentSettings.permissionMode === 'yolo' || currentSettings.permissionMode === 'full-access'))
        || (agent?.agent_type === 'acp' && agent?.backend === 'openclaw'
          && currentSettings.permissionMode === 'full-access');
      const hasControl = existing?.extra?.session_mode === 'full-access';
      if (wantsControl !== hasControl) {
        await this.sendTelegram(chatId,
          '🔒 Quyền điều khiển máy tính đã thay đổi trên Desktop. Gửi /new để tạo phiên Agent với quyền mới. Phiên cũ sẽ không nhận lệnh mới.');
        return undefined;
      }
      await this.restoreLegacyTelegramTitle(session.conversation_id).catch((): void => undefined);
    }
    return session;
  }
}
