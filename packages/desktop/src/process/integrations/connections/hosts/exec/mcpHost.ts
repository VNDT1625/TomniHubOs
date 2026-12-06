/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Connection host for `mcp` (docs/platform/repotopackage-design.md sections 9.3, 10.2, 15.1).
 *
 * - Enabling adds one server to the application's MCP catalog (through `packageMcpSync`); disabling, removing the
 *   package or `reconcile` takes it out. A server of a package that is not installed (quarantined, failed or removed)
 *   is never kept, so the catalog lists only what the Settings list of installed packages shows.
 * - A source-backed server runs from a copy under the app data folder; setup runs there too, never in the signed folder. Alternatives in one `group` are switched off by the registry, which calls
 *   `disable` on the others; this host does not look at groups.
 * - stdio servers that need nothing from the package folder (npx, uvx, docker, python, uv, bun with literal
 *   arguments) are supported. A server that runs from source (`cwd`, `setup`, `node`, arguments below `source/`)
 *   needs the process runtime of design section 13 and is reported as not runnable yet, never started half-way.
 * - http/sse servers must be a public https endpoint (no user info, no loopback, private or link-local literal, no
 *   local-only name). DNS answers are not resolved here, so a public name that points inside is not caught by this host.
 * - Secrets: headers and variables are written to the catalog as placeholders. The value is read from the package
 *   secret store in Main by `resolvePackageMcpTransport` when a connection is made, so neither the catalog (which
 *   the renderer lists) nor an approval line, error or log ever holds one. `describe` shows names only.
 * - The approval covers the command line, URL, headers' and variables' names and the package files that appear as
 *   arguments, so a change to any of them needs a new approval.
 * - Connectors (docs/platform/connectors-design.md C1 to C3): `fixedEnv` puts literal, non-secret variables into the
 *   server's environment and into the approval; a connector must be signed and pinned to one exact version; a
 *   `loopback` connection names `http://127.0.0.1:<port>` and is checked by its own rule (`loopbackMcpProblem`), never
 *   by `remoteProblem`, which still refuses every local address.
 * - Node connectors (blender-full-control-design.md T3): a signed connector may run a node script of its own `source/`
 *   folder (uvx/npx stay as before; python, bun, `cwd` and `setup` are refused). The approval lines carry one digest
 *   of EVERY file under `source/` (and of an add-on folder pinned by `dirSha256`), so any change needs a new approval;
 *   a link or junction, a path leaving the package, a missing file or a digest mismatch fails the check closed, and the
 *   runtime (`mcpSourceRuntime`) re-verifies the folder when it copies it and before it reuses a copy.
 */

import { access } from 'node:fs/promises';
import path from 'node:path';
import type { IMcpServerTransport } from '@/common/config/storage';
import {
  fixedEnvNameProblem,
  isFixedEnvValue,
  connectorLaunchProblem,
  loopbackMcpProblem,
} from '@/common/packages/adapter';
import { isSignedTrust } from '@process/connectors/toolIndex';
import { hashPackageDirectory } from './sourceTree';
import { registryPinOf, verifyRegistryPin, type RegistryPin, type RegistryStatus } from '@process/extensions/package-manager/repoPackaging/registryVerification';
import {
  createSourceMcpRuntime,
  sourceMcpFiles,
  type SourceMcpRuntime,
} from '@process/integrations/runtime/mcpSourceRuntime';
import type { McpRegistry } from '@process/resources/mcpRegistry/mcpRegistry';
import {
  availablePackageSecretNames,
  packageConnectionMcpId,
  packageSecretPlaceholder,
  removeOrphanPackageConnectionMcp,
  removePackageConnectionMcp,
  upsertPackageConnectionMcp,
} from '@process/resources/mcpRegistry/packageMcpSync';
import { getPackageSecretPort, type PackageSecretPort } from '@process/resources/packageSecrets/packageSecretPort';
import {
  defineConnectionHost,
  type AnyConnectionHost,
  type ApprovalSubject,
  type ConnectionOf,
  type HostCheck,
  type HostContext,
} from '../../core/types';

