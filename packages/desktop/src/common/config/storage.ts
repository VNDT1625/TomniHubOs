/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SpeechToTextConfig } from '@/common/types/provider/speech';

import type { Router9ReasoningEffort } from '@/common/router9/types';
import { storage } from '@office-ai/platform';

// 系统配置存储
export const ConfigStorage = storage.buildStorage<IConfigStorageRefer>('agent.config');

// 系统环境变量存储
export const EnvStorage = storage.buildStorage<IEnvStorageRefer>('agent.env');

export interface IConfigStorageRefer {
  /** Tomny CLI turn inactivity threshold, seconds. Applied to future turns only. */
    'ai.tomnyIdleTimeoutSeconds'?: number;
        'ai.localInference'?: import('./localInference').LocalInference;
  'ai.localModelLibrary'?: import('./localModelLibrary').LocalModelLibrary;
  'ai.decisionModel'?: import('./decisionModel').DecisionModel;
  /** Local-first preference: keep account data on this device first; Cloud sync applies it when available. */
  'profile.offlineFirst'?: boolean;
    /** Privacy choice: when true, local data must not be used for model training. */
  'profile.trainingOptOut'?: boolean;
  /** Egress policy: when true (default), destinations outside the allowlist are blocked. */
  'security.egressStrict'?: boolean;
  /** Egress allowlist of hosts / one-level `*.domain` patterns (validated in Main; default list applies when unset). */
  'security.egressAllowedDomains'?: string[];
  /** Secret masking: when true (default), sensitive findings are masked/protected before egress. */
  'security.secretMasking'?: boolean;
  /** YOLO default: when true, new conversations default to full-auto mode unless a backend mode was chosen. */
  'security.yoloMode'?: boolean;


