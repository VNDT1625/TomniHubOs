/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 模型平台配置模块
 * Model Platform Configuration Module
 *
 * 集中管理所有模型平台的配置信息，便于扩展和维护
 * Centralized management of all model platform configurations for extensibility and maintainability
 */

import { resolveBackendAssetUrl } from '@/renderer/utils/platform';
import { isGoogleApisHost } from '@/common/utils/urlValidation';

/** A non-Google OpenAI-style endpoint should not use native Gemini headers and response parsing. */
export const resolvePlatformForEndpoint = (platform: string, endpoint: string): string => {
  if (platform === 'gemini') {
    try {
      const url = new URL(endpoint);
      if (!isGoogleApisHost(endpoint) && /(?:^|\/)v1(?:\/|$)/u.test(url.pathname)) return 'custom';
    } catch {
      // Invalid endpoints are handled by Main.
    }
  }
  return platform;
};

const buildLogoAssetUrl = (path: string): string => {
  return resolveBackendAssetUrl(`/api/assets/logos/${path}`) ?? `/api/assets/logos/${path}`;
};

/**
 * 平台类型
 * Platform type
 */
export type PlatformType =
  | 'gemini'
  | 'gemini-vertex-ai'
  | 'anthropic'
  | 'custom'
  | 'new-api'
  | 'bedrock'
  | 'cline-pass'
  | 'qoder-service'
  | 'qoder-cn-service'
  | 'codebuddy-cn-key'
  | 'codebuddy-intl-key';

/**
 * 模型平台配置接口
 * Model Platform Configuration Interface
 */
export interface PlatformConfig {
  /** 平台名称 / Platform name */
  name: string;
  /** 平台值（用于表单） / Platform value (for form) */
  value: string;
  /** Logo 路径 / Logo path */
  logo: string | null;
  /** 平台标识 / Platform identifier */
  platform: PlatformType;
  /** Base URL（预设供应商使用） / Base URL (for preset providers) */
  base_url?: string;
  /** 国际化 key（可选，用于需要翻译的平台名称） / i18n key (optional, for platform names that need translation) */
  i18nKey?: string;
  /**
   * 当为 true 时，跳过 per-model 协议检测，始终使用 OpenAI 协议。
   * 适用于自带格式转换的网关（如 9Router）。
   * When true, skip per-model protocol detection and always use OpenAI protocol.
   * For gateways that handle format translation internally (e.g. 9Router).
   */
  skipProtocolDetection?: boolean;
}

/**
 * 模型平台选项列表
 * Model Platform options list
 *
 * 顺序：
 * 1. Gemini (官方)
 * 2. Gemini Vertex AI
 * 3. 自定义（需要用户输入 base url）
 * 4+ 预设供应商
 */