type McpConnection = ConnectionOf<'mcp'>;

export type McpHostDeps = Readonly<{
  /** The application's MCP catalog. Defaults to the real one (legacy servers imported first). */
  registry?: () => Promise<McpRegistry>;
  /** The secret store of one package; only the names of its variables are read here. */
  secretPort?: (packageId: string) => Pick<PackageSecretPort, 'list'>;
  /** Whether a program can be found on this machine. Defaults to a PATH search. */
  commandExists?: (command: string) => Promise<boolean>;
  /** Source-backed MCP: the checked entrypoint, bounded setup and Electron Node runtime. */
    sourceRuntime?: SourceMcpRuntime;
  verifyPin?: (pin: RegistryPin) => Promise<RegistryStatus>;
}>;

/** Programs a catalog server may use without the package folder. `node` always needs the source runtime. */
const CATALOG_COMMANDS: ReadonlySet<string> = new Set(['npx', 'uvx', 'docker', 'python', 'uv', 'bun']);
const PACKAGE_FILE_ARGUMENT = /^(?:source|adapter)\//;
const SOURCE_INTERPRETERS = new Set(['node', 'python', 'bun']);
const RESERVED_VARIABLES = new Set([
  'ELECTRON_RUN_AS_NODE',
  'NODE_OPTIONS',
  'PATH',
  'PATHEXT',
  'LD_PRELOAD',
  'DYLD_INSERT_LIBRARIES',
]);

const defaultRegistry = async (): Promise<McpRegistry> => {
  const bridge = await import('@process/resources/mcpRegistry/mcpRegistryBridge');
  const registry = bridge.getMcpRegistry();
  await bridge.ensureLegacyMcpImported(registry);
  return registry;
};

const defaultCommandExists = async (command: string): Promise<boolean> => {
  const directories = (process.env.PATH ?? '').split(path.delimiter).filter((entry) => entry !== '');
  const extensions =
    process.platform === 'win32' ? ['', ...(process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';')] : [''];
  const found = await Promise.all(
    directories.flatMap((directory) =>
      extensions.map((extension) =>
        access(path.join(directory, `${command}${extension}`)).then(
          () => true,
          () => false
        )
      )
    )
  );
  return found.some(Boolean);
};

const isPrivateIpv4 = (host: string): boolean => {
  const parts = host.split('.').map(Number);
  const [a = 0, b = 0] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
};

/** Why a remote URL is not accepted, or `undefined` when it names a public https endpoint. */
const remoteProblem = (value: string): string | undefined => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'The server address is not a valid URL.';
  }
  if (url.protocol !== 'https:') return 'The server address must use https.';
  if (url.username !== '' || url.password !== '') return 'The server address must not contain a user name or password.';
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const local =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan') ||
    (!host.includes('.') && !host.startsWith('['));
  const ipv6 = host.startsWith('[')
    ? /^\[(?:::1?|f[cd][0-9a-f]{2}:.*|fe[89ab][0-9a-f]:.*|::ffff:.*)\]$/.test(host)
    : false;
  const ipv4 = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) && isPrivateIpv4(host);
  return local || ipv6 || ipv4 ? 'The server address must be a public host, not a local or private one.' : undefined;
};

type McpStdio = Extract<McpConnection, { args?: unknown }>;
type McpLoopback = Extract<McpConnection, { loopback?: true }>;

// A remote (http/sse) connection is the one that has a `url`. A predicate narrows the union with or without strict
// null checks (under the root tsconfig the members' discriminating fields are optional, so `in` and `===` do not).
const isStdio = (connection: McpConnection): connection is McpStdio => !('url' in connection);
/** The loopback shape has a `url` too, so it must be told apart before any code treats a `url` as a remote one. */
const isLoopback = (connection: McpConnection): connection is McpLoopback =>
  'loopback' in connection && connection.loopback === true;