  /** Per-extension file associations. Quick View remains the implicit default. */
  'files.defaultApps'?: {
    defaults: Record<string, 'quick-view' | 'system' | 'ask' | `package:${string}:${string}`>;
    editors: Record<string, 'quick-view' | 'system' | 'ask' | `package:${string}:${string}`>;
    declined: Record<string, string>;
  };
  /** Configuration only; references never authorize or enable a media transport. */
  'ai.mediaModelDefaults'?: Partial<
    Record<'image' | 'video' | 'audioGeneration' | 'tts' | 'stt', { providerId: string; modelId: string }>
  >;
  'google.config': {
    /** Proxy URL for Google OAuth endpoint reachability / Google OAuth 端点代理 */
    proxy?: string;
  };
  'codex.config'?: {
    cli_path?: string;
    yoloMode?: boolean;
    sandboxMode?: 'read-only' | 'workspace-write' | 'danger-full-access';
  };
  'acp.config': {
    [backend: string]: {
      auth_methodId?: string;
      authToken?: string;
      lastAuthTime?: number;
      cli_path?: string;
      yoloMode?: boolean;
      /** Preferred session mode for new conversations / 新会话的默认模式 */
      preferredMode?: string;
      /** Preferred model ID for new conversations / 新会话的默认模型 */
      preferredModelId?: string;
      /** LLM prompt timeout in seconds (default: 300) / LLM 请求超时时间（秒，默认 300） */
      promptTimeout?: number;
    };
  };
  /** Global LLM prompt timeout in seconds (default: 300). Per-backend promptTimeout overrides this. */
  'acp.promptTimeout'?: number;
  /** Idle timeout in minutes before an ACP agent process is killed to reclaim memory (default: 5). */
  'acp.agentIdleTimeout'?: number;
  // Cached initialize results per ACP backend (persisted across sessions)
  'acp.cachedInitializeResult'?: Record<string, import('@/common/types/platform/acpTypes').AcpInitializeResult>;
  // Cached config options per ACP backend for Guid page pre-selection
  'acp.cached_config_options'?: Record<string, import('@/common/types/platform/acpTypes').AcpSessionConfigOption[]>;
  // Cached modes per ACP backend for Guid page / AgentModeSelector
  'acp.cachedModes'?: Record<string, import('@/common/types/platform/acpTypes').AcpSessionModes>;
  'mcp.config'?: IMcpServer[];
  language: string;
  theme: string;
  colorScheme: string;
  /** Persisted app-wide UI zoom factor for Display settings */
  'ui.zoomFactor'?: number;
  /** User-selected local wallpaper, stored as a validated image data URL. */
  'ui.wallpaper'?: string;
  /** Cosmetic-only UCON visibility and animation preferences. No agent capability changes. */
  'ui.uconDisplay'?: Partial<Record<'enabled' | 'animate' | 'live' | 'assistants' | 'miniSubagents', boolean>>;
  /** Per-token Markdown text color overrides (#rrggbb). Absent tokens use the theme defaults in tomni-ui.css. */
  'ui.markdownTextColors'?: Partial<Record<string, string>>;
  /** Optional text transformations; absent means standard Markdown (no extra styling). */
  'ui.markdownTextStyles'?: Partial<
    Record<'heading' | 'bold', 'normal' | 'uppercase' | 'italic' | 'underline' | 'italic-underline'>
  >;
  /** Last-known main window size and position, restored on next launch */
  'window.bounds'?: { x?: number; y?: number; width: number; height: number };
  /** 桌面模式下是否自动启用 WebUI / Auto-enable WebUI in desktop mode */
  'webui.desktop.enabled'?: boolean;
  /** 桌面模式下是否允许远程访问 / Allow remote access in desktop mode */
  'webui.desktop.allowRemote'?: boolean;
  /** 桌面模式下 WebUI 端口 / WebUI port in desktop mode */
  'webui.desktop.port'?: number;
  customCss: string; // 自定义 CSS 样式
  'css.themes': ICssTheme[]; // 自定义 CSS 主题列表 / Custom CSS themes list
  'css.activeThemeId': string; // 当前激活的主题 ID / Currently active theme ID
  'tomnyagentic.config'?: {
    /** Preferred session mode for new conversations / 新会话的默认模式 */
    preferredMode?: string;
  };
  'tomnyagentic.defaultModel'?: { id: string; use_model: string; reasoning_effort?: Router9ReasoningEffort };
  'tools.imageGenerationModel': TProviderWithModel & {
    /** @deprecated Image generation is now controlled via built-in MCP server toggle */
    switch?: boolean;
  };
  /** External CLI image generation is selected explicitly; Main validates this untrusted preference. */
  'tools.externalImageAgent'?: {
    provider: 'external-cli';
    /** 'auto' chooses the first detected runnable external CLI; otherwise an exact installed target id. */
    agentId: string;
    autoReturn: boolean;
    fallback: boolean;
  };
  'tools.speechToText'?: SpeechToTextConfig;
  /** Optional on-device narration voice; absent means system speech synthesis. */
  'voice.localTts'?: import('@/common/types/provider/localVoice').LocalTtsConfig;
  // 是否在粘贴文件到工作区时询问确认（true = 不再询问）
  'workspace.pasteConfirm'?: boolean;
  /** Folder a new chat without a chosen workspace starts in (set in Settings). Absent means the built-in folder. */
  'workspace.defaultPath'?: string;
  /** Workspace the user attached most recently; new chats use it until it no longer exists on disk. */
  'workspace.lastUsed'?: string;
  /**
   * Folder the Blender agent may read and write (Settings > System). Main validates it again on every read, so a value
   * edited by hand is harmless. Absent means `Documents/Tomni/Blender`.
   */
  'connectors.blender.dataFolder'?: string;
  // 上传的文件是否保存到工作区目录（true = 保存到工作区，false = 保存到缓存目录）
  'upload.saveToWorkspace'?: boolean;
  // guid 页面上次选择的 agent 类型 / Last selected agent type on guid page
  'guid.lastSelectedAgent'?: string;
  // 关闭窗口时最小化到系统托盘 / Minimize to system tray when closing window
  'system.closeToTray'?: boolean;
  // 任务完成时显示系统通知 / Show system notification when task completes
  'system.notificationEnabled'?: boolean;
  // 定时任务完成时显示系统通知 / Show system notification when scheduled task completes
  'system.cronNotificationEnabled'?: boolean;
  // 阻止系统休眠以保证定时任务执行 / Prevent system sleep to ensure scheduled tasks run
  'system.keepAwake'?: boolean;
  // Automatically preview newly created Office files in the current workspace
  'system.autoPreviewOfficeFiles'?: boolean;
  // Open links in the built-in Browser tab instead of the system browser.
  // On Windows this also governs where OS-handed http/https URLs land when
  // Tomny is set as the default browser. Desktop-only.
  'browser.openLinksInApp'?: boolean;
  // Telegram assistant default model / Telegram 助手默认模型
  'assistant.telegram.defaultModel'?: {
    id: string;
    use_model: string;
  };
  /** Optional Telegram-only workspace override; unset uses the app's managed default workspace. */
  'assistant.telegram.workspace'?: string;
  /** Explicit loopback-only local Bot API mode; otherwise Telegram's hosted Bot API. */
  'assistant.telegram.fileTransfer'?: {
    mode?: 'cloud' | 'local';
    localApiUrl?: string;
    localFilesRoot?: string;
  };
  // Telegram voice messages: the speech-to-text model (an OpenAI-compatible provider and its model name).
  'assistant.telegram.sttModel'?: {
    id: string;
    use_model: string;
  };
  // Telegram voice messages: run Whisper (INT8) on this computer instead of sending the audio to a provider.
  'assistant.telegram.sttLocal'?: {
    enabled: boolean;
    size: 'tiny' | 'base' | 'small' | 'medium' | 'pho-medium';
    // Words the model should expect (app names, technical terms); improves recognition of proper names.
    prompt?: string;
    /** Opt-in: learn vocabulary from local desktop chats, only with one authorized Telegram user. */
    includeAppChatVocabulary?: boolean;
    /** Experimental STT prompt bias. Keep off until it beats the no-prompt PhoWhisper baseline. */
    enableVocabularyHints?: boolean;
  };
  // Telegram assistant agent selection / Telegram 助手所使用的 Agent
  'assistant.telegram.agent'?: {
    agent_type: string;
    backend?: string;
    id?: string;
    custom_agent_id?: string;
    name?: string;
  };