export const MODEL_PLATFORMS: PlatformConfig[] = [
  // 自定义选项（需要用户输入 base url）/ Custom option (requires user to input base url)
  { name: 'Custom', value: 'custom', logo: null, platform: 'custom', i18nKey: 'settings.platformCustom' },

  {
    name: 'CodeBuddy CN (API Key · approval required)',
    value: 'CodeBuddy-CN-Key',
    logo: null,
    platform: 'codebuddy-cn-key',
    base_url: 'https://copilot.tencent.com/v2',
  },
  {
    name: 'CodeBuddy International (API Key · approval required)',
    value: 'CodeBuddy-Intl-Key',
    logo: null,
    platform: 'codebuddy-intl-key',
    base_url: 'https://www.codebuddy.ai/v2',
  },
  // Qoder service accounts require an administrator-approved transport, not a guessed URL.
  { name: 'Qoder (Service Account · approved URL)', value: 'Qoder-Service', logo: null, platform: 'qoder-service' },
  {
    name: 'Qoder CN (Service Account · approved URL)',
    value: 'Qoder-CN-Service',
    logo: null,
    platform: 'qoder-cn-service',
  },
  // New API 多模型网关 / New API multi-model gateway
  {
    name: 'New API',
    value: 'new-api',
    logo: buildLogoAssetUrl('ai-cloud/newapi.svg'),
    platform: 'new-api',
    i18nKey: 'settings.platformNewApi',
  },

  // 官方 Gemini 平台
  {
    name: 'Gemini',
    value: 'gemini',
    logo: buildLogoAssetUrl('ai-major/gemini.svg'),
    platform: 'gemini',
    base_url: 'https://generativelanguage.googleapis.com',
  },
  {
    name: 'Gemini (Vertex AI)',
    value: 'gemini-vertex-ai',
    logo: buildLogoAssetUrl('ai-major/gemini.svg'),
    platform: 'gemini-vertex-ai',
  },

  // 预设供应商（按字母顺序排列）
  {
    name: 'OpenAI',
    value: 'OpenAI',
    logo: buildLogoAssetUrl('ai-major/openai.svg'),
    platform: 'custom',
    base_url: 'https://api.openai.com/v1',
  },
  {
    name: 'Anthropic',
    value: 'Anthropic',
    logo: buildLogoAssetUrl('ai-major/anthropic.svg'),
    platform: 'anthropic',
    base_url: 'https://api.anthropic.com',
  },
  {
    name: 'AWS Bedrock',
    value: 'AWS-Bedrock',
    logo: buildLogoAssetUrl('ai-cloud/bedrock.svg'),
    platform: 'bedrock',
    i18nKey: 'settings.platformBedrock',
  },
  {
    name: 'DeepSeek',
    value: 'DeepSeek',
    logo: buildLogoAssetUrl('ai-major/deepseek.svg'),
    platform: 'custom',
    base_url: 'https://api.deepseek.com/v1',
  },
  {
    name: 'MiniMax',
    value: 'MiniMax',
    logo: buildLogoAssetUrl('ai-china/minimax.png'),
    platform: 'custom',
    base_url: 'https://api.minimaxi.com/v1',
  },
  {
    name: 'MiniMax Global (API Key)',
    value: 'MiniMax-Global',
    logo: buildLogoAssetUrl('ai-china/minimax.png'),
    platform: 'custom',
    base_url: 'https://api.minimax.io/v1',
  },
  {
    name: 'Novita',
    value: 'Novita',
    logo: buildLogoAssetUrl('ai-cloud/novita.svg'),
    platform: 'custom',
    base_url: 'https://api.novita.ai/openai/v1',
  },
  {
    name: 'OpenRouter',
    value: 'OpenRouter',
    logo: buildLogoAssetUrl('ai-cloud/openrouter.svg'),
    platform: 'custom',
    base_url: 'https://openrouter.ai/api/v1',
  },
  {
    name: 'OpenCode Zen (API Key)',
    value: 'OpenCode-Zen',
    logo: null,
    platform: 'custom',
    base_url: 'https://opencode.ai/zen/v1',
  },
  {
    name: 'ClinePass (API Key)',
    value: 'ClinePass-API',
    logo: null,
    platform: 'cline-pass',
    base_url: 'https://api.cline.bot/api/v1',
  },
  { name: 'iFlow (API Key)', value: 'iFlow-API', logo: null, platform: 'custom', base_url: 'https://apis.iflow.cn/v1' },
  {
    name: 'Kimchi Inference (API Key)',
    value: 'Kimchi-API',
    logo: null,
    platform: 'custom',
    base_url: 'https://llm.kimchi.dev/openai/v1',
  },
  {
    name: 'Z.ai Coding Plan (API Key)',
    value: 'ZAI-Coding-Plan',
    logo: null,
    platform: 'custom',
    base_url: 'https://api.z.ai/api/coding/paas/v4',
  },
  {
    name: 'GLM Coding Plan CN (API Key)',
    value: 'GLM-Coding-Plan-CN',
    logo: null,
    platform: 'custom',
    base_url: 'https://open.bigmodel.cn/api/coding/paas/v4',
  },
  {
    name: 'OpenCode Go (API Key)',
    value: 'OpenCode-Go',
    logo: null,
    platform: 'custom',
    base_url: 'https://opencode.ai/inference/go/openai/v1',
  },
  {
    name: 'Cline (API Key)',
    value: 'Cline-API',
    logo: null,
    platform: 'custom',
    base_url: 'https://api.cline.bot/api/v1',
  },
  {
    name: 'Kimi Code Global (Coding API Key)',
    value: 'Kimi-Code-Global',
    logo: buildLogoAssetUrl('ai-china/kimi.svg'),
    platform: 'custom',
    base_url: 'https://api.kimi.ai/coding/v1',
  },
  {
    name: 'Kimi Code CN (Coding API Key)',
    value: 'Kimi-Code-CN',
    logo: buildLogoAssetUrl('ai-china/kimi.svg'),
    platform: 'custom',
    base_url: 'https://api.kimi.com/coding/v1',
  },
  {
    name: 'Nous Portal (API Key)',
    value: 'Nous-Portal',
    logo: null,
    platform: 'custom',
    base_url: 'https://inference-api.nousresearch.com/v1',
  },
  {
    name: 'Meta Model API (API Key)',
    value: 'Meta-Model-API',
    logo: null,
    platform: 'custom',
    base_url: 'https://api.meta.ai/v1',
  },
  {
    name: 'Xiaomi MiMo (API Key)',
    value: 'Xiaomi-MiMo',
    logo: null,
    platform: 'custom',
    base_url: 'https://api.xiaomimimo.com/v1',
  },
  {
    name: 'Kilo Gateway (API Key)',
    value: 'Kilo-Gateway',
    logo: null,
    platform: 'custom',
    base_url: 'https://ai-gateway.kilo.ai/api/v1',
  },
  {
    name: 'Dashscope',
    value: 'Dashscope',
    logo: buildLogoAssetUrl('ai-china/qwen.svg'),
    platform: 'custom',
    base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  },
  {
    name: 'Dashscope Coding Plan',
    value: 'Dashscope-Coding',
    logo: buildLogoAssetUrl('ai-china/qwen.svg'),
    platform: 'custom',
    base_url: 'https://coding.dashscope.aliyuncs.com/v1',
  },
  {
    name: 'SiliconFlow-CN',
    value: 'SiliconFlow-CN',
    logo: buildLogoAssetUrl('ai-cloud/siliconflow.png'),
    platform: 'custom',
    base_url: 'https://api.siliconflow.cn/v1',
  },
  {
    name: 'SiliconFlow',
    value: 'SiliconFlow',
    logo: buildLogoAssetUrl('ai-cloud/siliconflow.png'),
    platform: 'custom',
    base_url: 'https://api.siliconflow.com/v1',
  },
  {
    name: 'Zhipu',
    value: 'Zhipu',
    logo: buildLogoAssetUrl('ai-china/zhipu.svg'),
    platform: 'custom',
    base_url: 'https://open.bigmodel.cn/api/paas/v4',
  },
  {
    name: 'Moonshot (China)',
    value: 'Moonshot',
    logo: buildLogoAssetUrl('ai-china/kimi.svg'),
    platform: 'custom',
    base_url: 'https://api.moonshot.cn/v1',
  },
  {
    name: 'Moonshot (Global)',
    value: 'Moonshot-Global',
    logo: buildLogoAssetUrl('ai-china/kimi.svg'),
    platform: 'custom',
    base_url: 'https://api.moonshot.ai/v1',
  },
  {
    name: 'xAI',
    value: 'xAI',
    logo: buildLogoAssetUrl('ai-major/xai.svg'),
    platform: 'custom',
    base_url: 'https://api.x.ai/v1',
  },
  {
    name: 'Ark',
    value: 'Ark',
    logo: buildLogoAssetUrl('ai-china/volcengine.svg'),
    platform: 'custom',
    base_url: 'https://ark.cn-beijing.volces.com/api/v3',
  },
  {
    name: 'Qianfan',
    value: 'Qianfan',
    logo: buildLogoAssetUrl('ai-china/baidu.svg'),
    platform: 'custom',
    base_url: 'https://qianfan.baidubce.com/v2',
  },
  {
    name: 'Hunyuan',
    value: 'Hunyuan',
    logo: buildLogoAssetUrl('ai-china/tencent.svg'),
    platform: 'custom',
    base_url: 'https://api.hunyuan.cloud.tencent.com/v1',
  },
  {
    name: 'Lingyi',
    value: 'Lingyi',
    logo: buildLogoAssetUrl('ai-china/lingyiwanwu.svg'),
    platform: 'custom',
    base_url: 'https://api.lingyiwanwu.com/v1',
  },
  {
    name: 'Poe',
    value: 'Poe',
    logo: buildLogoAssetUrl('ai-cloud/poe.svg'),
    platform: 'custom',
    base_url: 'https://api.poe.com/v1',
  },
  {
    name: 'PPIO',
    value: 'PPIO',
    logo: buildLogoAssetUrl('ai-cloud/ppio.svg'),
    platform: 'custom',
    base_url: 'https://api.ppinfra.com/v3/openai',
  },
  {
    name: 'ModelScope',
    value: 'ModelScope',
    logo: buildLogoAssetUrl('ai-cloud/modelscope.svg'),
    platform: 'custom',
    base_url: 'https://api-inference.modelscope.cn/v1',
  },
  {
    name: 'InfiniAI',
    value: 'InfiniAI',
    logo: buildLogoAssetUrl('ai-cloud/infiniai.svg'),
    platform: 'custom',
    base_url: 'https://cloud.infini-ai.com/maas/v1',
  },
  {
    name: 'Ctyun',
    value: 'Ctyun',
    logo: buildLogoAssetUrl('ai-cloud/ctyun.svg'),
    platform: 'custom',
    base_url: 'https://wishub-x1.ctyun.cn/v1',
  },
  {
    name: 'StepFun',
    value: 'StepFun',
    logo: buildLogoAssetUrl('ai-china/stepfun.svg'),
    platform: 'custom',
    base_url: 'https://api.stepfun.com/v1',
  },
];

