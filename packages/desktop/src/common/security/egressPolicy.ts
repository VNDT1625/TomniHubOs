/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Pure egress/security policy shared by the Main-process guards and the
 * renderer settings page. This module never reads storage by itself: callers
 * pass the saved values in, and every non-conforming value falls back to the
 * safe default (strict egress on, secret masking on, YOLO off).
 */

export const SECURITY_EGRESS_STRICT_KEY = 'security.egressStrict' as const;
export const SECURITY_EGRESS_ALLOWED_DOMAINS_KEY = 'security.egressAllowedDomains' as const;
export const SECURITY_SECRET_MASKING_KEY = 'security.secretMasking' as const;
export const SECURITY_YOLO_MODE_KEY = 'security.yoloMode' as const;

export const MAX_EGRESS_ALLOWED_DOMAINS = 64;

/** The static list the settings page used to display before it became editable. */
export const DEFAULT_EGRESS_ALLOWED_DOMAINS: readonly string[] = [
  'api.openai.com',
  'api.anthropic.com',
  'github.com',
  '*.supabase.co',
  '127.0.0.1',
  'localhost',
];

export type EgressPolicy = Readonly<{
  egressStrict: boolean;
  egressAllowedDomains: readonly string[];
  secretMasking: boolean;
  yoloMode: boolean;
}>;

export const DEFAULT_EGRESS_POLICY: EgressPolicy = {
  egressStrict: true,
  egressAllowedDomains: DEFAULT_EGRESS_ALLOWED_DOMAINS,
  secretMasking: true,
  yoloMode: false,
};

const DOMAIN_CHARS = /^[a-z0-9.*-]+$/i;
const LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

/**
 * Normalise one user-supplied domain entry. Accepts a bare host, a
 * `*.domain` wildcard, or a pasted URL (scheme, path and port are stripped).
 * Returns undefined for anything that is not a well-formed host pattern.
 */
