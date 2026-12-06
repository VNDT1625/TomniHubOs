/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Shared Node-safe runtime for the Omni External MCP Gateway.
 *
 * The Electron app and standalone rescue sidecar both call this module so they
 * bind the same `/ide/mcp` host, auth gate, OAuth handler, session guard, tool
 * permissions, debug bridge, and public tunnel behavior. App/rescue adapters
 * provide persistence and IDE deps; this runtime owns only live process state.
 *
 * Process boundary: Main-process / standalone Node.js. No DOM APIs.
 */

import { randomBytes } from 'node:crypto';
import type { IdeServerDeps } from '@package-apps/ide/process/mcp/ideServer';
import { buildOmniIdeServer } from './omniGatewayProfile';
import type { OmniBlenderBridge } from './omniBlenderTools';
import type { OmniStorageBridge } from './omniStorageTools';
import type { OmniCapabilityBridge } from './omniCapabilityTools';
import { closeOmniWorkflowContexts } from './omniWorkflowBridge';
import { publishOmniSessionMonitor } from './omniSessionMonitor';
import { createOmniGatewayState, type OmniGatewayState, type OmniSession } from './omniGatewayState';

// Private server-owned binding: a client name or supplied session ID is not an OAuth identity.
const oauthPrincipals = new WeakMap<OmniSession, string>();
const sessionScopeKeys = new WeakMap<OmniSession, string>();
export const getVerifiedDesktopClientId = (session: OmniSession): string | undefined => oauthPrincipals.get(session);
export const scopeGatewaySessionState = (
  state: OmniGatewayState,
  oauthClientId?: string,
  scopeKey = oauthClientId ? 'oauth:' + oauthClientId : 'shared'
): OmniGatewayState => ({
  ...state,
  issueSession: (input) => {
    const session = state.issueSession(input);
    sessionScopeKeys.set(session, scopeKey);
    if (oauthClientId) oauthPrincipals.set(session, oauthClientId);
    return session;
  },
  getSession: (id) => {
    const session = state.getSession(id);
    return session && sessionScopeKeys.get(session) === scopeKey ? session : undefined;
  },
});
import { startOmniGatewayHost, type OmniGatewayHost, type StartOmniGatewayHostInput } from './omniGatewayHost';
import {
  createOmniGatewayTokenStore,
  OMNI_EXTERNAL_TOKEN_DEFAULT_TTL_MS,
  type ExternalToken,
  type OmniGatewayTokenStore,
} from './omniGatewayExternalToken';
import { createOmniDebugBridge } from './omniGatewayDebugBridge';
import { getOmniTunnelUrl, startOmniTunnel, stopOmniTunnel, type StartOmniTunnelResult } from './omniGatewayTunnel';
import { createOmniOAuthHandler, type OmniOAuthHandler } from './auth/omniGatewayOAuth';
import type { OmniOAuthStore } from './auth/omniGatewayOAuthStore';
import { OMNI_DEFAULT_AUTH_MODE, type OmniAuthMode, type OmniToolPermissions } from './auth/authTypes';
import type { OmniSecurityState } from './auth/omniGatewaySecurityStore';
import type { OmniGatewayProgressPhase } from './omniGatewayProgress';

export const OMNI_GATEWAY_DEFAULT_PORT = 47821;
export const OMNI_GATEWAY_DEFAULT_SESSION_TTL_MS = 6 * 60 * 60 * 1000;
export const OMNI_GATEWAY_TOKEN_BYTES = 32;

export type OmniGatewayRuntimeConfig = {
  port: number;
  rootPath?: string;
  allowDangerous: boolean;
  externalMode?: { enabled: boolean };
  remote?: {
    mode: 'quick' | 'setup';
    stableMcpBaseUrl?: string;
    stableWebuiBaseUrl?: string;
  };
};

export type LiveOmniGateway = {
  host: OmniGatewayHost;
  state: OmniGatewayState;
  tokenStore: OmniGatewayTokenStore;
};

export type LiveOmniGatewayExternal = {
  tunnelUrl: string;
  bearerToken: ExternalToken;
};

export type OmniGatewayRuntimeSnapshot = {
  live?: LiveOmniGateway;
  liveExternal?: LiveOmniGatewayExternal;
  lastError?: string;
  authMode: OmniAuthMode;
  toolPermissions: OmniToolPermissions;
};