  // Telegram agent permission/session mode / Telegram Agent 权限模式
  'assistant.telegram.permissionMode'?: string;
  /** Desktop-owned, opt-in Computer Use for paired Telegram Agent conversations. */
  'assistant.telegram.computerControl'?: boolean;
  // Lark assistant default model / Lark 助手默认模型
  'assistant.lark.defaultModel'?: {
    id: string;
    use_model: string;
  };
  // Lark assistant agent selection / Lark 助手所使用的 Agent
  'assistant.lark.agent'?: {
    agent_type: string;
    backend?: string;
    id?: string;
    custom_agent_id?: string;
    name?: string;
  };
  // DingTalk assistant default model / DingTalk 助手默认模型
  'assistant.dingtalk.defaultModel'?: {
    id: string;
    use_model: string;
  };
  // DingTalk assistant agent selection / DingTalk 助手所使用的 Agent
  'assistant.dingtalk.agent'?: {
    agent_type: string;
    backend?: string;
    id?: string;
    custom_agent_id?: string;
    name?: string;
  };
  // WeChat assistant default model / WeChat 助手默认模型
  'assistant.weixin.defaultModel'?: {
    id: string;
    use_model: string;
  };
  // WeChat assistant agent selection / WeChat 助手所使用的 Agent
  'assistant.weixin.agent'?: {
    agent_type: string;
    backend?: string;
    id?: string;
    custom_agent_id?: string;
    name?: string;
  };
  // WeCom assistant default model / 企业微信助手默认模型
  'assistant.wecom.defaultModel'?: {
    id: string;
    use_model: string;
  };
  // WeCom assistant agent selection / 企业微信助手所使用的 Agent
  'assistant.wecom.agent'?: {
    agent_type: string;
    backend?: string;
    id?: string;
    custom_agent_id?: string;
    name?: string;
  };
  // Skills Market: whether the tomny-skills builtin skill is enabled
  'skillsMarket.enabled'?: boolean;
  /**
   * One-shot completion flag for the legacy `model.config` → backend providers
   * migration in {@link migrateProviders}. Once `true`, the migration is
   * short-circuited on subsequent launches so user-deleted providers don't
   * resurface from the still-on-disk legacy `model.config` (ELECTRON-1KT).
   * Stored in the local config file (not the backend) so a downgrade to the
   * pre-flag build still re-reads the legacy data unchanged.
   */
  'migration.providersMigrated_v1'?: boolean;
  /**
   * One-shot completion flag for the legacy `assistants` → backend assistants
   * migration in {@link migrateAssistantsToBackend}. Same rationale as
   * `migration.providersMigrated_v1` — without it, an assistant the user
   * deletes after migration would be re-imported on the next launch from the
   * still-on-disk legacy field.
   */
  'migration.assistantsMigrated_v1'?: boolean;
  // Desktop Pet: whether the desktop pet feature is enabled
  'pet.enabled'?: boolean;
  // Desktop Pet: size in pixels (200, 280, or 360)
  'pet.size'?: number;
  // Desktop Pet: do not disturb mode (pet stays idle, ignores AI events)
  'pet.dnd'?: boolean;
  // Desktop Pet: whether tool-call confirmations are routed to the pet's bubble
  // (true) or remain in the main chat window (false). Default true.
  'pet.confirmEnabled'?: boolean;
  /** Enable the renderer console overlay for local diagnostics. */
  'developer.consoleOverlay'?: boolean;
}