export const normalizeEgressDomain = (input: unknown): string | undefined => {
  if (typeof input !== 'string') return undefined;
  let value = input.trim().toLowerCase();
  if (!value) return undefined;
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  value = value.split(/[/?#]/)[0] ?? '';
  if (value.startsWith('[')) {
    // Bracketed IPv6 literal: only the loopback form is meaningful here.
    return value === '[::1]' ? '::1' : undefined;
  }
  const portAt = value.lastIndexOf(':');
  if (portAt > 0) value = value.slice(0, portAt);
  value = value.replace(/\.$/, '');
  if (!value || value.length > 253 || !DOMAIN_CHARS.test(value)) return undefined;

  const wildcard = value.startsWith('*.');
  const host = wildcard ? value.slice(2) : value;
  if (!host || host.includes('*')) return undefined;
  const labels = host.split('.');
  if (labels.some((label) => !LABEL.test(label))) return undefined;
  // A wildcard must anchor on at least a two-label base so `*.com` cannot
  // silently allow every subdomain of a public suffix.
  if (wildcard && labels.length < 2) return undefined;
  return wildcard ? `*.${host}` : host;
};

/**
 * Normalise a saved allowlist: invalid entries are dropped, duplicates are
 * removed keeping first-seen order, and the list is capped. A non-array
 * value (missing or wrong type) falls back to the default list; an explicit
 * array stays authoritative even when it normalises to empty.
 */
export const normalizeEgressAllowedDomains = (input: unknown): string[] => {
  if (!Array.isArray(input)) return [...DEFAULT_EGRESS_ALLOWED_DOMAINS];
  const seen = new Set<string>();
  const domains: string[] = [];
  for (const entry of input) {
    const domain = normalizeEgressDomain(entry);
    if (domain === undefined || seen.has(domain)) continue;
    seen.add(domain);
    domains.push(domain);
    if (domains.length >= MAX_EGRESS_ALLOWED_DOMAINS) break;
  }
  return domains;
};

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

/** Resolve the effective policy from saved values, defaulting safely per field. */
export const resolveEgressPolicy = (saved: {
  egressStrict?: unknown;
  egressAllowedDomains?: unknown;
  secretMasking?: unknown;
  yoloMode?: unknown;
}): EgressPolicy => ({
  egressStrict: isBoolean(saved.egressStrict) ? saved.egressStrict : DEFAULT_EGRESS_POLICY.egressStrict,
  egressAllowedDomains: normalizeEgressAllowedDomains(saved.egressAllowedDomains),
  secretMasking: isBoolean(saved.secretMasking) ? saved.secretMasking : DEFAULT_EGRESS_POLICY.secretMasking,
  yoloMode: isBoolean(saved.yoloMode) ? saved.yoloMode : DEFAULT_EGRESS_POLICY.yoloMode,
});

/** Loopback destinations never leave the device, so they are always allowed. */
export const isLoopbackHost = (host: string): boolean => {
  const value = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return (
    value === 'localhost' ||
    value.endsWith('.localhost') ||
    value === '::1' ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value)
  );
};

/** Extract the host from a URL, origin, or bare host[:port] destination string. */
export const extractEgressHost = (destination: string | undefined): string | undefined => {
  if (typeof destination !== 'string' || !destination.trim()) return undefined;
  const value = destination.trim();
  try {
    const url = new URL(value);
    if (url.hostname) return url.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    // Not a full URL: fall through to bare-host parsing.
  }
  return normalizeEgressDomain(value);
};

/**
 * Exact host match, or a `*.domain` entry matching exactly one subdomain
 * level (`api.example.com` matches `*.example.com`; `a.b.example.com` and
 * `example.com` do not). Loopback hosts always match.
 */
export const isEgressDomainAllowed = (host: string, allowedDomains: readonly string[]): boolean => {
  const value = host.trim().toLowerCase().replace(/\.$/, '');
  if (!value) return false;
  if (isLoopbackHost(value)) return true;
  for (const entry of allowedDomains) {
    if (entry === value) return true;
    if (entry.startsWith('*.')) {
      const base = entry.slice(2);
      if (value.endsWith(`.${base}`)) {
        const label = value.slice(0, value.length - base.length - 1);
        if (label.length > 0 && !label.includes('.')) return true;
      }
    }
  }
  return false;
};

export type EgressDestinationDecision = Readonly<{
  allowed: boolean;
  host?: string;
  reason: 'loopback' | 'allowlisted' | 'not_allowlisted_strict' | 'not_allowlisted_audit' | 'invalid_destination';
}>;

/**
 * Decide one destination against the policy. Strict mode blocks destinations
 * outside the allowlist; non-strict mode lets them through and the caller
 * records the audit reason. An unparseable destination is never allowed.
 */
export const evaluateEgressDestination = (
  destination: string | undefined,
  policy: EgressPolicy
): EgressDestinationDecision => {
  const host = extractEgressHost(destination);
  if (host === undefined) return { allowed: false, reason: 'invalid_destination' };
  if (isLoopbackHost(host)) return { allowed: true, host, reason: 'loopback' };
  if (isEgressDomainAllowed(host, policy.egressAllowedDomains)) return { allowed: true, host, reason: 'allowlisted' };
  return policy.egressStrict
    ? { allowed: false, host, reason: 'not_allowlisted_strict' }
    : { allowed: true, host, reason: 'not_allowlisted_audit' };
};

/**
 * Session mode for a brand-new conversation. A mode the user already chose
 * for the backend (`preferredMode`, then the legacy per-backend YOLO flag)
 * always wins; the global YOLO preference only fills the gap when nothing
 * was chosen, and only with a mode the backend actually offers.
 */
export const resolveNewConversationSessionMode = (input: {
  yoloMode: boolean;
  preferredMode?: string;
  legacyYoloMode?: boolean;
  legacyYoloModeValue?: string;
  fullAutoMode: string;
  availableModes: readonly string[];
}): string | undefined => {
  const available = (mode: string | undefined): mode is string =>
    mode !== undefined && input.availableModes.includes(mode);
  if (available(input.preferredMode)) return input.preferredMode;
  if (input.legacyYoloMode === true && available(input.legacyYoloModeValue)) return input.legacyYoloModeValue;
  if (input.yoloMode && available(input.fullAutoMode)) return input.fullAutoMode;
  return undefined;
};
