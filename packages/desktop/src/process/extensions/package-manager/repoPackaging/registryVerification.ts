import type { AdapterConnection } from '../../../../common/packages/adapter';
import semver from 'semver';

export type RegistryStatus = 'available' | 'missing' | 'unverified';
export type RegistryPin = Readonly<{ registry: 'npm' | 'pypi'; name: string; version: string; url: string }>;

/** Only exact, literal public-registry coordinates; no repository-provided URL or shell command. */
export const registryPinOf = (connection: AdapterConnection): RegistryPin | undefined => {
  if (connection.kind !== 'mcp' || !('command' in connection) || connection.cwd || connection.setup?.length) return undefined;
  const args = connection.args;
  if (connection.command === 'npx' && args.length === 2 && ['-y', '--yes'].includes(args[0])) {
    const match = /^((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)@([^@]+)$/u.exec(args[1]);
    if (!match || !semver.valid(match[2])) return undefined;
    return { registry: 'npm', name: match[1], version: match[2], url: 'https://registry.npmjs.org/' + encodeURIComponent(match[1]) + '/' + encodeURIComponent(match[2]) };
  }
    if (connection.command === 'uvx' && (args.length === 1 || (args.length === 3 && args[0] === '--prerelease' && args[1] === 'allow'))) {
    const match = /^([a-zA-Z0-9][a-zA-Z0-9._-]*)==([0-9]+(?:\.[0-9]+)*(?:[A-Za-z0-9.+-]*))$/u.exec(args[args.length - 1]);
    if (!match || !semver.coerce(match[2])) return undefined;
    return { registry: 'pypi', name: match[1], version: match[2], url: 'https://pypi.org/pypi/' + encodeURIComponent(match[1]) + '/' + encodeURIComponent(match[2]) + '/json' };
  }
  return undefined;
};

export const verifyRegistryPin = async (pin: RegistryPin, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<RegistryStatus> => {
  try {
    const timeout = AbortSignal.timeout(5000);
    const response = await fetcher(pin.url, { method: 'HEAD', redirect: 'error', credentials: 'omit', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (response.status === 404) return 'missing';
    return response.ok ? 'available' : 'unverified';
  } catch { return 'unverified'; }
};

export const verifyRegistryConnections = async (connections: readonly AdapterConnection[], fetcher: typeof fetch = fetch, signal?: AbortSignal) => {
  const pins = new Map<string, RegistryPin>();
  for (const connection of connections) {
    const pin = registryPinOf(connection);
    if (pin && pins.size < 12) pins.set(pin.url, pin);
  }
  // At most three simultaneous requests, and at most twelve total.
  const entries = [...pins.values()];
  const results: Array<RegistryPin & { status: RegistryStatus }> = [];
  for (let start = 0; start < entries.length && !signal?.aborted; start += 3) {
    results.push(...await Promise.all(entries.slice(start, start + 3).map(async pin => ({ ...pin, status: await verifyRegistryPin(pin, fetcher, signal) }))));
  }
  return results;
};
