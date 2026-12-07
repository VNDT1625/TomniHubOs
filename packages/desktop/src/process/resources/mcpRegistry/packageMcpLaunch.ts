import type { IMcpServer, IMcpServerTransport, IMcpTool } from '@/common/config/storage';
import { googleWorkspaceReadScopes } from '@/common/integrations/connectorCatalog';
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
    /** Optional test seam. In production, an attached package or verified connector with no cached Guide Map is probed before dispatch. */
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
  if (!token || /[\r\n]/u.test(token)) {
    if (googleWorkspaceReadScopes(transport.url)) throw new Error('CONNECTOR_AUTH_REQUIRED');
    return transport;
  }
  return {...transport, headers:{...transport.headers,Authorization:'Bearer '+token}};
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

/** Learn the list of tools only after an approved package or verified connector is attached.
 * Package discovery is advisory; connector discovery fails closed rather than launching without a Guide Map.
 */
const probeAttachedMcpGuide = async (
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
  if (result.needsAuth) throw new Error('CONNECTOR_AUTH_REQUIRED');
  if (!result.success) throw new Error('MCP_TOOL_DISCOVERY_FAILED');
  return result.tools;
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
    const isConnector = wanted.startsWith('connector-');
            const matchesByName = catalog.filter((item) => item.name.trim().toLowerCase() === wanted);
    const entry = server.registryId
      ? matchesByName.find(item => item.id === server.registryId)
      : matchesByName.length === 1 ? matchesByName[0] : undefined;
            if (server.registryId && !entry) {
      if (isConnector) throw new Error(`CONNECTOR_NOT_REGISTERED: ${server.name}. Reconnect it in Settings > Connectors, then retry.`);
      continue;
    }
    // Native launch and secret lookup use the qualified server name; never allow ambiguous ownership.
    if (matchesByName.length > 1) throw new Error('Ambiguous registered MCP server name.');
    // A conversation may still hold a package snapshot after its registry entry was deleted.
    if (server.registryId && /^(?:package:|pkgconn:)/u.test(server.registryId) && entry?.id !== server.registryId) continue;
            const isPackage = entry !== undefined && isPackageOwnedMcpServer(entry);
    if (entry?.extension?.pluginScope && !(await readAppliedScopes()).includes(entry.extension.pluginScope)) continue;
    // A previously attached snapshot may outlive a package being disabled or uninstalled.
                if (!isConnector && entry && !entry.enabled && (isPackage || server.registryId === entry.id)) continue;
            const matches = entry && sameShape(shapeOfCore(server), shapeOfCatalog(entry.transport));
    if (isConnector && (!entry || !entry.enabled || !matches || entry.last_test_status !== 'connected')) {
      const code = !entry ? 'CONNECTOR_NOT_REGISTERED' : !entry.enabled ? 'CONNECTOR_DISABLED' : !matches ? 'CONNECTOR_CONFIGURATION_CHANGED' : 'CONNECTOR_NOT_CONNECTED';
      throw new Error(`${code}: ${server.name}. Connect and run Test in Settings > Connectors, then retry.`);
    }
    if (isPackage && !matches) throw new Error(`The connection of "${entry.name}" differs from the catalog.`);

    // Only an attached, enabled package may start a discovery probe. The normal MCP
    // launch still happens through the same scoped run and its existing permission gate.
    const resolved = entry?.id.startsWith('pkgconn:') && matches
      // oxlint-disable-next-line no-await-in-loop -- secret transport is resolved per attached server
      ? await resolvePackageMcpTransport(registry, { name: entry.name, transport: entry.transport }, portFor)
            : entry && !isPackage && entry.enabled && matches && oauthTokenFor ? await withOAuth(entry.transport, oauthTokenFor) : undefined;

            let knownTools = matches && entry?.enabled ? entry.tools : undefined;
    if ((isPackage || isConnector) && !knownTools?.length && matches && entry) {
      const discover = probeToolGuide ?? (deps ? undefined : probeAttachedMcpGuide);
      if (!discover) {
        if (isConnector) throw new Error('CONNECTOR_TOOL_DISCOVERY_UNAVAILABLE: ' + entry.name + '. Retry Connect/Test in Settings > Connectors.');
      } else {
        try {
          // Probe only an attached, enabled, already-verified connector or package.
          // oxlint-disable-next-line no-await-in-loop -- one Guide Map is cached per registered server
          const discovered = await discover(entry, resolved ?? entry.transport);
          if (!discovered?.length) {
            if (isConnector) throw new Error('CONNECTOR_TOOL_DISCOVERY_EMPTY');
          } else {
            // Atomic with disable, logout and launch updates: never save tools for a stale connector.
            // oxlint-disable-next-line no-await-in-loop -- the registry serializes updates
            const saved = await registry.recordDiscoveredTools(entry.id, entry.transport, discovered);
            if (saved) knownTools = discovered;
            else if (isConnector) throw new Error('CONNECTOR_CONFIGURATION_CHANGED');
          }
        } catch (error) {
          if (isConnector) {
            const message = error instanceof Error ? error.message : '';
            const code = ['CONNECTOR_AUTH_REQUIRED', 'CONNECTOR_TOOL_DISCOVERY_EMPTY', 'CONNECTOR_CONFIGURATION_CHANGED'].includes(message)
              ? message
              : 'CONNECTOR_TOOL_DISCOVERY_FAILED';
            throw new Error(code + ': ' + entry.name + '. Re-run Connect/Test in Settings > Connectors, then retry this request.');
          }
          // Package discovery remains advisory and does not poison package health.
        }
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
            if (isConnector) {
      // oxlint-disable-next-line no-await-in-loop -- recheck after the asynchronous probe and token refresh
      const latest = (await registry.list()).find((item) => item.id === entry?.id);
      if (!latest?.enabled || latest.last_test_status !== 'connected' || latest.name.trim().toLowerCase() !== wanted || !sameShape(shapeOfCatalog(latest.transport), shapeOfCore(server))) {
        throw new Error('CONNECTOR_CONFIGURATION_CHANGED: ' + server.name + '. Re-run Connect/Test in Settings > Connectors.');
      }
      knownTools = latest.tools;
      if (!knownTools?.length) throw new Error('CONNECTOR_TOOL_DISCOVERY_EMPTY: ' + server.name + '. Re-run Connect/Test in Settings > Connectors.');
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
