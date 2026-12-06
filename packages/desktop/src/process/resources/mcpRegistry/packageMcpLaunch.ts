import type { IMcpServer, IMcpServerTransport, IMcpTool } from '@/common/config/storage';
import type { CoreMcpServer } from '@process/experimentalCore/adapters/coreAdapter';
import type { McpRegistry } from './mcpRegistry';
import { isPackageOwnedMcpServer, resolvePackageMcpTransport, type PackageMcpSecretPort } from './packageMcpSync';

/*
 * The moment a connection server is actually launched (docs/platform/repotopackage-design.md sections 10.2 and 15).
 * The catalog, the renderer and the conversation record only ever hold `package-secret://` placeholders. These
 * helpers fill in the real values inside Main, for the process that opens the connection, and for nothing else:
 * nothing here logs, stores or returns a value to a caller that is not about to connect. A failure is an error that
 * names the server or the variable, never a value, and the server is not launched.
 */

export type PackageMcpLaunchDeps = Readonly<{
      registry: Pick<McpRegistry, 'list' | 'recordDiscoveredTools'>;
  portFor: (packageId: string) => PackageMcpSecretPort;
  /** Optional test seam. In production an enabled, attached package is probed on its first run. */
    probeToolGuide?: (entry: IMcpServer, transport: IMcpServerTransport) => Promise<IMcpTool[] | undefined>;
  oauthTokenFor?: (url: string) => Promise<string | undefined>;
}>;

/** Main's own wiring, loaded on first use so that importing this module pulls in neither Electron nor the vault. */
const mainDeps = async (): Promise<PackageMcpLaunchDeps> => {
  const [{ getMcpRegistry }, { getPackageSecretPort }] = await Promise.all([
    import('./mcpRegistryBridge'),
    import('@process/resources/packageSecrets/packageSecretPort'),
  ]);
    return { registry: getMcpRegistry(), portFor: (packageId) => getPackageSecretPort(packageId), oauthTokenFor: async url => (await import('@process/resources/nativePlatform/oauthDriver')).readNativeMcpAccessToken(url) };
};

const valuesOf = (transport: IMcpServerTransport): Record<string, string> =>
  (transport.type === 'stdio' ? transport.env : transport.headers) ?? {};

/** The values that resolution filled in; used only to scrub them out of a later error message. */
const filledValues = (before: IMcpServerTransport, after: IMcpServerTransport): string[] => {
  const original = valuesOf(before);
  return Object.entries(valuesOf(after)).flatMap(([key, value]) => (original[key] === value || !value ? [] : /^Bearer /iu.test(value) ? [value, value.slice(7)] : [value]));
};

/** Replaces every filled-in secret value in `text`, so a remote that echoes a header cannot carry it onward. */
export const redactResolvedSecrets = (text: string, secrets: readonly string[]): string =>
  [...secrets].filter(Boolean)
    .toSorted((left, right) => right.length - left.length)
    .reduce((acc, secret) => acc.split(secret).join('[redacted]'), text);

export type ResolvedCatalogTransport = Readonly<{ transport: IMcpServerTransport; secrets: string[] }>;
const withOAuth = async (transport: IMcpServerTransport, tokenFor?: PackageMcpLaunchDeps['oauthTokenFor']): Promise<IMcpServerTransport> => {
  if (!tokenFor || transport.type === 'stdio' || Object.keys(transport.headers ?? {}).some(key => key.toLowerCase() === 'authorization')) return transport;
  const url = new URL(transport.url);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) return transport;
  const token = await tokenFor(transport.url);
  return token && !/[\r\n]/u.test(token) ? {...transport, headers:{...transport.headers,Authorization:'Bearer '+token}} : transport;
};

/**
 * For a catalog server about to be probed or connected: the transport with secret placeholders filled in, plus the
 * values that were filled (to scrub errors). A server that is not a connection server comes back unchanged.
 */