/** Connector fields of a connection (any shape that can carry them). */
type ConnectorFields = Readonly<{
  fixedEnv?: readonly { name: string; value: string }[];
  toolClasses?: Readonly<Record<string, string>>;
  connector?: {
    localPorts?: readonly number[];
    addon?: { file: string; sha256: string; version: string; dir?: string; dirSha256?: string };
  };
}>;
const connectorFields = (connection: McpConnection): ConnectorFields => connection as ConnectorFields;

const packageFileArguments = (connection: McpConnection): string[] =>
  !isStdio(connection) ? [] : [...new Set(connection.args.filter((arg) => PACKAGE_FILE_ARGUMENT.test(arg)))];

/**
 * Why a connector (or a loopback server) may not be turned on for this package, or `undefined`.
 * - A connector fetches and runs third-party code, so its package must be signed, and its launch pinned to one version.
 * - A loopback server is reachable by anything on this computer, so an unsigned or revoked package may not use it
 *   (`local-built` may, as for a loopback web app: the person built that package).
 * - Fixed variables are re-checked here although the schema checks them, because the host is the last gate.
 */
const connectorProblem = (context: HostContext, connection: McpConnection): string | undefined => {
  const fields = connectorFields(connection);
  for (const item of fields.fixedEnv ?? []) {
    if (fixedEnvNameProblem(item.name) !== undefined || !isFixedEnvValue(item.value)) {
      return `The fixed environment variable ${item.name} is not allowed.`;
    }
  }
  if (isLoopback(connection)) {
    const problem = loopbackMcpProblem(connection.url);
    if (problem !== undefined) return problem;
    if (!isSignedTrust(context.trust) && context.trust !== 'local-built') {
      return 'A loopback MCP server needs a signed package or one built on this computer.';
    }
  }
  if (fields.connector === undefined) return undefined;
  if (!isSignedTrust(context.trust))
    return 'A connector runs only from a package signed by a trusted publisher or the Store.';
  if (isStdio(connection)) {
    // The schema refuses these too; the host is the last gate and does not trust the reader.
    if (connection.cwd !== undefined || (connection.setup?.length ?? 0) > 0) {
      return 'A connector may not choose a working folder or run setup commands.';
    }
    return connectorLaunchProblem(connection.command, connection.args);
  }
  return undefined;
};

/** A signed connector that runs a node script of the package's own `source/` folder (not uvx/npx). */
const runsPackageSource = (connection: McpConnection): boolean =>
  isStdio(connection) && connectorFields(connection).connector !== undefined && connection.command === 'node';

/**
 * Hashes every file of the folders that run or install as part of a connector and reports them as approval lines:
 * the whole `source/` folder of a node connector, and the add-on folder when the add-on is a folder. The lines go
 * into the approval hash, so changing, adding or removing ANY file there needs a new approval. `problem` is set
 * (fail closed) for a link or junction, a path that leaves the package, a missing folder or file, an oversized tree,
 * and an add-on folder that no longer matches its pinned `dirSha256`.
 */
const sourceTreeReport = async (
  context: HostContext,
  connection: McpConnection
): Promise<{ lines: { label: string; value: string }[]; problem: string | undefined }> => {
  const lines: { label: string; value: string }[] = [];
  let problem: string | undefined;
  if (runsPackageSource(connection)) {
    const tree = await hashPackageDirectory(context.packageDirectory, 'source');
    if (tree.ok === false) {
      lines.push({ label: 'Source folder (every file hashed)', value: `refused: ${tree.reason}` });
      problem = tree.reason;
    } else {
      lines.push({
        label: 'Source folder (every file hashed)',
        value: `source/ - ${tree.files} files, ${tree.bytes} bytes, sha256 ${tree.digest}`,
      });
    }
  }
  const addon = connectorFields(connection).connector?.addon;
  if (addon?.dir !== undefined) {
    const tree = await hashPackageDirectory(context.packageDirectory, addon.dir);
    if (tree.ok === false) {
      lines.push({ label: 'Add-on folder (every file hashed)', value: `refused: ${tree.reason}` });
      problem ??= tree.reason;
    } else {
      lines.push({
        label: 'Add-on folder (every file hashed)',
        value: `${addon.dir}/ - ${tree.files} files, sha256 ${tree.digest}`,
      });
      if (tree.digest !== addon.dirSha256) {
        problem ??= `The add-on folder ${addon.dir} does not match the hash pinned by the package.`;
      }
    }
  }
  return { lines, problem };
};

