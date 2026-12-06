/**
 * Provider/model parsing adapted from open-sse/services/model.js,
 * https://github.com/decolua/9router/tree/5ae63d22847e07042e235b40e1d926b65e509013
 * Copyright (c) 2024-2026 decolua and contributors
 * SPDX-License-Identifier: MIT
 * See vendor/model-gateway-engine/LICENSE.
 *
 * Tomny uses an explicit namespace and opaque provider IDs to avoid confusing
 * provider qualification with actual upstream model IDs containing slashes.
 */
const PREFIX = 'tomny-provider:';

export const formatGatewayModelId = (providerId: string, model: string): string =>
  PREFIX + encodeURIComponent(providerId) + '/' + model;

export const isQualifiedGatewayModelId = (value: string): boolean => value.startsWith(PREFIX);

export const parseGatewayModelId = (value: string): { providerId: string; model: string } | undefined => {
  if (!isQualifiedGatewayModelId(value)) return undefined;
  const payload = value.slice(PREFIX.length);
  const firstSlash = payload.indexOf('/');
  if (firstSlash <= 0 || firstSlash === payload.length - 1) return undefined;
  try {
    const providerId = decodeURIComponent(payload.slice(0, firstSlash));
    const model = payload.slice(firstSlash + 1);
    return providerId.trim() && model.trim() ? { providerId, model } : undefined;
  } catch {
    return undefined;
  }
};