/** Where a new chat's default workspace came from; `builtin` is the stable app-data folder. */
export type DefaultWorkspaceSource = 'remembered' | 'configured' | 'builtin';

/** Why a remembered or configured folder was skipped. Only folders the user chose are ever named. */
export type DefaultWorkspaceNotice = 'rememberedMissing' | 'configuredMissing';

/** Main-owned default workspace state shared by Settings and the Home workspace chip. */
export type DefaultWorkspaceStatus = {
  /** Folder a new chat without a chosen workspace starts in. */
  path: string;
  source: DefaultWorkspaceSource;
  builtinPath: string;
  /** Folder stored in Settings, present even when it is currently missing on disk. */
  configuredPath?: string;
  notice?: DefaultWorkspaceNotice;
  /** The folder that was skipped, when it is a user-chosen folder rather than scratch data. */
  missingPath?: string;
};

export interface IEnvStorageRefer {
  'tomny.dir': {
    workDir: string;
    cacheDir: string;
  };
}

/**
 * Conversation source type - identifies where the conversation was created
 * 会话来源类型 - 标识会话创建的来源
 */
export type ConversationSource = 'tomny' | 'telegram' | 'lark' | 'dingtalk' | 'weixin' | 'wecom' | (string & {});

/**
 * How a conversation picks its skills, plugins (MCP servers) and hooks. `manual` keeps the lists the user chose.
 * `auto` lets the backend choose the few entries that fit each request (see stages/capabilitySelect.ts).
 */
export type CapabilityMode = 'auto' | 'manual';

/** Mode for conversations that do not store one. Change this single constant to make `auto` the default later. */
export const DEFAULT_CAPABILITY_MODE: CapabilityMode = 'manual';

/** Reads a stored mode. Unknown or missing values fall back to {@link DEFAULT_CAPABILITY_MODE}. */
export const readCapabilityMode = (value: unknown): CapabilityMode =>
  value === 'auto' || value === 'manual' ? value : DEFAULT_CAPABILITY_MODE;
/** Runtime metadata shared by every conversation backend during the native Tomny cutover. */
export type TomnyConversationRuntimeMetadata = {
  /** Persisted /plan proposal, user decision and execution milestones. */
  tomny_plan?: import('@/common/chat/slash/planCommand').ConversationPlan;
  tomny_core_session_id?: string;
  tomny_core_target_id?: string;
  tomny_harness?: import('@/common/types/harness').HarnessSelection;
  tomny_core_model_key?: string;
  tomny_custom_context?: string;
  tomny_context_branches?: Array<{ id: string; title: string; summary: string; content: string }>;
  is_temporary_workspace?: boolean;
  /** Product surface that owns and resumes the conversation. */
  surface?: string;
  /** Schema version for surface-specific durable metadata. */
  surface_version?: number;
  /** Studio IDE memory session bound to the conversation. */
  ide_memory_id?: string;
  /** Whether the Studio IDE planning workflow is enabled. */
  ide_planning_enabled?: boolean;
  /** Permission scopes restored when the native core resumes the conversation. */
  permission_scopes?: string[];
  /** Capability grants restored when the native core resumes the conversation. */
  capability_grants?: string[];
  /** Capabilities visible to the selected product surface. */
  available_capabilities?: string[];
  /** Telegram sender identity for channel session grouping. */
  telegram_user_id?: string;
  telegram_user_name?: string;
  /** Explicitly enables the Super ToolMap for this conversation. */
  super_mode?: boolean;
  /** Files selected when the conversation was created. */
  default_files?: string[];
  /** Durable context fields consumed by agent and IDE surfaces. */
  context?: string;
  context_file_name?: string;
  preset_context?: string;
  preset_rules?: string;
  /** Persisted runtime selection used when resuming a native core session. */
  session_mode?: string;
  current_model_id?: string;
  codex_model?: string;
  codexModel?: string;
  backend?: string;
  remote_agent_id?: string;
  sandboxMode?: 'read-only' | 'workspace-write' | 'danger-full-access';
    /** Durable MCP snapshot; create requests use selected_session_mcp_servers. */
  session_mcp_servers?: ISessionMcpServer[];
  /** MCP servers selected for this conversation; persisted alongside the durable snapshot. */
  selected_session_mcp_servers?: ISessionMcpServer[];
  /** Skill, plugin and hook choice for this conversation. Missing means manual (the user's lists). */
  capabilityMode?: CapabilityMode;
  applied_plugin_scopes?: string[];
};