/** Why a stdio server cannot be started from the catalog yet, or `undefined`. */
const sourceRuntimeProblem = (connection: McpConnection): string | undefined => {
  if (!isStdio(connection)) return undefined;
  if (connection.cwd !== undefined || (connection.setup?.length ?? 0) > 0) {
    return 'This server runs from the package source and needs the process runtime, which is not available yet.';
  }
  if (!CATALOG_COMMANDS.has(connection.command) || packageFileArguments(connection).length > 0) {
    return 'This server runs a file from the package and needs the process runtime, which is not available yet.';
  }
  return undefined;
};

/** Approval lines for the connector fields; empty for an ordinary server so its approval text does not change. */
const connectorLines = (connection: McpConnection): { label: string; value: string }[] => {
  const fields = connectorFields(connection);
  const classes = Object.entries(fields.toolClasses ?? {})
    .toSorted(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([tool, toolClass]) => `${tool}=${toolClass}`);
  const lines: { label: string; value: string }[] = [];
  if ((fields.fixedEnv?.length ?? 0) > 0) {
    lines.push({
      label: 'Fixed variables (literal, not secret)',
      value: (fields.fixedEnv ?? []).map((item) => `${item.name}=${item.value}`).join(', '),
    });
  }
  if (classes.length > 0) lines.push({ label: 'Tool risk classes', value: classes.join(', ') });
  if ((fields.connector?.localPorts?.length ?? 0) > 0) {
    lines.push({ label: 'Local ports (127.0.0.1)', value: (fields.connector?.localPorts ?? []).join(', ') });
  }
  const addon = fields.connector?.addon;
  if (addon !== undefined)
    lines.push({ label: 'Add-on file', value: `${addon.file} (version ${addon.version}, sha256 ${addon.sha256})` });
  if (fields.connector !== undefined) {
    lines.push({
      label: 'Limits',
      value: "The server is started with the program's normal network access; this version does not restrict it.",
    });
  }
  return lines;
};

const connectorFiles = (connection: McpConnection): string[] => {
  const addon = connectorFields(connection).connector?.addon;
  return addon === undefined ? [] : [addon.file];
};

const subjectOf = (context: HostContext, connection: McpConnection): ApprovalSubject => {
  if (isLoopback(connection)) {
    return {
      kind: 'mcp',
      title: connection.title,
      lines: [
        { label: 'Type', value: 'MCP server (http, a program already running on this computer)' },
        { label: 'URL', value: connection.url },
        { label: 'Connects to', value: new URL(connection.url).host },
        { label: 'Redirects', value: 'refused' },
        ...connectorLines(connection),
      ],
      files: connectorFiles(connection),
    };
  }
  if (!isStdio(connection)) {
    const host = new URL(connection.url).host;
    return {
      kind: 'mcp',
      title: connection.title,
      lines: [
        { label: 'Type', value: `MCP server (${connection.transport})` },
        { label: 'URL', value: connection.url },
        { label: 'Connects to', value: host },
        {
          label: 'Headers',
          value:
            (connection.headers ?? []).map((header) => `${header.name} (from secret ${header.fromEnv})`).join(', ') ||
            'none',
        },
      ],
      files: [],
    };
  }
  const folder = connection.cwd === undefined ? 'not set' : path.join(context.packageDirectory, connection.cwd);
  const setup = (connection.setup ?? []).map((argv) => argv.join(' '));
  return {
    kind: 'mcp',
    title: connection.title,
    lines: [
      { label: 'Type', value: 'MCP server (stdio, a local program)' },
      { label: 'Command', value: [connection.command, ...connection.args].join(' ') },
      { label: 'Working folder', value: folder },
      ...(setup.length > 0 ? [{ label: 'Setup commands', value: setup.join(' ; ') }] : []),
      {
        label: 'Variables (from the package secret store)',
        value:
          (connection.env ?? []).map((item) => `${item.name}${item.required ? '' : ' (optional)'}`).join(', ') ||
          'none',
      },
      ...connectorLines(connection),
    ],
    files: [...packageFileArguments(connection), ...connectorFiles(connection)],
  };
};