/**
 * New API 协议选项
 * New API protocol options for per-model protocol configuration
 */
export const NEW_API_PROTOCOL_OPTIONS = [
  { label: 'OpenAI', value: 'openai' },
  { label: 'Gemini', value: 'gemini' },
  { label: 'Anthropic', value: 'anthropic' },
];

/**
 * 根据模型名称自动推断 New API 协议类型
 * Auto-detect New API protocol type based on model name
 */
export const detectNewApiProtocol = (modelName: string): string => {
  const name = modelName.toLowerCase();
  // Match claude/anthropic models regardless of provider prefix (e.g. freemodel/claude-opus-4-8)
  if (name.startsWith('claude') || name.startsWith('anthropic') || name.includes('/claude') || name.includes('-claude'))
    return 'anthropic';
  if (name.startsWith('gemini') || name.startsWith('models/gemini')) return 'gemini';
  // Default to openai (covers gpt, deepseek, qwen, o1, o3, etc.)
  return 'openai';
};

// ============ 工具函数 / Utility Functions ============

/**
 * 根据 value 获取平台配置
 * Get platform config by value
 */
export const getPlatformByValue = (value: string): PlatformConfig | undefined => {
  return MODEL_PLATFORMS.find((p) => p.value === value);
};

/**
 * 获取所有预设供应商（有 base_url 的）
 * Get all preset providers (with base_url)
 */
