/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Maps a tool name (`mcp__<server>__<tool>`) to the connector that owns it and to the class of that tool. The data
 * comes from Main only: the MCP catalog (which servers exist and who made them) and the connection registry (the
 * signed `toolClasses` of the package and its trust tier). Nothing is taken from the model's request except the name.
 */

import type {
  AdapterConnection,
  ConnectorMetadata,
  ConnectorToolClass,
  ToolClassDeclaration,
} from '@/common/packages/adapter';
import type { PackageTrust } from '@/common/packages/types';
import { parsePackageConnectionMcpId } from '@process/resources/mcpRegistry/packageMcpSync';
import { classifyConnectorTool, splitMcpToolName, type ToolAnnotationCache } from './toolClass';

const SIGNED_TIERS: ReadonlySet<PackageTrust> = new Set(['trusted-first-party', 'signed-first-party', 'signed-store']);

/** True for a trust tier whose package content was signed by a key Tomny trusts. */
export const isSignedTrust = (trust: PackageTrust | undefined): boolean =>
  trust !== undefined && SIGNED_TIERS.has(trust);

export type ConnectorSources = Readonly<{
  /** Servers of the MCP catalog (id and name only). */
  catalogServers: () => Promise<readonly Readonly<{ id: string; name: string }>[]>;
  /** Enabled `mcp` connections with the trust tier of their package. */
  enabledMcp: () => Promise<
    readonly Readonly<{ packageId: string; key: string; connection: AdapterConnection; trust?: PackageTrust }>[]
  >;
  annotations: ToolAnnotationCache;
}>;

export type ResolvedConnectorTool = Readonly<{
  /** `<packageId>:<connectionId>` */
  connectorKey: string;
  packageId: string;
  connectionId: string;
  serverName: string;
  /** Bare tool name. */
  tool: string;
  toolClass: ConnectorToolClass;
  /** True when the signed declaration or a hint, not the default, decided the class. */
  classified: boolean;
  /** Main-derived provenance: manifest declarations, signed annotations or the conservative default. */
  classificationSource: 'manifest' | 'annotation' | 'default';
}>;

export type ConnectorSummary = Readonly<{
  packageId: string;
  connectionId: string;
  title: string;
  /** True when the connector declares a tool that runs code. */
  hasCodeExecution: boolean;
}>;

export type ConnectorToolIndex = Readonly<{
  resolve: (qualifiedTool: string) => Promise<ResolvedConnectorTool | undefined>;
  list: () => Promise<readonly ConnectorSummary[]>;
}>;

type ConnectorShape = Readonly<{ title?: string; toolClasses?: ToolClassDeclaration; connector?: ConnectorMetadata }>;

/** The connector fields of an `mcp` connection; `undefined` for any other kind. */
const shapeOf = (connection: AdapterConnection | undefined): ConnectorShape | undefined =>
  connection?.kind === 'mcp' ? (connection as ConnectorShape) : undefined;

const hasConnectorFields = (connection: AdapterConnection): boolean => {
  const shape = shapeOf(connection);
  return shape !== undefined && (shape.connector !== undefined || shape.toolClasses !== undefined);
};

const declaredOf = (connection: AdapterConnection | undefined): ToolClassDeclaration | undefined =>
  shapeOf(connection)?.toolClasses;

export const createConnectorToolIndex = (sources: ConnectorSources): ConnectorToolIndex => ({
  resolve: async (qualifiedTool) => {
    if (!qualifiedTool.startsWith('mcp__')) return undefined;
    const owned = (await sources.catalogServers()).flatMap((server) => {
      const owner = parsePackageConnectionMcpId(server.id);
      return owner === undefined ? [] : [{ ...owner, name: server.name }];
    });
    const split = splitMcpToolName(
      qualifiedTool,
      owned.map((server) => server.name)
    );
    if (split === undefined) return undefined;
    const server = owned.find((entry) => entry.name === split.server);
    if (server === undefined) return undefined;
    const enabled = (await sources.enabledMcp()).find(
      (entry) => entry.packageId === server.packageId && entry.key === `mcp:${server.connectionId}`
    );
    // A catalog entry whose connection the registry no longer lists is treated as an unclassified connector tool.
    if (enabled !== undefined && !hasConnectorFields(enabled.connection)) return undefined;
    const signed = isSignedTrust(enabled?.trust);
    const result = classifyConnectorTool({
      tool: split.tool,
      declared: declaredOf(enabled?.connection),
      declarationsTrusted: signed,
      annotations: sources.annotations.get(server.name, split.tool),
    });
    return {
      connectorKey: `${server.packageId}:${server.connectionId}`,
      packageId: server.packageId,
      connectionId: server.connectionId,
      serverName: server.name,
      tool: split.tool,
      toolClass: result.toolClass,
      classified: result.source !== 'default',
      classificationSource: result.source,
    };
  },
  list: async () =>
    (await sources.enabledMcp())
      .filter((entry) => hasConnectorFields(entry.connection))
      .map((entry) => ({
        packageId: entry.packageId,
        connectionId: entry.key.slice('mcp:'.length),
        title: shapeOf(entry.connection)?.title ?? entry.key,
        // A declaration can always raise a class, so an unsigned package that names a code tool still gets the toggle.
        hasCodeExecution: Object.values(declaredOf(entry.connection) ?? {}).includes('code-execution'),
      })),
});
