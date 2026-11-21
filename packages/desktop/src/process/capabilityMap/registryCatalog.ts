/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */
import type { IMcpServer } from '@/common/config/storage';
import type { CatalogEntry } from '@process/toolselect/catalogTypes';

const TOOL_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const SERVER_NAME = /^[A-Za-z0-9_. -]{1,64}$/;

/** Match MCP qualified names using the same server normalization as splitMcpToolName. */
export const qualifyRegistryToolName = (server: string, name: string): string | undefined =>
  SERVER_NAME.test(server) && TOOL_NAME.test(name)
    ? `mcp__${server.trim().replaceAll(/[^A-Za-z0-9_-]/gu, '_')}__${name}`
    : undefined;

/**
 * Convert registry tool metadata into discoverable entries without connecting to a server.
 * Neither a disabled server nor a failed test is started here. Input schemas are intentionally
 * not copied into the short catalog; they must be fetched from an authorized source on demand.
 */
export const registryToolEntries = (servers: readonly IMcpServer[]): CatalogEntry[] => {
  const results: CatalogEntry[] = [];
  for (const server of servers) {
    if (!SERVER_NAME.test(server.name)) continue;
    const seen = new Set<string>();
    for (const tool of server.tools ?? []) {
      if (!TOOL_NAME.test(tool.name) || seen.has(tool.name)) continue;
      seen.add(tool.name);
      const qualifiedName = qualifyRegistryToolName(server.name, tool.name);
      if (qualifiedName === undefined) continue;
      results.push({
        id: `registry:${server.id}:${tool.name}`,
        source: 'pluginTool',
        name: qualifiedName,
        description: (tool.description ?? '').slice(0, 600) || `Tool provided by ${server.name}`,
        server: server.name,
        registryServerId: server.id,
        enabled: server.enabled,
        connected: server.last_test_status === 'connected',
        keywords: [tool.name, server.name],
      });
    }
  }
  return results;
};
