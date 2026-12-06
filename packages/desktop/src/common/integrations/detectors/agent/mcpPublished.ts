/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Detector `mcp-published` (design section 7.3): an MCP server that is published as a package, so it can be started
 * with `npx -y <name>@<version>` or `uvx <name>==<version>` without building anything from the repository. This holds
 * the logic that used to live in the classifier's MCP branch and in `mcpLaunch.ts`: the repository's own metadata
 * (`package.json`, `pyproject.toml`) names the package and version; nothing is fetched or executed, and no value from
 * the repository other than that name and version reaches the command line.
 */

import semver from 'semver';
import type { AdapterConnection, AdapterOpenItem } from '@/common/packages/adapter';
import type { Detector, DetectorResult, RepoInventory } from '../types';
import { baseName, toConnectionId, unrecognizedItem, validateConnection } from './mcpShared';

export const MCP_PUBLISHED_DETECTOR_ID = 'mcp-published';
export const MCP_PUBLISHED_DETECTOR_VERSION = 1;

/** Deepest folder (counted in `/`) a workspace package may sit in. */
export const MAX_WORKSPACE_DEPTH = 3;
const MAX_PUBLISHED_SERVERS = 8;
const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u;
const PYPI_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const MCP_SDK_DEPENDENCY = /"(?:@modelcontextprotocol\/sdk|@modelcontextprotocol\/server)"/u;
const PYTHON_MENTIONS_MCP = /(?:^|["'\s])mcp\b/imu;

/** How an MCP server published as a package is started: a launcher plus a pinned package name. */
export type McpPublishedRecipe = Readonly<{
  command: 'npx' | 'uvx';
  args: readonly string[];
  /** The published package the launcher fetches, for display. */
  packageName: string;
}>;

const hasBin = (bin: unknown): boolean => {
  if (typeof bin === 'string') return bin.trim() !== '';
  return typeof bin === 'object' && bin !== null && Object.keys(bin).length > 0;
};

const parseObject = (raw: string): Record<string, unknown> | undefined => {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

/** A package that can be fetched and started: public, named, versioned, and exposing a command. */
export const npmLaunchRecipe = (raw: string): McpPublishedRecipe | undefined => {
  const pkg = parseObject(raw);
  if (pkg === undefined) return undefined;
  const { name, version } = pkg;
  if (pkg.private === true || !hasBin(pkg.bin)) return undefined;
  if (typeof name !== 'string' || !NPM_NAME.test(name) || name.length > 214) return undefined;
  if (typeof version !== 'string' || semver.valid(version) === null) return undefined;
  return { command: 'npx', args: ['-y', `${name}@${version}`], packageName: name };
};

/** `[project]` name/version plus `[project.scripts]`, read without a TOML parser; anything unusual is refused. */
export const pythonLaunchRecipe = (raw: string, dynamicVersion?: string): McpPublishedRecipe | undefined => {
  const project = /^\[project\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/mu.exec(raw)?.[1];
  if (project === undefined || !/^\[project\.scripts\]\s*$/mu.test(raw)) return undefined;
  const name = /^name\s*=\s*"([^"]+)"/mu.exec(project)?.[1];
  const version = /^version\s*=\s*"([^"]+)"/mu.exec(project)?.[1] ?? (/^dynamic\s*=\s*\[[^\]\n]*["']version["']/mu.test(project) ? dynamicVersion : undefined);
  if (name === undefined || !PYPI_NAME.test(name) || version === undefined || semver.coerce(version) === null) {
    return undefined;
  }
  if (!/^[0-9]+(?:\.[0-9]+)*(?:[A-Za-z0-9.+-]*)$/u.test(version)) return undefined;
  return { command: 'uvx', args: [`${name}==${version}`], packageName: name };
};

/** True when a package manifest says the package itself speaks MCP (it depends on the MCP SDK). */
export const npmSpeaksMcp = (raw: string): boolean => MCP_SDK_DEPENDENCY.test(raw);

/** True when a `pyproject.toml` mentions `mcp` (the Python SDK, `fastmcp`'s `mcp` extra, a script named mcp...). */
export const pythonSpeaksMcp = (raw: string): boolean => PYTHON_MENTIONS_MCP.test(raw);

export type McpRecipeFacts = Readonly<{
  id: string;
  title: string;
  description?: string;
  origin?: 'package-json' | 'pyproject' | 'classifier';
}>;

/**
 * The `mcp` connection that starts a published server. The classifier uses it for its single-server branch; the
 * detector uses it for every package it finds. It carries only the launcher, the pinned name and the display text.
 */
