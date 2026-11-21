/**
 * Resolve and synchronize the workspace used by external IDE/MCP sessions.
 *
 * The configured default workspace is a migration fallback for older gateways
 * that were implicitly bound to the app repository. An explicitly different
 * gateway workspace remains authoritative until the user changes Settings.
 */
import { stat } from 'node:fs/promises';
import path from 'node:path';

const MAX_PATH_LENGTH = 2048;

const normalizeDirectoryPath = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (
    !trimmed ||
    trimmed.length > MAX_PATH_LENGTH ||
    [...trimmed].some((ch) => ch.charCodeAt(0) < 32) ||
    !path.isAbsolute(trimmed)
  ) {
    return undefined;
  }
  return path.resolve(trimmed);
};

const comparable = (value: string): string => (process.platform === 'win32' ? value.toLowerCase() : value);

export const resolveGatewayWorkspaceRoot = (options: {
  gatewayRoot: unknown;
  defaultRoot: unknown;
  fallbackRoot: string;
}): string => {
  const fallback = path.resolve(options.fallbackRoot);
  const gateway = normalizeDirectoryPath(options.gatewayRoot);
  const configuredDefault = normalizeDirectoryPath(options.defaultRoot);
  // A gateway still pointing to the process/repository fallback is not an
  // intentional per-gateway override; honor the user's default workspace.
  if (!gateway || comparable(gateway) === comparable(fallback)) {
    return configuredDefault ?? gateway ?? fallback;
  }
  return gateway;
};

export type GatewayWorkspaceSynchronizer = {
  syncOnce(): Promise<boolean>;
  getAppliedRootPath(): string;
};

export const createGatewayWorkspaceSynchronizer = (options: {
  initialRootPath: string;
  readRequestedRoot: () => Promise<unknown>;
  applyRoot: (rootPath: string) => Promise<void>;
  isDirectory?: (rootPath: string) => Promise<boolean>;
  onError?: (error: Error) => void;
}): GatewayWorkspaceSynchronizer => {
  let appliedRoot = path.resolve(options.initialRootPath);
  let inFlight = false;
  let lastError = '';
  const isDirectory =
    options.isDirectory ??
    (async (candidate: string) =>
      stat(candidate)
        .then((entry) => entry.isDirectory())
        .catch(() => false));

  return {
    getAppliedRootPath: () => appliedRoot,
    syncOnce: async (): Promise<boolean> => {
      if (inFlight) return false;
      inFlight = true;
      try {
        const requestedRaw = await options.readRequestedRoot();
        const requested = normalizeDirectoryPath(requestedRaw);
        if (!requested) {
          if (requestedRaw !== undefined && requestedRaw !== null && requestedRaw !== '') {
            throw new Error('Configured MCP workspace must be an absolute, valid directory path.');
          }
          return false;
        }
        if (comparable(requested) === comparable(appliedRoot)) {
          lastError = '';
          return false;
        }
        if (!(await isDirectory(requested))) {
          throw new Error(`Configured MCP workspace does not exist or is not a directory: ${requested}`);
        }
        // Commit only after the host successfully rebinds. A failure leaves the
        // last known-good workspace available for a later retry.
        await options.applyRoot(requested);
        appliedRoot = requested;
        lastError = '';
        return true;
      } catch (cause) {
        const error = cause instanceof Error ? cause : new Error(String(cause));
        if (error.message !== lastError) options.onError?.(error);
        lastError = error.message;
        return false;
      } finally {
        inFlight = false;
      }
    },
  };
};