export const getPresetProviders = (): PlatformConfig[] => {
  return MODEL_PLATFORMS.filter((p) => p.base_url);
};

export const getProviderLogo = ({
  name,
  base_url,
  platform,
}: {
  name?: string;
  base_url?: string;
  platform?: string;
}): string | null => {
  if (!name && !base_url && !platform) return null;

  if (platform) {
    const byPlatform = MODEL_PLATFORMS.find((item) => item.platform === platform && item.logo);
    if (byPlatform?.logo) return byPlatform.logo;
  }

  if (name) {
    const byName = MODEL_PLATFORMS.find((item) => item.name === name && item.logo);
    if (byName?.logo) return byName.logo;

    const lowerName = name.toLowerCase();
    const byLowerName = MODEL_PLATFORMS.find((item) => item.name.toLowerCase() === lowerName && item.logo);
    if (byLowerName?.logo) return byLowerName.logo;
  }

  if (base_url) {
    const byUrl = MODEL_PLATFORMS.find((item) => {
      if (!item.base_url || !item.logo) return false;
      try {
        return base_url.includes(new URL(item.base_url).hostname);
      } catch {
        return false;
      }
    });
    if (byUrl?.logo) return byUrl.logo;
  }

  return null;
};

/**
 * 获取官方 Gemini 平台
 * Get official Gemini platforms
 */
export const getGeminiPlatforms = (): PlatformConfig[] => {
  return MODEL_PLATFORMS.filter((p) => p.platform === 'gemini' || p.platform === 'gemini-vertex-ai');
};

