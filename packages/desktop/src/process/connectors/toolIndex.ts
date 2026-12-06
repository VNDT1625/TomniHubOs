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
import { isBrokerReadTool } from './brokerRuntimeAccess';

const SIGNED_TIERS: ReadonlySet<PackageTrust> = new Set(['trusted-first-party', 'signed-first-party', 'signed-store']);

/** True for a trust tier whose package content was signed by a key Tomny trusts. */
export const isSignedTrust = (trust: PackageTrust | undefined): boolean =>
  trust !== undefined && SIGNED_TIERS.has(trust);

export type ConnectorSources = Readonly<{
  /** Servers of the MCP catalog (id and name only). */
  catalogServers: () => Promise<readonly Readonly<{ id: string; name: string; enabled?:boolean; last_test_status?:string; transport?:{type:string;url?:string}; tools?:readonly {name:string}[] }>[]>;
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
  /** Registered remote preset: availability must be rechecked for each tool call. */
  remotePreset?:boolean;
  available?:boolean;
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

// Reviewed first-party tool names, tied to the exact HTTPS provider endpoint.
// https://developers.google.com/workspace/guides/mcp-server-tools (2026-12-01).
const googleReadTools:Readonly<Record<string,readonly string[]>>={
  'https://gmailmcp.googleapis.com/mcp/v1':['get_draft','get_message','get_thread','list_drafts','list_filters','list_labels','search_threads'],
  'https://drivemcp.googleapis.com/mcp/v1':['download_file_content','get_file_metadata','get_file_permissions','get_shared_drive_metadata','list_file_revisions','list_recent_files','list_shared_drives','read_file_content','search_files'],
  'https://sheetsmcp.googleapis.com/mcp/v1':['get_spreadsheet','get_values'],
  'https://calendarmcp.googleapis.com/mcp/v1':['get_event','list_calendars','list_events','search_events','suggest_time'],
  'https://people.googleapis.com/mcp/v1':['get_user_profile','search_contacts','search_directory_people'],
};
export const createConnectorToolIndex = (sources: ConnectorSources): ConnectorToolIndex => ({
  resolve: async (qualifiedTool) => {
    if (!qualifiedTool.startsWith('mcp__')) return undefined;
        const catalog=await sources.catalogServers();
    const remote=catalog.filter(server=>server.name.startsWith('connector-')&&!parsePackageConnectionMcpId(server.id));
    const remoteSplit=splitMcpToolName(qualifiedTool,remote.map(server=>server.name));
    if(remoteSplit){
      const matches=remote.filter(server=>server.name===remoteSplit.server);
      const server=matches[0];
            const endpoint=server.transport?.url;
      const reviewed=endpoint&&(Object.hasOwn(googleReadTools,endpoint)&&googleReadTools[endpoint].includes(remoteSplit.tool)||isBrokerReadTool(server.name,endpoint,remoteSplit.tool))&&['http','streamable_http'].includes(server.transport?.type??'');
      const result=classifyConnectorTool({tool:remoteSplit.tool,declared:reviewed?{[remoteSplit.tool]:'read'}:undefined,declarationsTrusted:Boolean(reviewed),annotations:sources.annotations.get(server.name,remoteSplit.tool)});
      return {connectorKey:'remote:'+server.id,packageId:'remote',connectionId:server.id,serverName:server.name,tool:remoteSplit.tool,toolClass:result.toolClass,classified:result.source!=='default',classificationSource:result.source,remotePreset:true,available:matches.length===1&&server.enabled===true&&server.last_test_status==='connected'&&server.tools?.some(tool=>tool.name===remoteSplit.tool)===true};
    }
    // A removed or renamed preset must not become an ordinary unrestricted MCP tool.
    if(qualifiedTool.startsWith('mcp__connector-')||qualifiedTool.startsWith('mcp__connector_'))return {connectorKey:'remote:missing',packageId:'remote',connectionId:'missing',serverName:'missing',tool:qualifiedTool,toolClass:'write',classified:false,classificationSource:'default',remotePreset:true,available:false};
    const owned = catalog.flatMap((server) => {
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