export const resolveCatalogTransport = async (
  server: Readonly<{ name: string; transport: IMcpServerTransport }>,
  deps?: PackageMcpLaunchDeps
): Promise<ResolvedCatalogTransport> => {
    const { registry, portFor, oauthTokenFor } = deps ?? (await mainDeps());
  const resolved = await resolvePackageMcpTransport(registry, server, portFor);
  const entry = oauthTokenFor ? (await registry.list()).find(item => item.name.trim().toLowerCase() === server.name.trim().toLowerCase()) : undefined;
  const transport = entry && !isPackageOwnedMcpServer(entry) && sameShape(shapeOfCatalog(entry.transport), shapeOfCatalog(server.transport)) ? await withOAuth(resolved, oauthTokenFor) : resolved;
  return { transport, secrets: filledValues(server.transport, transport) };
};

type Shape = Readonly<{
  kind: 'stdio' | 'sse' | 'http';
  target: string;
  cwd?: string;
  args: readonly string[];
  pairs: string;
}>;

const pairsKey = (pairs: ReadonlyArray<readonly [string, string]>): string =>
  JSON.stringify(pairs.toSorted(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)));

const shapeOfCatalog = (transport: IMcpServerTransport): Shape =>
  transport.type === 'stdio'
    ? {
        kind: 'stdio',
        target: transport.command,
        cwd: transport.cwd,
        args: transport.args ?? [],
        pairs: pairsKey(Object.entries(transport.env ?? {})),
      }
    : {
        kind: transport.type === 'sse' ? 'sse' : 'http',
        target: transport.url,
        args: [],
        pairs: pairsKey(Object.entries(transport.headers ?? {})),
      };

const shapeOfCore = (server: CoreMcpServer): Shape =>
  server.transport === 'stdio'
    ? {
        kind: 'stdio',
        target: server.command,
        cwd: server.cwd,
        args: server.args ?? [],
        pairs: pairsKey((server.env ?? []).map((item) => [item.name, item.value] as const)),
      }
    : {
        kind: server.transport === 'sse' || server.transport === undefined ? 'sse' : 'http',
        target: server.url,
        args: [],
        pairs: pairsKey((server.headers ?? []).map((item) => [item.name, item.value] as const)),
      };

const sameShape = (left: Shape, right: Shape): boolean =>
  left.kind === right.kind &&
  left.target === right.target &&
  left.cwd === right.cwd &&
  left.pairs === right.pairs &&
  JSON.stringify(left.args) === JSON.stringify(right.args);

/** Learn the list of tools only after the user enables and attaches a package server.
 * Never probe an unapproved install; failure is non-blocking and does not poison registry health.
 */
const probeAttachedPackageGuide = async (
  entry: IMcpServer,
  resolvedTransport: IMcpServerTransport
): Promise<IMcpTool[] | undefined> => {
  const { NativeMcpProbe } = await import('@process/resources/nativePlatform/mcpDrivers');
  const probe = new NativeMcpProbe(
    15_000,
    async () => ({ transport: resolvedTransport, secrets: [] }),
    () => undefined,
    15_000
  );
  const result = await probe.test(entry);
  return result.success ? result.tools : undefined;
};

const withValues = (


  items: ReadonlyArray<{ name: string; value: string }> | undefined,
  filled: Record<string, string> | undefined
): Array<{ name: string; value: string }> =>
  (items ?? []).map((item) => ({ name: item.name, value: filled?.[item.name] ?? item.value }));

/**
 * Fills the secret placeholders of the connection servers among `servers`, for the agent run that is about to launch
 * them. Servers that are not connection servers pass through untouched. A connection server whose launch differs from
 * the catalog's own entry is refused, so a conversation snapshot cannot aim a secret at another URL or command.
 */
