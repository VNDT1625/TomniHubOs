/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  DEFAULT_EGRESS_POLICY,
  SECURITY_EGRESS_ALLOWED_DOMAINS_KEY,
  SECURITY_EGRESS_STRICT_KEY,
  SECURITY_SECRET_MASKING_KEY,
  SECURITY_YOLO_MODE_KEY,
  resolveEgressPolicy,
  type EgressPolicy,
} from '@/common/security/egressPolicy';

export type EgressPolicyConfigGetter = (key: string) => Promise<unknown>;

/**
 * Main-side reader for the user egress policy. The config getter is injected
 * (the bridge passes ProcessConfig.get) so this module stays testable and
 * free of storage imports. Any read failure resolves to the safe default:
 * strict egress on, secret masking on, YOLO off.
 */
export const createEgressPolicyReader = (
  get: EgressPolicyConfigGetter
): (() => Promise<EgressPolicy>) => {
  return async (): Promise<EgressPolicy> => {
    try {
      const [egressStrict, egressAllowedDomains, secretMasking, yoloMode] = await Promise.all([
        get(SECURITY_EGRESS_STRICT_KEY),
        get(SECURITY_EGRESS_ALLOWED_DOMAINS_KEY),
        get(SECURITY_SECRET_MASKING_KEY),
        get(SECURITY_YOLO_MODE_KEY),
      ]);
      return resolveEgressPolicy({ egressStrict, egressAllowedDomains, secretMasking, yoloMode });
    } catch {
      return DEFAULT_EGRESS_POLICY;
    }
  };
};

export type EgressPolicySource = EgressPolicy | Partial<EgressPolicy> | (() => Promise<EgressPolicy> | EgressPolicy);

/** Resolve a guard's policy option (value or reader) to a validated policy. */
export const resolveEgressPolicySource = async (source: EgressPolicySource): Promise<EgressPolicy> => {
  try {
    const value = typeof source === 'function' ? await source() : source;
    return resolveEgressPolicy({
      egressStrict: value.egressStrict,
      egressAllowedDomains: value.egressAllowedDomains,
      secretMasking: value.secretMasking,
      yoloMode: value.yoloMode,
    });
  } catch {
    return DEFAULT_EGRESS_POLICY;
  }
};