export const mcpConnectionFromRecipe = (recipe: McpPublishedRecipe, facts: McpRecipeFacts): AdapterConnection =>
  ({
    kind: 'mcp' as const,
    id: facts.id,
    title: facts.title.slice(0, 120),
    ...(facts.description === undefined ? {} : { description: facts.description.slice(0, 1000) }),
    command: recipe.command,
        args: recipe.command === 'uvx' && recipe.args.length === 1 && /==(?:[0-9]+\.)*[0-9]+(?:a|b|rc)[0-9]+$/iu.test(recipe.args[0])
      ? ['--prerelease', 'allow', ...recipe.args] : [...recipe.args],
    ...(facts.origin === undefined ? {} : { origin: facts.origin }),
  }) satisfies AdapterConnection;

/** What the classifier's MCP branch looked for. Kept as one pure function so the branch only delegates. */
export type McpServerSignals = Readonly<{
  isMcpServer: boolean;
  hasMcpJson: boolean;
  reasons: readonly string[];
}>;

/**
 * Does this repository look like an MCP server? `files` are repository-relative paths, `dependencies` the lowercase
 * dependency names of the root `package.json`, `snippets` the sample file contents the caller has.
 */
export const findMcpServerSignals = (input: {
  files: readonly string[];
  dependencies: ReadonlySet<string>;
  snippets: Readonly<Record<string, string>>;
}): McpServerSignals => {
  const hasMcpJson =
    input.files.some((file) => file.toLowerCase() === 'mcp.json') ||
    input.files.some((file) => file.includes('/mcp.json'));
  const hasMcpSdk =
    input.dependencies.has('@modelcontextprotocol/sdk') || input.dependencies.has('@modelcontextprotocol/server');
    const hasMcpSnippets = Object.entries(input.snippets).some(
    ([file, content]) => /\.(?:[cm]?[jt]sx?|py)$/iu.test(file) &&
      !/(?:^|\/)(?:skills|docs|examples?|tests?|fixtures|templates?)\//iu.test(file) &&
      (content.includes('@modelcontextprotocol/sdk') || content.includes('Server("'))
  );
  const reasons: string[] = [];
  if (hasMcpJson) reasons.push('Detected mcp.json configuration file');
  if (hasMcpSdk) reasons.push('Detected @modelcontextprotocol/sdk in dependencies');
  if (hasMcpSnippets) reasons.push('Detected Model Context Protocol Server instantiation in code');
  return { isMcpServer: hasMcpJson || hasMcpSdk || hasMcpSnippets, hasMcpJson, reasons };
};

type Candidate = Readonly<{
  file: string;
  recipe: McpPublishedRecipe | undefined;
  speaksMcp: boolean;
  origin: 'package-json' | 'pyproject';
  description?: string;
}>;

/** Only read a literal version from a safe, declared Hatch version file; never import Python. */
const hatchVersion = (file: string, text: string, inventory: RepoInventory): string | undefined => {
  const section = /^\[tool\.hatch\.version\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/mu.exec(text)?.[1];
  const relative = section && /^path\s*=\s*["']([^"']+)["']/mu.exec(section)?.[1];
  if (!relative || !/^(?:[\w.-]+\/)*(?:__about__|__version__)\.py$/u.test(relative) || relative.split('/').includes('..')) return undefined;
  const base = file.includes('/') ? file.slice(0, file.lastIndexOf('/') + 1) : '';
  const raw = inventory.text(base + relative);
  return raw && /^__version__\s*=\s*["']([^"']+)["']\s*$/mu.exec(raw)?.[1] || undefined;
};

const readCandidate = (file: string, text: string, inventory: RepoInventory): Candidate => {
  if (baseName(file) === 'package.json') {
    const description = parseObject(text)?.description;
    return {
      file,
      recipe: npmLaunchRecipe(text),
      speaksMcp: npmSpeaksMcp(text),
      origin: 'package-json',
      ...(typeof description === 'string' && description.trim() !== '' ? { description: description.trim() } : {}),
    };
  }
  const description = /^description\s*=\s*"([^"]+)"/mu.exec(text)?.[1]?.trim();
  return {
    file,
    recipe: pythonLaunchRecipe(text, hatchVersion(file, text, inventory)),
    speaksMcp: pythonSpeaksMcp(text),
    origin: 'pyproject',
    ...(description === undefined || description === '' ? {} : { description }),
  };
};

/** Source-backed fallback for a declared, existing Node entrypoint. No build
 * commands are guessed, and setup is only run after explicit connection approval. */
