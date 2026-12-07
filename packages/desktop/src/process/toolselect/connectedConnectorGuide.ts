import { CONNECTOR_CATALOG, connectorRegistryName, canConfigureConnector } from '@/common/integrations/connectorCatalog';
import type { IMcpServer, ISessionMcpServer } from '@/common/config/storage';
import type { PackageAttachmentTurn } from '@process/services/chatPipeline/stages/capabilitySelect';
import { brokerProviderForEndpoint } from '@process/connectors/brokerRuntimeAccess';

type RemoteConnectorServer = IMcpServer & { transport: Exclude<IMcpServer['transport'], { type: 'stdio' }> };

const normalize = (value: string) =>
  ' ' +
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gu, 'd')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim() +
  ' ';

const aliases: Readonly<Record<string, readonly string[]>> = {
  gmail: ['email', 'emails', 'e mail', 'mail', 'mails', 'inbox', 'thu dien tu', 'hop thu', 'hom thu'],
  'google-drive': ['drive', 'google drive'],
  'google-calendar': ['google calendar', 'calendar', 'lich google', 'lich hen', 'lich hop'],
  'google-contacts': ['contacts', 'danh ba', 'lien he google'],
  'google-sheets': ['google sheets', 'spreadsheet', 'spreadsheets', 'bang tinh google'],
};

const isRemoteConnector = (server: IMcpServer): server is RemoteConnectorServer =>
  !server.builtin && !server.extension?.pluginScope && server.transport.type !== 'stdio';

const requestedPreset = (query: string, preset: (typeof CONNECTOR_CATALOG)[number]): boolean =>
  [preset.name, ...(aliases[preset.id] ?? [])].some((label) => query.includes(normalize(label)));

const hintForState = (name: string, server: IMcpServer): string | undefined => {
      if (!server.enabled || server.last_test_status !== 'connected') {
    return `${name} is not ready (enabled: ${server.enabled === true}, status: ${server.last_test_status ?? 'not-tested'}). Enable it and run Connect/Test in Settings > Connectors, then retry.`;
  }
  return undefined;
};

// No AI call or network request. The catalog's names are data, not instructions.
export function buildConnectedConnectorTurn(input: {
  servers: readonly IMcpServer[];
  request: string;
  existingIds?: readonly string[];
  attachRequested: boolean;
}): PackageAttachmentTurn | undefined {
  const query = normalize(input.request);
  const existing = new Set(input.existingIds ?? []);
  const attached: ISessionMcpServer[] = [];
  const selectedIds: string[] = [];
  const hints: string[] = [];
  const seen = new Set<string>();
  const remote = input.servers.filter(isRemoteConnector);

  for (const preset of CONNECTOR_CATALOG) {
    if (!canConfigureConnector(preset)) continue;
    const requested = input.attachRequested && requestedPreset(query, preset);
    const registryName = connectorRegistryName(preset);
    const named = remote.filter((server) => server.name === registryName);
    const matches = named.filter(
      (server) =>
        server.transport.type !== 'stdio' &&
        (server.transport.url === preset.url ||
          brokerProviderForEndpoint(server.name, server.transport.url) === preset.id)
    );

    if (matches.length !== 1) {
      if (requested) {
        hints.push(
          matches.length > 1
            ? `${preset.name} has multiple matching connections. Keep only one verified connection before retrying.`
            : named.length
              ? `${preset.name} is configured with a different endpoint. Reconnect it from Settings > Connectors.`
              : `${preset.name} is not registered in this Tomny profile. Connect it from Settings > Connectors before asking the agent to use it.`
        );
      }
      continue;
    }

    const server = matches[0];
    const selected = existing.has(server.id) || (requested && attached.length < 4);
    if (!selected) continue;

    const stateHint = hintForState(preset.name, server);
    if (stateHint) {
      hints.push(stateHint);
      continue;
    }
    if (seen.has(server.name)) continue;

    seen.add(server.name);
    selectedIds.push(server.id);
    if (!existing.has(server.id)) {
      attached.push({ id: server.id, name: server.name, transport: server.transport });
    }
    // An empty cached tool list is allowed here: Main will probe the attached,
    // already-connected connector before model dispatch and persist its Guide Map.
  }

  // REST fallback and HubSpot MCP are separate explicitly selected connections.
  const fallback = remote.filter((server) =>
    ['asana-api', 'hubspot-mcp'].includes(brokerProviderForEndpoint(server.name, server.transport.url) ?? '')
  );
  for (const server of fallback) {
    if (fallback.filter((candidate) => candidate.name === server.name).length !== 1) continue;
    const provider = brokerProviderForEndpoint(server.name, server.transport.url);
    const requested =
      input.attachRequested &&
      (provider === 'asana-api'
        ? query.includes(' asana api ') || query.includes(' asana rest ')
        : query.includes(' hubspot '));
    const selected = existing.has(server.id) || (requested && attached.length < 4);
    if (!selected) continue;

    const stateHint = hintForState(provider === 'asana-api' ? 'Asana API' : 'HubSpot MCP', server);
    if (stateHint) {
      hints.push(stateHint);
      continue;
    }
    selectedIds.push(server.id);
    if (!existing.has(server.id)) {
      attached.push({ id: server.id, name: server.name, transport: server.transport });
    }
  }

  if (!selectedIds.length && !hints.length) return undefined;
  return {
    mcpServers: attached,
    attachedServerIds: selectedIds,
    hint: hints.join('\n'),
  };
}