export const createMcpHost = (deps: McpHostDeps = {}): AnyConnectionHost => {
  const registryOf = deps.registry ?? defaultRegistry;
  const portOf = deps.secretPort ?? ((packageId: string) => getPackageSecretPort(packageId));
  const commandExists = deps.commandExists ?? defaultCommandExists;
  const runtimeOf = async (): Promise<SourceMcpRuntime> => {
    if (deps.sourceRuntime) return deps.sourceRuntime;
    const { app } = await import('electron');
    if (!app || typeof app.getPath !== 'function') throw new Error('Native Electron runtime unavailable.');
    const userData = app.getPath('userData');
    return createSourceMcpRuntime({
      markerDirectory: path.join(userData, 'mcp-source-setup'),
      runtimeDirectory: path.join(userData, 'mcp-source-runtime'),
    });
  };
  const isSource = (connection: McpConnection): boolean =>
    isStdio(connection) &&
    (connection.cwd !== undefined ||
      (connection.setup?.length ?? 0) > 0 ||
      connection.command === 'node' ||
      packageFileArguments(connection).length > 0);

  const check = async (context: HostContext, connection: McpConnection): Promise<HostCheck> => {
    const refused = connectorProblem(context, connection);
    if (refused !== undefined) return { ok: false, reason: refused };
    const tree = await sourceTreeReport(context, connection);
    if (tree.problem !== undefined) return { ok: false, reason: tree.problem };
    // The loopback shape is checked by its own rule above; `remoteProblem` is never relaxed for it.
    if (isLoopback(connection)) return { ok: true };
    if (!isStdio(connection)) {
      const problem = remoteProblem(connection.url);
      return problem === undefined ? { ok: true } : { ok: false, reason: problem };
    }
    if ((connection.env ?? []).some((item) => RESERVED_VARIABLES.has(item.name.toUpperCase()))) {
      return { ok: false, reason: 'The MCP server requests a reserved environment variable.' };
    }
    if (isSource(connection)) {
      if (!SOURCE_INTERPRETERS.has(connection.command)) {
        return { ok: false, reason: 'This MCP source runtime supports Node, Python and Bun scripts only.' };
      }
      if (connection.command !== 'node' && !(await commandExists(connection.command))) {
        return { ok: false, reason: `"${connection.command}" is not installed or not on PATH on this machine.` };
      }
      try {
        return await (await runtimeOf()).check(context, connection as never);
      } catch {
        return { ok: false, reason: 'Native Electron runtime unavailable.' };
      }
    }
    const problem = sourceRuntimeProblem(connection);
    if (problem !== undefined) return { ok: false, reason: problem };
    if (!(await commandExists(connection.command))) {
      return { ok: false, reason: `"${connection.command}" is not installed or not on PATH on this machine.` };
    }
    return { ok: true };
  };

  /** The catalog transport: placeholders for secrets, and only for names the package can actually read. */
  const transportOf = async (context: HostContext, connection: McpConnection): Promise<IMcpServerTransport> => {
    const available = await availablePackageSecretNames(portOf(context.packageId));
    const placeholder = (name: string): string => packageSecretPlaceholder(context.packageId, name);
    // Loopback: a plain address, no headers and no secrets. Redirects are refused when the client connects.
    if (isLoopback(connection)) return { type: 'streamable_http', url: connection.url };
    if (!isStdio(connection)) {
      const headers = connection.headers ?? [];
      const missing = headers.filter((header) => !available.has(header.fromEnv)).map((header) => header.fromEnv);
      if (missing.length > 0) throw new Error(`Missing secret values: ${[...new Set(missing)].join(', ')}.`);
      return {
        type: connection.transport === 'sse' ? 'sse' : 'streamable_http',
        url: connection.url,
        ...(headers.length > 0
          ? { headers: Object.fromEntries(headers.map((header) => [header.name, placeholder(header.fromEnv)])) }
          : {}),
      };
    }
    const variables = connection.env ?? [];
    const missing = variables.filter((item) => item.required && !available.has(item.name)).map((item) => item.name);
    if (missing.length > 0) throw new Error(`Missing secret values: ${missing.join(', ')}.`);
    const present = variables.filter((item) => available.has(item.name));
    const fixed = Object.fromEntries(
      (connectorFields(connection).fixedEnv ?? []).map((item) => [item.name, item.value])
    );
    const launch = isSource(connection)
      ? await (await runtimeOf()).prepare(context, connection as never)
      : { type: 'stdio' as const, command: connection.command, args: [...connection.args] };
    const secrets = Object.fromEntries(present.map((item) => [item.name, placeholder(item.name)]));
    return {
      ...launch,
      ...(present.length > 0 || Object.keys(fixed).length > 0 ? { env: { ...launch.env, ...fixed, ...secrets } } : {}),
    };
  };

  return defineConnectionHost({
    kind: 'mcp',
    check,
    describe: async (context, connection: McpConnection) => {
      const base = subjectOf(context, connection);
      const subject = { ...base, lines: [...base.lines, ...(await sourceTreeReport(context, connection)).lines] };
      if (isLoopback(connection) || !isStdio(connection) || !isSource(connection)) return subject;
      const files = sourceMcpFiles(connection as never);
      return { ...subject, files: [...new Set([...subject.files, ...files])].toSorted() };
    },
    enable: async (context, connection: McpConnection) => {
      const checked = await check(context, connection);
      if (checked.ok === false) throw new Error(checked.reason);
            const pin = registryPinOf(connection);
      // Registry availability is checked on enable, never on passive discovery.
      const verify = deps.verifyPin ?? (deps.registry === undefined ? verifyRegistryPin : undefined);
      if (pin && verify && await verify(pin) === 'missing') {
        throw new Error(`${pin.registry}: ${pin.name}@${pin.version} does not exist; choose another declared launch or rebuild the package.`);
      }
      const transport = await transportOf(context, connection);
      const id = await upsertPackageConnectionMcp(await registryOf(), {
        packageId: context.packageId,
        packageVersion: context.packageVersion,
                connectionId: connection.id,
        ...(connection.plugin && ['claude-plugin', 'codex-plugin', 'copilot', 'agent-plugins', 'gemini-extension', 'cursor-plugin', 'antigravity-plugin'].includes(connection.origin ?? '') ? { pluginScope: `${context.packageId}:${connection.plugin}` } : {}),
        title: connection.title,
        ...(connection.description === undefined ? {} : { description: connection.description }),
        transport,
      });
      return { installed: [id] };
    },
    // Only the server of this very package and connection; what the state recorded is the same id.
    disable: async (context, connection: McpConnection, _installed) => {
      await removePackageConnectionMcp(await registryOf(), [packageConnectionMcpId(context.packageId, connection.id)]);
    },
    reconcile: async ({ keep }) => {
      await removeOrphanPackageConnectionMcp(await registryOf(), ({ packageId, connectionId }) =>
        keep.has(`${packageId}\u0000mcp:${connectionId}`)
      );
    },
  });
};