/**
 * 检查平台是否为 Gemini 类型
 * Check if platform is Gemini type
 */
export const isGeminiPlatform = (platform: PlatformType): boolean => {
  return platform === 'gemini' || platform === 'gemini-vertex-ai';
};

/**
 * 检查是否为自定义选项（无预设 base_url）
 * Check if it's custom option (no preset base_url)
 */
export const isCustomOption = (value: string): boolean => {
  const platform = getPlatformByValue(value);
  return (value === 'custom' || value === 'Qoder-Service' || value === 'Qoder-CN-Service') && !platform?.base_url;
};

// Re-export from common for renderer convenience
export { isNewApiPlatform } from '@/common/utils/platformConstants';

/**
 * 根据名称搜索平台（不区分大小写）
 * Search platforms by name (case-insensitive)
 */
export const searchPlatformsByName = (keyword: string): PlatformConfig[] => {
  const lowerKeyword = keyword.toLowerCase();
  return MODEL_PLATFORMS.filter((p) => p.name.toLowerCase().includes(lowerKeyword));
};

/**
 * Suggested models per platform or general fallback for custom/proxy endpoints.
 */
export const getSuggestedModelsForPlatform = (platformValue?: string): Array<{ label: string; value: string }> => {
  const normalized = (platformValue ?? '').toLowerCase();

  if (normalized === 'gemini' || normalized === 'gemini-vertex-ai') {
    return [
      { label: 'gemini-2.5-flash', value: 'gemini-2.5-flash' },
      { label: 'gemini-2.5-pro', value: 'gemini-2.5-pro' },
      { label: 'gemini-2.0-flash', value: 'gemini-2.0-flash' },
      { label: 'gemini-2.0-flash-lite', value: 'gemini-2.0-flash-lite' },
      { label: 'gemini-1.5-pro', value: 'gemini-1.5-pro' },
      { label: 'gemini-1.5-flash', value: 'gemini-1.5-flash' },
    ];
  }

  if (normalized === 'anthropic') {
    return [
      { label: 'claude-3-7-sonnet', value: 'claude-3-7-sonnet' },
      { label: 'claude-3-5-sonnet', value: 'claude-3-5-sonnet' },
      { label: 'claude-3-5-haiku', value: 'claude-3-5-haiku' },
      { label: 'claude-3-opus', value: 'claude-3-opus' },
    ];
  }

  if (normalized === 'openai') {
    return [
      { label: 'gpt-4o', value: 'gpt-4o' },
      { label: 'gpt-4o-mini', value: 'gpt-4o-mini' },
      { label: 'o3-mini', value: 'o3-mini' },
      { label: 'o1', value: 'o1' },
      { label: 'o1-mini', value: 'o1-mini' },
      { label: 'gpt-4-turbo', value: 'gpt-4-turbo' },
    ];
  }

  if (normalized === 'deepseek') {
    return [
      { label: 'deepseek-chat', value: 'deepseek-chat' },
      { label: 'deepseek-reasoner', value: 'deepseek-reasoner' },
    ];
  }

  // Custom, New API, 9Router, local proxy, and other platforms:
  return [
    { label: 'ag/gemini-3.8-flash-medium (Codex / Proxy)', value: 'ag/gemini-3.8-flash-medium' },
    { label: 'gemini-2.5-flash', value: 'gemini-2.5-flash' },
    { label: 'gemini-2.5-pro', value: 'gemini-2.5-pro' },
    { label: 'gemini-2.0-flash', value: 'gemini-2.0-flash' },
    { label: 'gpt-4o', value: 'gpt-4o' },
    { label: 'gpt-4o-mini', value: 'gpt-4o-mini' },
    { label: 'claude-3-7-sonnet', value: 'claude-3-7-sonnet' },
    { label: 'claude-3-5-sonnet', value: 'claude-3-5-sonnet' },
    { label: 'deepseek-chat', value: 'deepseek-chat' },
    { label: 'deepseek-reasoner', value: 'deepseek-reasoner' },
    { label: 'o3-mini', value: 'o3-mini' },
    { label: 'qwen-2.5-coder-32b', value: 'qwen-2.5-coder-32b' },
  ];
};