const nodeSourceConnection = (file: string, raw: string, inventory: RepoInventory): AdapterConnection | undefined => {
  const pkg = parseObject(raw);
  if (!pkg || typeof pkg.name !== 'string' || !NPM_NAME.test(pkg.name)) return undefined;
  const bins = typeof pkg.bin === 'string' ? [pkg.bin] : pkg.bin && typeof pkg.bin === 'object' ? Object.values(pkg.bin) : [];
  const unique = [...new Set(bins)];
  if (unique.length !== 1 || typeof unique[0] !== 'string') return undefined;
  const entry = unique[0].replace(/^\.\//u, '');
  if (!/^(?:[a-zA-Z0-9._-]+\/)*[a-zA-Z0-9._-]+\.(?:mjs|cjs|js)$/u.test(entry) ||
      entry.split('/').some(segment => ['..', '.', 'dist', 'build', 'node_modules'].includes(segment))) return undefined;
  const folder = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '';
  if (!inventory.files.includes(folder ? folder + '/' + entry : entry)) return undefined;
  const id = toConnectionId(pkg.name);
  if (!id) return undefined;
  // Workspace/file dependencies and monorepo hoisting need a wider build graph.
  // Refuse to invent that graph for a single-folder runtime.
  const deps = pkg.dependencies && typeof pkg.dependencies === 'object' ? Object.values(pkg.dependencies) : [];
  if (deps.some(value => typeof value !== 'string' || /^(?:workspace:|file:|link:|git|https?:)/iu.test(value))) return undefined;
  const candidate = validateConnection({
    kind: 'mcp', id, title: pkg.name.slice(0, 120), command: 'node', args: [entry],
    cwd: folder ? 'source/' + folder : 'source',
    ...(deps.length ? { setup: [['npm', 'install']] } : {}),
    origin: 'package-json',
  }, file);
  return 'connection' in candidate ? candidate.connection : undefined;
};

const detect = (inventory: RepoInventory): DetectorResult => {
  const connections: AdapterConnection[] = [];
  const openItems: AdapterOpenItem[] = [];
  const reasons: string[] = [];
  const claimed: string[] = [];
  const usedIds = new Set<string>();
  for (const file of inventory.files) {
    const name = baseName(file);
        if ((name !== 'package.json' && name !== 'pyproject.toml') || file.split('/').length - 1 > MAX_WORKSPACE_DEPTH || /(?:^|\/)(?:skills|docs|examples?|tests?|fixtures|templates?)\//iu.test(file)) {
      continue;
    }
    const text = inventory.text(file);
    if (text === undefined) continue;
    try {
      const candidate = readCandidate(file, text, inventory);
      if (!candidate.speaksMcp) continue;
      claimed.push(file);
      const { recipe } = candidate;
            if (recipe === undefined) {
        const local = candidate.origin === 'package-json' ? nodeSourceConnection(file, text, inventory) : undefined;
        if (local && 'id' in local && !usedIds.has(local.id) && connections.length < MAX_PUBLISHED_SERVERS) {
          usedIds.add(local.id);
          connections.push(local);
          reasons.push(`Source MCP entrypoint: ${file}; requires approval`);
          continue;
        }
        openItems.push(
          unrecognizedItem(
            file,
            'Có thư viện MCP nhưng package chưa phát hành được (private, thiếu bin, tên hoặc phiên bản).'
          )
        );
        continue;
      }
      const id = toConnectionId(recipe.packageName);
      if (id === undefined || usedIds.has(id)) continue;
      if (connections.length >= MAX_PUBLISHED_SERVERS) {
        openItems.push(unrecognizedItem(file, `Chỉ giữ ${MAX_PUBLISHED_SERVERS} server MCP đầu tiên.`));
        continue;
      }
      const checked = validateConnection(
        mcpConnectionFromRecipe(recipe, {
          id,
          title: recipe.packageName,
          origin: candidate.origin,
          ...(candidate.description === undefined ? {} : { description: candidate.description }),
        }),
        file
      );
      if ('problem' in checked) {
        openItems.push(checked.problem);
        continue;
      }
      usedIds.add(id);
      connections.push(checked.connection);
      reasons.push(`Published MCP server ${recipe.packageName}: ${recipe.command} ${recipe.args.join(' ')}`);
    } catch {
      claimed.push(file);
      openItems.push(unrecognizedItem(file, 'Không phân tích được tệp khai báo package MCP.'));
    }
  }
  return { connections, openItems, reasons, claimed };
};

export const mcpPublished: Detector = {
  id: MCP_PUBLISHED_DETECTOR_ID,
  version: MCP_PUBLISHED_DETECTOR_VERSION,
  detect,
};