interface IChatConversation<T, Extra> {
  created_at: number;
  modified_at: number;
  name: string;
  desc?: string;
  id: string;
  type: T;
  extra: Extra & TomnyConversationRuntimeMetadata;
  model: TProviderWithModel;
  status?: 'pending' | 'running' | 'finished' | undefined;
  /** 会话来源，默认为 tomny / Conversation source, defaults to tomny */
  source?: ConversationSource;
  /** Channel chat isolation ID (e.g. user:xxx, group:xxx) */
  channel_chat_id?: string;
}

// Token 使用统计数据类型
export interface TokenUsageData {
  total_tokens: number;
  input_tokens?: number;
  output_tokens?: number;
}

export type TChatConversation =
  | Omit<
      IChatConversation<
        'acp',
        {
          workspace?: string;
          backend: string;
          cli_path?: string;
          custom_workspace?: boolean;
          agent_name?: string;
          custom_agent_id?: string; // UUID for identifying specific custom agent
          preset_context?: string; // 智能助手的预设规则/提示词 / Preset context from smart assistant
          /** Skills snapshot for this conversation — authoritative list, written
           * once at creation. Join with `GET /api/skills` for descriptions. */
          skills?: string[];
          /** MCP server id snapshot chosen when the conversation was created. */
          mcp_server_ids?: string[];
          /** MCP server name snapshot chosen when the conversation was created. */
          mcp_servers?: string[];
          /** Conversation-scoped MCP status snapshot shown in the sendbox menu. */
          mcp_statuses?: IConversationMcpStatus[];
          /** Session-only MCP server snapshot persisted at creation time. */
          session_mcp_servers?: ISessionMcpServer[];
          /** 预设助手 ID，用于在会话面板显示助手名称和头像 / Preset assistant ID for displaying name and avatar in conversation panel */
          preset_assistant_id?: string;
          /** 是否置顶会话 / Whether this conversation is pinned */
          pinned?: boolean;
          /** 置顶时间戳（毫秒）/ Pin timestamp in milliseconds */
          pinned_at?: number;
          /** ACP 后端的 session UUID，用于会话恢复 / ACP backend session UUID for session resume */
          acp_session_id?: string;
          /** Conversation ID that owns the ACP session / 拥有该 ACP session 的会话 ID */
          acp_session_conversation_id?: string;
          /** ACP session 最后更新时间 / Last update time of ACP session */
          acp_session_updated_at?: number;
          /** Last context usage from usage_update */
          last_token_usage?: TokenUsageData;
          /** Context window capacity from usage_update */
          last_context_limit?: number;
          /** Persisted session mode for resume support / 持久化的会话模式，用于恢复 */
          session_mode?: string;
          /** Persisted model ID for resume support / 持久化的模型 ID，用于恢复 */
          current_model_id?: string;
          /** Cached config options from ACP backend / 缓存的 ACP 配置选项 */
          cached_config_options?: import('@/common/types/platform/acpTypes').AcpSessionConfigOption[];
          /** Pending config option selections from Guid page / Guid 页面待应用的配置选项 */
          pending_config_options?: Record<string, string>;
          /** Legacy marker for pre-provider-probe health-check conversations */
          is_health_check?: boolean;
          /** Cron job ID that spawned this conversation */
          cron_job_id?: string;
        }
      >,
      'model'
    >
  | Omit<
      IChatConversation<
        'codex',
        {
          workspace?: string;
          cli_path?: string;
          custom_workspace?: boolean;
          sandboxMode?: 'read-only' | 'workspace-write' | 'danger-full-access'; // Codex sandbox permission mode
          preset_context?: string; // 智能助手的预设规则/提示词 / Preset context from smart assistant
          /** Skills snapshot for this conversation — authoritative list, written
           * once at creation. Join with `GET /api/skills` for descriptions. */
          skills?: string[];
          /** 预设助手 ID，用于在会话面板显示助手名称和头像 / Preset assistant ID for displaying name and avatar in conversation panel */
          preset_assistant_id?: string;
          /** 是否置顶会话 / Whether this conversation is pinned */
          pinned?: boolean;
          /** 置顶时间戳（毫秒）/ Pin timestamp in milliseconds */
          pinned_at?: number;
          /** Persisted session mode for resume support / 持久化的会话模式，用于恢复 */
          session_mode?: string;
          /** User-selected Codex model from Guid page / 用户在引导页选择的 Codex 模型 */
          codexModel?: string;
          /** Legacy marker for pre-provider-probe health-check conversations */
          is_health_check?: boolean;
          /** Cron job ID that spawned this conversation */
          cron_job_id?: string;
        }
      >,
      'model'
    >
  | Omit<
      IChatConversation<
        'openclaw-gateway',
        {
          workspace?: string;
          backend?: string;
          agent_name?: string;
          custom_workspace?: boolean;
          /** Gateway configuration */
          gateway?: {
            host?: string;
            port?: number;
            token?: string;
            password?: string;
            useExternalGateway?: boolean;
            cli_path?: string;
          };
          /** Session key for resume */
          sessionKey?: string;
          /** Runtime validation snapshot used for post-switch strong checks */
          runtimeValidation?: {
            expectedWorkspace?: string;
            expectedBackend?: string;
            expectedAgentName?: string;
            expectedCliPath?: string;
            expectedModel?: string;
            expectedIdentityHash?: string | null;
            switchedAt?: number;
          };
          /** Skills snapshot for this conversation — authoritative list, written
           * once at creation. Join with `GET /api/skills` for descriptions. */
          skills?: string[];
          /** 预设助手 ID / Preset assistant ID */
          preset_assistant_id?: string;
          /** 是否置顶会话 / Whether this conversation is pinned */
          pinned?: boolean;
          /** 置顶时间戳（毫秒）/ Pin timestamp in milliseconds */
          pinned_at?: number;
          /** Legacy marker for pre-provider-probe health-check conversations */
          is_health_check?: boolean;
          /** Cron job ID that spawned this conversation */
          cron_job_id?: string;
        }
      >,
      'model'
    >
  // Legacy Gemini conversations. Kept solely so that the renderer can
  // open historical rows with type='gemini' (message history is served
  // by the shared messages table). The backend factory rejects any
  // attempt to resume this conversation — see
  // TomnyCore/crates/tomny-common/src/enums.rs and factory.rs.
  // Every field is optional because legacy rows shape-varies across
  // several older Gemini-runtime versions.
  | Omit<
      IChatConversation<
        'gemini',
        {
          workspace?: string;
          custom_workspace?: boolean;
          agent_name?: string;
          preset_assistant_id?: string;
          pinned?: boolean;
          pinned_at?: number;
          /** Legacy marker for pre-provider-probe health-check conversations */
          is_health_check?: boolean;
          cron_job_id?: string;
          // Other legacy-only keys (session_mode, preset_rules, etc.)
          // deliberately omitted — they're not read by the renderer.
        }
      >,
      'model'
    >
  | Omit<
      IChatConversation<
        'nanobot',
        {
          workspace?: string;
          custom_workspace?: boolean;
          /** Skills snapshot for this conversation — authoritative list, written
           * once at creation. Join with `GET /api/skills` for descriptions. */
          skills?: string[];
          /** 预设助手 ID / Preset assistant ID */
          preset_assistant_id?: string;
          /** 是否置顶会话 / Whether this conversation is pinned */
          pinned?: boolean;
          /** 置顶时间戳（毫秒）/ Pin timestamp in milliseconds */
          pinned_at?: number;
          /** Legacy marker for pre-provider-probe health-check conversations */
          is_health_check?: boolean;
          /** Cron job ID that spawned this conversation */
          cron_job_id?: string;
        }
      >,
      'model'
    >
  | Omit<
      IChatConversation<
        'remote',
        {
          workspace?: string;
          custom_workspace?: boolean;
          /** Remote agent config ID (FK to remote_agents table) */
          remoteAgentId: string;
          /** Remote session key for resume */
          sessionKey?: string;
          /** Skills snapshot for this conversation — authoritative list, written
           * once at creation. Join with `GET /api/skills` for descriptions. */
          skills?: string[];
          /** Preset assistant ID */
          preset_assistant_id?: string;
          /** Whether this conversation is pinned */
          pinned?: boolean;
          /** Pin timestamp in milliseconds */
          pinned_at?: number;
          /** Legacy marker for pre-provider-probe health-check conversations */
          is_health_check?: boolean;
          /** Cron job ID that spawned this conversation */
          cron_job_id?: string;
        }
      >,
      'model'
    >
  | IChatConversation<
      'tomnyagentic',
      {
        workspace: string;
        custom_workspace?: boolean;
        proxy?: string;
        /** System rules injected at initialization */
        preset_rules?: string;
        /** Skills snapshot for this conversation — authoritative list, written
         * once at creation. Join with `GET /api/skills` for descriptions. */
        skills?: string[];
        /** MCP server id snapshot chosen when the conversation was created. */
        mcp_server_ids?: string[];
        /** MCP server name snapshot chosen when the conversation was created. */
        mcp_servers?: string[];
        /** Conversation-scoped MCP status snapshot shown in the sendbox menu. */
        mcp_statuses?: IConversationMcpStatus[];
        /** Session-only MCP server snapshot persisted at creation time. */
        session_mcp_servers?: ISessionMcpServer[];
        /** Preset assistant ID */
        preset_assistant_id?: string;
        /** Whether this conversation is pinned */
        pinned?: boolean;
        /** Pin timestamp in milliseconds */
        pinned_at?: number;
        /** Max tokens per response */
        maxTokens?: number;
        /** Max agentic turns */
        maxTurns?: number;
        /** Persisted session mode for resume support */
        session_mode?: string;
        /** Legacy marker for pre-provider-probe health-check conversations */
        is_health_check?: boolean;
        /** Last token usage stats */
        last_token_usage?: TokenUsageData;
        /** Cron job ID that spawned this conversation */
        cron_job_id?: string;
      }
    >;

