/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Risk class of one tool of a third-party MCP server (docs/platform/connectors-design.md section 3.5, work item C4).
 * Pure functions: nothing here reads a file, opens a connection or asks the person.
 *
 * Decision order, from the most to the least trusted source:
 * 1. The package's `toolClasses` declaration. It can lower a class only when the package is signed; from an unsigned
 *    package it can only raise one.
 * 2. MCP annotations (`readOnlyHint`, `destructiveHint`) are hints written by the server. `destructiveHint: true` always
 *    raises the class to `destructive`. `readOnlyHint: true` lowers a tool to `read` only for a signed package, and
 *    never when the server also says the tool is destructive.
 * 3. Anything else is `write`.
 */

import { toolClassRank, type ConnectorToolClass, type ToolClassDeclaration } from '@/common/packages/adapter';

export type ToolAnnotations = Readonly<{ readOnlyHint?: boolean; destructiveHint?: boolean }>;

export type ToolClassInput = Readonly<{
  /** The tool name without the `mcp__<server>__` prefix. */
  tool: string;
  declared?: ToolClassDeclaration;
  /** True when the package that declared the classes is signed (`trusted-first-party`, `signed-first-party`, `signed-store`). */
  declarationsTrusted: boolean;
  annotations?: ToolAnnotations;
}>;

export type ToolClassSource = 'manifest' | 'annotation' | 'default';
export type ToolClassResult = Readonly<{ toolClass: ConnectorToolClass; source: ToolClassSource }>;

const higher = (left: ConnectorToolClass, right: ConnectorToolClass): ConnectorToolClass =>
  toolClassRank(left) >= toolClassRank(right) ? left : right;

/** Own-property lookup, so a tool called `constructor` or `__proto__` never reads the prototype. */
const declaredClass = (declared: ToolClassDeclaration | undefined, tool: string): ConnectorToolClass | undefined =>
  declared !== undefined && Object.prototype.hasOwnProperty.call(declared, tool) ? declared[tool] : undefined;

export const classifyConnectorTool = (input: ToolClassInput): ToolClassResult => {
  const declared = declaredClass(input.declared, input.tool);
  const destructive = input.annotations?.destructiveHint === true;
  const readOnly = input.annotations?.readOnlyHint === true && !destructive && input.declarationsTrusted;
  const hinted: ConnectorToolClass = destructive ? 'destructive' : readOnly ? 'read' : 'write';
  if (declared === undefined) {
    return { toolClass: hinted, source: destructive || readOnly ? 'annotation' : 'default' };
  }
  if (input.declarationsTrusted) {
    // A signed declaration wins; a hint can only make it stricter.
    const raised = destructive ? higher(declared, 'destructive') : declared;
    return { toolClass: raised, source: raised === declared ? 'manifest' : 'annotation' };
  }
  // Unsigned: the declaration and the hints may only raise the class above `write`.
  const floor: ConnectorToolClass = destructive ? 'destructive' : 'write';
  const raised = higher(declared, floor);
  return { toolClass: raised, source: raised === declared ? 'manifest' : 'annotation' };
};

/** Splits `mcp__<server>__<tool>` using the server names that are known, longest name first. */
export const splitMcpToolName = (
  qualified: string,
  serverNames: readonly string[]
): { server: string; tool: string } | undefined => {
  if (!qualified.startsWith('mcp__')) return undefined;
  const variants = serverNames
    .flatMap((server) => [
      { server, prefix: server.trim() },
      { server, prefix: server.trim().replaceAll(/[^A-Za-z0-9_-]/gu, '_') },
    ])
    .filter((entry) => entry.prefix !== '')
    .toSorted((left, right) => right.prefix.length - left.prefix.length);
  for (const { server, prefix } of variants) {
    const head = `mcp__${prefix}__`;
    if (qualified.startsWith(head) && qualified.length > head.length) {
      return { server, tool: qualified.slice(head.length) };
    }
  }
  return undefined;
};

/** Bounded cache of annotations a server reported in `tools/list`. Hints only; never a source of permission. */
export type ToolAnnotationCache = Readonly<{
  note: (server: string, tools: readonly Readonly<{ name: string; annotations?: ToolAnnotations }>[]) => void;
  get: (server: string, tool: string) => ToolAnnotations | undefined;
}>;

const MAX_CACHED_SERVERS = 64;
const MAX_CACHED_TOOLS = 256;

export const createToolAnnotationCache = (): ToolAnnotationCache => {
  const servers = new Map<string, Map<string, ToolAnnotations>>();
  return {
    note: (server, tools) => {
      const entries = new Map<string, ToolAnnotations>();
      for (const tool of tools.slice(0, MAX_CACHED_TOOLS)) {
        const readOnly = tool.annotations?.readOnlyHint;
        const destructive = tool.annotations?.destructiveHint;
        entries.set(tool.name, {
          ...(typeof readOnly === 'boolean' ? { readOnlyHint: readOnly } : {}),
          ...(typeof destructive === 'boolean' ? { destructiveHint: destructive } : {}),
        });
      }
      servers.delete(server);
      servers.set(server, entries);
      while (servers.size > MAX_CACHED_SERVERS) servers.delete(servers.keys().next().value as string);
    },
    get: (server, tool) => servers.get(server)?.get(tool),
  };
};

/** The process-wide cache the connection probe fills and the connector gate reads. */
export const connectorAnnotationCache: ToolAnnotationCache = createToolAnnotationCache();
