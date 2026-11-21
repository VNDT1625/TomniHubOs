/**
 * A Vite HMR update or a new deployment can invalidate a lazy route while the
 * renderer is navigating. Browsers can cache a rejected dynamic import for the
 * lifetime of that document, so React's retry alone does not reliably recover.
 *
 * Permit one document reload per failed module within a short time window.
 * Repeated failures fall back to RouteErrorBoundary's manual Reload action.
 */
const STORAGE_KEY = 'tomny.route-import-retry';
const RETRY_GUARD_MS = 60_000;
const DYNAMIC_IMPORT_ERROR =
  /Failed to fetch dynamically imported module|Importing a module script failed|Failed to load module script|Loading (?:CSS )?chunk .* failed|ChunkLoadError/iu;

type RetryStorage = Pick<Storage, 'getItem' | 'setItem'>;

export const claimRouteImportReload = (error: unknown, storage: RetryStorage, now: number): boolean => {
  const message = error instanceof Error ? error.message : String(error);
  if (!DYNAMIC_IMPORT_ERROR.test(message)) return false;

  // Strip HMR/version queries to avoid a rapid reload loop when the URL
  // changes its cache-busting suffix but still points at the same route.
  const url = message.match(/https?:\/\/[^\s)]+/iu)?.[0];
  const identity = url ? url.replace(/[?#].*$/u, '') : 'unknown-dynamic-import';

  try {
    const previous = storage.getItem(STORAGE_KEY);
    if (previous) {
      const state: unknown = JSON.parse(previous);
      if (
        state &&
        typeof state === 'object' &&
        'identity' in state &&
        'at' in state &&
        state.identity === identity &&
        typeof state.at === 'number' &&
        now >= state.at &&
        now - state.at < RETRY_GUARD_MS
      ) {
        return false;
      }
    }
    storage.setItem(STORAGE_KEY, JSON.stringify({ identity, at: now }));
    return true;
  } catch {
    // A denied/unavailable sessionStorage must not cause a second page crash.
    return false;
  }
};