export type IChatConversationRefer = {
  'chat.history': TChatConversation[];
};

export type ModelType =
  | 'text' // 文本对话
  | 'vision' // 视觉理解
  | 'function_calling' // 工具调用
  | 'image_generation' // 图像生成
  | 'web_search' // 网络搜索
  | 'reasoning' // 推理模型
  | 'embedding' // 嵌入模型
  | 'rerank' // 重排序模型
  | 'excludeFromPrimary'; // 排除：不适合作为主力模型

export type ModelCapability = {
  type: ModelType;
  /**
   * 是否为用户手动选择，如果为true，则表示用户手动选择了该类型，否则表示用户手动禁止了该模型；如果为undefined，则表示使用默认值
   */
  isUserSelected?: boolean;
};

export interface IProvider {
  id: string;
  platform: string;
  name: string;
  base_url: string;
  api_key: string;
    /** Main-derived renderer metadata; never a credential or a writable setting. */
  api_key_count?:number;
  /** Provider credential transport; OAuth tokens remain in the Main-only OAuth vault. */
  auth_type?: 'api-key' | 'oauth';
  models: string[];
  /** Optional per-model effort choices, supplied by a trusted model catalog. */
  model_reasoning_efforts?: Record<string, Router9ReasoningEffort[]>;
  /**
   * 模型能力标签列表。打了标签就是支持，没打就是不支持
   */
  capabilities?: ModelCapability[];
  /**
   * 上下文token限制，可选字段，只在明确知道时填写
   */
  context_limit?: number;
  /**
   * 每个模型的协议覆盖配置。映射模型名称到协议字符串。
   * 仅在 platform 为 'new-api' 时使用。
   * Per-model protocol overrides. Maps model name to protocol string.
   * Only used when platform is 'new-api'.
   * e.g. { "gemini-2.5-pro": "gemini", "claude-sonnet-4": "anthropic", "gpt-4o": "openai" }
   */
  model_protocols?: Record<string, string>;
  /**
   * AWS Bedrock specific configuration
   * Only used when platform is 'bedrock'
   */
  bedrock_config?: {
    auth_method: 'accessKey' | 'profile';
    region: string;
    // For access key method
    access_key_id?: string;
    secret_access_key?: string;
    // For profile method
    profile?: string;
  };
  /**
   * 供应商启用状态，默认为 true
   * Provider enabled state, defaults to true
   */
  enabled?: boolean;
  /**
   * 各个模型的启用状态，默认全部为 true
   * Individual model enabled states, defaults to all true
   */
  model_enabled?: Record<string, boolean>;
  /**
   * 各个模型的健康检测结果（仅用于 UI 显示，不影响启用状态）
   * Model health check results (for UI display only, does not affect enabled state)
   */
  model_health?: Record<
    string,
    {
      status: 'unknown' | 'healthy' | 'unhealthy';
      verification?: 'inference';
      last_check?: number; // 时间戳 / timestamp
      latency?: number; // 延迟时间（毫秒）/ latency in milliseconds
      error?: string; // 错误信息 / error message
    }
  >;
  is_full_url?: boolean;
}