export type OmniGatewayRuntimeDeps = {
    loadSecurityState: () => Promise<OmniSecurityState>;
  monitorRootPath?: () => string | undefined;
  oauth: () => OmniOAuthStore;
    buildIdeDeps: () => Omit<IdeServerDeps, 'toolGuard'>;
  /** Main-only optional package connector; absent in standalone rescue sidecar. */
    buildBlenderBridge?: () => OmniBlenderBridge;
  buildStorageBridge?: () => OmniStorageBridge;
  buildCapabilityBridge?: () => OmniCapabilityBridge;
  emitProgress?: (
    phase: OmniGatewayProgressPhase,
    detail?: { message?: string; tunnelUrl?: string; error?: string }
  ) => void;
  now?: () => number;
  newToken?: () => string;
  newId?: () => string;
};

export type OmniGatewayRuntime = {
  start: (cfg: OmniGatewayRuntimeConfig, localBearerToken: string) => Promise<void>;
  stop: () => Promise<void>;
  startExternalAccess: () => Promise<LiveOmniGatewayExternal>;
  disableExternalAccess: () => void;
  snapshot: () => OmniGatewayRuntimeSnapshot;
  setAuthMode: (mode: OmniAuthMode) => void;
  setToolPermissions: (permissions: OmniToolPermissions) => void;
};