export const resolveCoreMcpServers = async (
  servers: readonly CoreMcpServer[],
    deps?: PackageMcpLaunchDeps,
  readAppliedScopes: () => Promise<readonly string[]> = async () => []
): Promise<CoreMcpServer[]> => {
  if (servers.length === 0) return [];
      const { registry, portFor, probeToolGuide, oauthTokenFor } = deps ?? (await mainDeps());
  const catalog = await registry.list();
  const result: CoreMcpServer[] = [];
  for (const server of servers) {
    const wanted = server.name.trim().toLowerCase();
        const matchesByName = catalog.filter((item) => item.name.trim().toLowerCase() === wanted);
    const entry = server.registryId
      ? matchesByName.find(item => item.id === server.registryId)
      : matchesByName.length === 1 ? matchesByName[0] : undefined;
    if (server.registryId && !entry) continue;
    // Native launch and secret lookup use the qualified server name; never allow ambiguous ownership.
    if (matchesByName.length > 1) throw new Error('Ambiguous registered MCP server name.');
    // A conversation may still hold a package snapshot after its registry entry was deleted.
    if (server.registryId && /^(?:package:|pkgconn:)/u.test(server.registryId) && entry?.id !== server.registryId) continue;
        const isPackage = entry !== undefined && isPackageOwnedMcpServer(entry);
    if (entry?.extension?.pluginScope && !(await readAppliedScopes()).includes(entry.extension.pluginScope)) continue;
    // A previously attached snapshot may outlive a package being disabled or uninstalled.
        if (entry && !entry.enabled && (isPackage || server.registryId === entry.id)) continue;
    const matches = entry && sameShape(shapeOfCore(server), shapeOfCatalog(entry.transport));
        if(wanted.startsWith('connector-') && (!entry||!entry.enabled||!matches||entry.last_test_status!=='connected'))continue;
    if (isPackage && !matches) throw new Error(`The connection of "${entry.name}" differs from the catalog.`);

    // Only an attached, enabled package may start a discovery probe. The normal MCP
    // launch still happens through the same scoped run and its existing permission gate.
    const resolved = entry?.id.startsWith('pkgconn:') && matches
      // oxlint-disable-next-line no-await-in-loop -- secret transport is resolved per attached server
      ? await resolvePackageMcpTransport(registry, { name: entry.name, transport: entry.transport }, portFor)
            : entry && !isPackage && entry.enabled && matches && oauthTokenFor ? await withOAuth(entry.transport, oauthTokenFor) : undefined;

    let knownTools = matches && entry?.enabled ? entry.tools : undefined;
    if (isPackage && !knownTools?.length && matches) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- a package is probed once, then cached in the registry
        const discovered = await (probeToolGuide ?? (deps ? undefined : probeAttachedPackageGuide))?.(
          entry,
          resolved ?? entry.transport
        );
                if (discovered) {
          // Atomic with uninstall, disable and launch updates: never save schemas for the wrong package.
          // oxlint-disable-next-line no-await-in-loop -- the registry serializes updates
          const saved = await registry.recordDiscoveredTools(entry.id, entry.transport, discovered);
          if (saved) knownTools = discovered;
        }
      } catch {
        // Discovery is advisory. The connected runtime can still discover schemas normally.
      }
    }

        // The registry owns the package guide; conversation snapshots may have stale hints.
    if (isPackage) {
      // oxlint-disable-next-line no-await-in-loop -- Recheck after async discovery/secret resolution.
      const latest = (await registry.list()).find(item => item.id === entry.id);
      if (!latest?.enabled || latest.name.trim().toLowerCase() !== wanted ||
          !sameShape(shapeOfCatalog(latest.transport), shapeOfCatalog(entry.transport))) continue;
            if (latest.extension?.pluginScope !== entry.extension?.pluginScope || (latest.extension?.pluginScope && !(await readAppliedScopes()).includes(latest.extension.pluginScope))) continue;
      knownTools = latest.tools;
    }
        if(wanted.startsWith('connector-')){
      const latest=(await registry.list()).find(item=>item.id===entry?.id);
      if(!latest?.enabled||latest.last_test_status!=='connected'||latest.name.trim().toLowerCase()!==wanted||!sameShape(shapeOfCatalog(latest.transport),shapeOfCore(server)))continue;
      knownTools=latest.tools;
    }
    const guided: CoreMcpServer =
      (isPackage || wanted.startsWith('connector-') || !server.toolGuide) && knownTools?.length
        ? {
            ...server,
            toolGuide: knownTools.map(({ name, description }) => ({
              name,
              ...(description !== undefined ? { description } : {}),
            })),
          }
                : isPackage || wanted.startsWith('connector-') ? { ...server, toolGuide: undefined } : server;
    result.push(
      resolved?.type === 'stdio' && server.transport === 'stdio'
        ? { ...server, toolGuide: guided.toolGuide, cwd: resolved.cwd, env: withValues(server.env, resolved.env) }
        : resolved && resolved.type !== 'stdio' && server.transport !== 'stdio'
          ? { ...server, toolGuide: guided.toolGuide, headers: Object.entries(resolved.headers ?? {}).map(([name,value]) => ({name,value})) }
          : guided
    );
  }
  return result;
};