export type TProviderWithModel = Omit<IProvider, 'models'> & {
  use_model: string;
  /** Optional request-level reasoning override for a managed gateway model. */
  reasoning_effort?: Router9ReasoningEffort;
};

// MCP Server Configuration Types
export type McpTransportType = 'stdio' | 'sse' | 'http';

export interface IMcpServerTransportStdio {
  type: 'stdio';
  /** Main-resolved workdir of a source package server; never supplied by renderer. */
  cwd?: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface IMcpServerTransportSSE {
  type: 'sse';
  url: string;
  headers?: Record<string, string>;
}

export interface IMcpServerTransportHTTP {
  type: 'http';
  url: string;
  headers?: Record<string, string>;
}

export interface IMcpServerTransportStreamableHTTP {
  type: 'streamable_http';
  url: string;
  headers?: Record<string, string>;
}

export type IMcpServerTransport =
  | IMcpServerTransportStdio
  | IMcpServerTransportSSE
  | IMcpServerTransportHTTP
  | IMcpServerTransportStreamableHTTP;

export interface IMcpServer {
  id: string;
  name: string;
  description?: string;
  enabled: boolean; // 是否默认启用（新会话默认勾选）
  transport: IMcpServerTransport;
  tools?: IMcpTool[];
  last_test_status?: 'connected' | 'disconnected' | 'error' | 'testing'; // 最近一次检测结果
  /** Timestamp of the most recent native MCP connection test. */
  last_test_at?: number;
  /** Bounded diagnostic from the most recent failed native MCP connection test. */
  last_test_error?: string;
  last_connected?: number;
  created_at: number;
  updated_at: number;
  original_json: string; // 存储原始JSON配置，用于编辑时的准确显示
  /** Built-in MCP server managed by Tomny (hide edit/delete in UI) */
  builtin?: boolean;
  /** Read-only provenance for an extension-contributed MCP server. */
  extension?: {
    name: string;
    displayName?: string;
    version?: string;
    /** Scope of a declared plugin's internal connector. */
    pluginScope?: string;
  };
}

export type ISessionMcpServer = Pick<IMcpServer, 'id' | 'name' | 'transport'>;

export type IConversationMcpStatusKind = 'loaded' | 'failed' | 'unsupported';

export interface IConversationMcpStatus {
  id: string;
  name: string;
  status: IConversationMcpStatusKind;
  reason?: string;
}

/** Stable ID for the built-in image generation MCP server */
export const BUILTIN_IMAGE_GEN_ID = 'builtin-image-gen';
export const BUILTIN_IMAGE_GEN_NAME = 'tomny-image-generation';
export const BUILTIN_IMAGE_GEN_LEGACY_NAMES = [
  'tomny-image-generation',
  'Tomny Image Generation',
  'Tomny Image Generation',
  BUILTIN_IMAGE_GEN_ID,
] as const;

export interface IMcpTool {
  name: string;
  description?: string;
  input_schema?: unknown;
  _meta?: Record<string, unknown>;
}

/**
 * CSS 主题配置接口 / CSS Theme configuration interface
 * 用于存储用户自定义的 CSS 皮肤 / Used to store user-defined CSS skins
 */
export interface CssThemeRevision {
  id: string;
  name: string;
  css: string;
  cover?: string;
  savedAt: number;
}

export interface ICssTheme {
  revisions?: CssThemeRevision[];
  id: string; // 唯一标识 / Unique identifier
  name: string; // 主题名称 / Theme name
  cover?: string; // 封面图片 base64 或 URL / Cover image base64 or URL
  css: string; // CSS 样式代码 / CSS style code
  is_preset?: boolean; // 是否为预设主题 / Whether it's a preset theme
  created_at: number; // 创建时间 / Creation time
  updated_at: number; // 更新时间 / Update time
}