export const createOmniGatewayRuntime = (deps: OmniGatewayRuntimeDeps): OmniGatewayRuntime => {
  let live: LiveOmniGateway | undefined;
  let liveExternal: LiveOmniGatewayExternal | undefined;
  let oauthHandler: OmniOAuthHandler | undefined;
  let lastError: string | undefined;
  let currentAuthMode: OmniAuthMode = OMNI_DEFAULT_AUTH_MODE;
  let currentToolPermissions: OmniToolPermissions = {};
  let stopMonitor: (() => Promise<void>) | undefined;
    let capabilityBridge: OmniCapabilityBridge | undefined;
  let capabilityAuthEpoch = 0;

  const now = deps.now ?? (() => Date.now());
  const newToken = deps.newToken ?? (() => randomBytes(OMNI_GATEWAY_TOKEN_BYTES).toString('hex'));
  const newId = deps.newId ?? (() => `omni-${randomBytes(12).toString('hex')}`);

  const emitProgress = (
    phase: OmniGatewayProgressPhase,
    detail?: { message?: string; tunnelUrl?: string; error?: string }
  ): void => deps.emitProgress?.(phase, detail);

  const disableExternalAccess = (): void => {
    stopOmniTunnel();
    live?.tokenStore.revokeExternalToken();
    live?.tokenStore.revokeAllDebugTokens();
        liveExternal = undefined;
    capabilityAuthEpoch++;
  };

  const stop = async (): Promise<void> => {
    if (liveExternal) {
      try {
        stopOmniTunnel();
      } catch (error) {
        console.warn('[OmniGateway] Error stopping tunnel:', error);
      }
      liveExternal = undefined;
    }
        const oldCapabilityBridge = capabilityBridge;
    capabilityBridge = undefined;
    await oldCapabilityBridge?.close();
    if (!live) return;
    try {
      await live.host.close();
    } catch (error) {
      console.warn('[OmniGateway] Error while closing host:', error);
    }
    await closeOmniWorkflowContexts(live.state);
    await stopMonitor?.();
    stopMonitor = undefined;
    live = undefined;
    oauthHandler = undefined;
  };

  const startExternalAccess = async (): Promise<LiveOmniGatewayExternal> => {
    if (!live) throw new Error('The local MCP gateway is not running.');

    disableExternalAccess();
    emitProgress('minting-token');
    const bearerToken = live.tokenStore.mintExternalToken(OMNI_EXTERNAL_TOKEN_DEFAULT_TTL_MS);
    const tunnel: StartOmniTunnelResult = await startOmniTunnel(live.host.port, {
      onProgress: (phase, message) => emitProgress(phase, message ? { message } : undefined),
    });
    if (!tunnel.ok) {
      live.tokenStore.revokeExternalToken();
      const reason = 'reason' in tunnel ? tunnel.reason : 'start-failed';
      const rawDetail = 'detail' in tunnel ? tunnel.detail : undefined;
      const detail = rawDetail ? ` ${rawDetail}` : '';
      throw new Error(`Could not start secure Web access (${reason}).${detail}`);
    }

    liveExternal = { tunnelUrl: tunnel.url, bearerToken };
    emitProgress('ready', { tunnelUrl: tunnel.url });
    return liveExternal;
  };

  const start = async (cfg: OmniGatewayRuntimeConfig, localBearerToken: string): Promise<void> => {
    if (!cfg.rootPath) {
      throw new Error('No workspace folder configured. Pick one in External MCP Gateway settings.');
    }

        const previous = live?.host.port === cfg.port ? live : undefined;
    const quickEnabled = cfg.externalMode?.enabled === true && cfg.remote?.mode !== 'setup';
    // Keep the listener bound and the tunnel's identity unchanged across same-port settings changes.
    if (!previous) await stop();
    else if (!quickEnabled || !liveExternal || getOmniTunnelUrl() !== liveExternal.tunnelUrl) disableExternalAccess();

    const securityState = await deps.loadSecurityState();
    const sessionTtlMs = securityState.sessionTtlMs;
    currentAuthMode = securityState.authMode;
    currentToolPermissions = securityState.toolPermissions;

    const state = createOmniGatewayState({ now, newId, sessionTtlMs });
        const tokenStore = previous?.tokenStore ?? createOmniGatewayTokenStore({ now, newToken });
    const ideDeps = deps.buildIdeDeps();
    const oldCapabilityBridge = capabilityBridge;
    capabilityBridge = undefined;
    await oldCapabilityBridge?.close();
    const nextCapabilityBridge = deps.buildCapabilityBridge?.();
    capabilityBridge = nextCapabilityBridge;

        const debugBridge = quickEnabled
      ? createOmniDebugBridge({
          tokenStore,
          state,
          ide: ideDeps.ide,
          rootPath: cfg.rootPath,
          sessionTtlMs,
          getMcpEndpoint: () => (liveExternal ? `${liveExternal.tunnelUrl}/ide/mcp` : undefined),
        })
      : undefined;

        const resolvePublicOrigin = (): string | undefined =>
      (cfg.remote?.mode === 'setup' ? cfg.remote.stableMcpBaseUrl : liveExternal?.tunnelUrl) ??
      process.env.OMNI_PUBLIC_ORIGIN;

    oauthHandler =
            quickEnabled ||
      cfg.remote?.mode === 'setup' ||
      Boolean(cfg.remote?.stableMcpBaseUrl) ||
      currentAuthMode === 'oauth' ||
      currentAuthMode === 'mixed'
        ? createOmniOAuthHandler({
            store: deps.oauth(),
            getPublicOrigin: resolvePublicOrigin,
          })
        : undefined;

        const hostInput: StartOmniGatewayHostInput = {
      port: cfg.port,
      localBearerToken,
      isExternalBearerValid: (presented) => tokenStore.isExternalTokenValid(presented),
      getAuthMode: () => currentAuthMode,
            isOAuthTokenValid: async (presented) => (await deps.oauth().validateAccessToken(presented)) !== undefined,
      resolveOAuthClientId: async (presented) => {
        const validated = await deps.oauth().validateAccessToken(presented);
        return validated && await deps.oauth().getClient(validated.clientId) ? validated.clientId : undefined;
      },
      oauthHandler: oauthHandler ? (req, res) => (oauthHandler as OmniOAuthHandler).tryHandle(req, res) : undefined,
      isOriginAllowed: (origin, req) => {
        try {
          const parsed = new URL(origin);
          const normalizedOrigin = parsed.origin.toLowerCase();

          // 1. If ephemeral quick tunnel is active, match its origin
          if (liveExternal?.tunnelUrl) {
            try {
              if (normalizedOrigin === new URL(liveExternal.tunnelUrl).origin.toLowerCase()) {
                return true;
              }
            } catch {
              // ignore invalid tunnelUrl
            }
          }

          // 1b. If stable MCP base URL is configured in remote setup, match its origin
          if (cfg.remote?.stableMcpBaseUrl) {
            try {
              if (normalizedOrigin === new URL(cfg.remote.stableMcpBaseUrl).origin.toLowerCase()) {
                return true;
              }
            } catch {
              // ignore invalid stableMcpBaseUrl
            }
          }

          // 2. Same-origin match with incoming request Host or X-Forwarded-Host
          if (req) {
            const rawHost = (req.headers['x-forwarded-host'] ?? req.headers['host'] ?? '')
              .toString()
              .split(',')[0]
              .trim()
              .toLowerCase();
            if (rawHost) {
              const hostNameOnly = rawHost.split(':')[0];
              if (parsed.host.toLowerCase() === rawHost || parsed.hostname.toLowerCase() === hostNameOnly) {
                return true;
              }
            }
          }

          // 3. Known domain and subdomains for Omni MCP gateway (e.g. mcp.omni-mcp.xyz, omni-mcp.xyz)
          const hostname = parsed.hostname.toLowerCase();
          if (hostname === 'omni-mcp.xyz' || hostname.endsWith('.omni-mcp.xyz')) {
            return true;
          }

          // 4. Known AI clients (ChatGPT, Claude, Gemini, Cursor)
          const ALLOWED_AI_HOSTS = [
            'chatgpt.com',
            'chat.openai.com',
            'oaistatic.com',
            'claude.ai',
            'gemini.google.com',
            'cursor.com',
            'cursor.sh',
          ];
          if (ALLOWED_AI_HOSTS.some((h) => hostname === h || hostname.endsWith(`.${h}`))) {
            return true;
          }

          // 5. Local development and loopback
          if (hostname === '127.0.0.1' || hostname === 'localhost') {
            return true;
          }

          // 6. Custom allowed origins from environment variable
          const envOrigins = (process.env.OMNI_ALLOWED_ORIGINS ?? '')
            .split(',')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean);
          if (envOrigins.some((allowed) => normalizedOrigin === allowed || hostname === allowed)) {
            return true;
          }

          return false;
        } catch {
          return false;
        }
      },
                        buildIdeServer: (mode, oauthClientId) => {
        const issuedAuthEpoch = capabilityAuthEpoch;
                const authenticatedAtIssue = mode === 'local' || currentAuthMode !== 'none';
        const scopeKey = mode === 'local' ? 'local' : oauthClientId ? 'external:oauth:' + oauthClientId : 'external:' + currentAuthMode;
        const scopedState = scopeGatewaySessionState(state, oauthClientId, scopeKey);
        return buildOmniIdeServer({
          state: scopedState,
          rootPath: cfg.rootPath as string,
          allowDangerous: cfg.allowDangerous,
          sessionTtlMs,
                     ideDeps,
                      blenderBridge: deps.buildBlenderBridge?.(),
           storageBridge: deps.buildStorageBridge?.(),
            capabilityBridge: nextCapabilityBridge,
            capabilityOAuthClientId: oauthClientId,
            capabilityAuthenticated: () => capabilityBridge === nextCapabilityBridge && authenticatedAtIssue &&
              (mode === 'local' || (issuedAuthEpoch === capabilityAuthEpoch && currentAuthMode !== 'none')),
           getToolPermission: (tool) => currentToolPermissions[tool],
          mode,
                    toolPermissions: currentToolPermissions,
        });
      },
            debugBridge: debugBridge?.handle,
    };

    let host: OmniGatewayHost;
    try {
      if (previous) {
        // Do not carry debug access to a newly configured workspace or session policy.
        previous.tokenStore.revokeAllDebugTokens();
        await previous.host.reconfigure(hostInput);
        previous.state.clear();
        await closeOmniWorkflowContexts(previous.state);
        await stopMonitor?.();
        stopMonitor = undefined;
        host = previous.host;
      } else {
        host = await startOmniGatewayHost(hostInput);
      }
    } catch (error) {
      await stop();
      throw error;
    }
    live = { host, state, tokenStore };
        stopMonitor = publishOmniSessionMonitor(state, deps.monitorRootPath?.() ?? cfg.rootPath);
    lastError = undefined;

        if (quickEnabled && !liveExternal) {
      try {
        await startExternalAccess();
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        console.warn('[OmniGateway] Web access start failed:', error);
        emitProgress('failed', { error: lastError });
      }
    }
  };

  return {
    start,
    stop,
    startExternalAccess,
    disableExternalAccess,
    snapshot: () => ({
      live,
            liveExternal: liveExternal && getOmniTunnelUrl() === liveExternal.tunnelUrl ? liveExternal : undefined,
      lastError,
      authMode: currentAuthMode,
      toolPermissions: currentToolPermissions,
    }),
        setAuthMode: (mode) => {
      if (mode !== currentAuthMode) capabilityAuthEpoch++;
      currentAuthMode = mode;
    },
    setToolPermissions: (permissions) => {
      currentToolPermissions = permissions;
    },
  };
};
