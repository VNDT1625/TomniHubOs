/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IProvider, TProviderWithModel } from '@/common/config/storage';
import { ROUTER9_REASONING_EFFORTS, TOMNI_GATEWAY_PROVIDER_ID, type Router9ReasoningEffort } from '@/common/router9';
import { hasSpecificModelCapability } from '@/renderer/utils/model/modelCapabilities';

/**
 * Cache for provider available models to avoid repeated computation.
 */
const available_modelsCache = new Map<string, string[]>();

/**
 * Get all available primary models for a provider (with cache).
 * Filters out disabled models based on model_enabled state.
 * @param provider - Provider configuration
 * @returns Array of available primary model names
 */
export const getAvailableModels = (provider: IProvider): string[] => {
  // 包含 model_enabled 状态到缓存 key 中
  const model_enabledKey = provider.model_enabled ? JSON.stringify(provider.model_enabled) : 'all-enabled';
  const cacheKey = `${provider.id}-${(provider.models || []).join(',')}-${model_enabledKey}`;

  if (available_modelsCache.has(cacheKey)) {
    return available_modelsCache.get(cacheKey)!;
  }

  const result: string[] = [];
  for (const modelName of provider.models || []) {
    // 检查模型是否被禁用（默认为启用）
    const isModelEnabled = provider.model_enabled?.[modelName] !== false;
    if (!isModelEnabled) continue;

    const functionCalling = hasSpecificModelCapability(provider, modelName, 'function_calling');
    const excluded = hasSpecificModelCapability(provider, modelName, 'excludeFromPrimary');

    if ((functionCalling === true || functionCalling === undefined) && excluded !== true) {
      result.push(modelName);
    }
  }

  available_modelsCache.set(cacheKey, result);
  return result;
};

/**
 * Check if a provider has any available primary conversation models (efficient version).
 * @param provider - Provider configuration
 * @returns true if the provider has available models
 */
export const hasAvailableModels = (provider: IProvider): boolean => {
  return getAvailableModels(provider).length > 0;
};

/**
 * Effort overrides are model-specific, not a universal Gateway feature.
 * Explicit catalog metadata takes priority; unknown model IDs retain Auto.
 */
export const getGuidReasoningEfforts = (
  model?: Pick<TProviderWithModel, 'id' | 'use_model' | 'model_reasoning_efforts'>
): Router9ReasoningEffort[] => {
  if (!model || model.id !== TOMNI_GATEWAY_PROVIDER_ID || model.use_model === 'auto') return [];

  const advertised = model.model_reasoning_efforts?.[model.use_model];
  if (advertised !== undefined) {
    return ROUTER9_REASONING_EFFORTS.filter((effort) => advertised.includes(effort));
  }

    // Conservative model-family defaults. Exact provider catalog levels take precedence.
  // Claude Sonnet 4.6 supports low/medium/high/max on Anthropic's API; xhigh is
  // intentionally excluded. The Gateway's virtual model suffix carries overrides.
  const name = model.use_model.split('/').at(-1)?.replace(/\([^)]*\)$/, '').toLowerCase() ?? '';
  if (/^(?:o1|o3|o4-mini)(?:$|[-.])/.test(name)) return ['low', 'medium', 'high'];
    if (/^gpt-5(?:$|[-.])/.test(name)) return ['low', 'medium', 'high'];
  if (/^claude-sonnet-4[-.]6(?:$|[-.])/.test(name)) return ['low', 'medium', 'high', 'max'];
  return [];
};
