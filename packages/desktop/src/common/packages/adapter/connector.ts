/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Connector metadata of an `mcp` connection (docs/platform/connectors-design.md sections 3.2, 3.5, 7, work items
 * C1 to C3). Everything here is pure data validation; nothing starts a program, opens a socket or reads a file.
 *
 * - `fixedEnv`: literal, non-secret environment variables (for example `DISABLE_TELEMETRY=true`). A secret never goes
 *   here; it stays a name in `env` and is resolved in Main. Names that change how a program is found, loaded or routed
 *   (PATH, loader, interpreter, proxy, package index and certificate variables) are refused.
 * - `toolClasses`: the signed declaration of how risky each tool of the server is. It only has force when the package
 *   trust tier is signed (decided by `process/connectors/toolClass.ts`).
 * - `connector`: category, the loopback ports the connector talks to, setup step ids and a pinned add-on file.
 * - loopback MCP address: `http://127.0.0.1:<port>[/path]` only, a separate shape that never relaxes the https rules
 *   of a remote server.
 */

import { z } from 'zod';
import { ENV_KEY, findLaunchProblem, packagePath } from './primitives';

/** Risk classes of a connector tool, from least to most dangerous. */
export const CONNECTOR_TOOL_CLASSES = ['read', 'write', 'destructive', 'code-execution'] as const;
export type ConnectorToolClass = (typeof CONNECTOR_TOOL_CLASSES)[number];

/** Rank used to compare classes: a higher number is more dangerous. */
export const toolClassRank = (value: ConnectorToolClass): number => CONNECTOR_TOOL_CLASSES.indexOf(value);

/** Step ids of the guided setup. Text for each step comes from i18n keys, never from the package. */
export const CONNECTOR_SETUP_STEPS = [
  'detect-app',
  'check-runner',
  'install-addon',
  'start-server',
  'verify',
  'keys',
] as const;
export type ConnectorSetupStep = (typeof CONNECTOR_SETUP_STEPS)[number];

const RESERVED_ENV_NAMES: ReadonlySet<string> = new Set([
  'ELECTRON_RUN_AS_NODE',
  'NODE_OPTIONS',
  'PATH',
  'PATHEXT',
  'LD_PRELOAD',
  'DYLD_INSERT_LIBRARIES',
  'COMSPEC',
  'SYSTEMROOT',
  'WINDIR',
  'TEMP',
  'TMP',
  'TMPDIR',
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'NO_PROXY',
]);
/** Prefixes that redirect a package index, an interpreter, a loader or a certificate store. */
const RISKY_ENV_PREFIXES = [
  'UV_',
  'PIP_',
  'NPM_',
  'NODE_',
  'PYTHON',
  'LD_',
  'DYLD_',
  'SSL_',
  'REQUESTS_',
  'CURL_',
  'BUN_',
  'DOCKER_',
];
/** A name that looks like a credential belongs in `env` (resolved from the secret store), not in `fixedEnv`. */
const SECRET_LOOKING_NAME = /TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|_KEY|KEY_|^KEY$/u;

/** Why a name may not be a fixed environment variable, or `undefined` when it may. */
export const fixedEnvNameProblem = (name: string): string | undefined => {
  const upper = name.toUpperCase();
  if (RESERVED_ENV_NAMES.has(upper) || RISKY_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix))) {
    return 'reserved environment variable';
  }
  if (SECRET_LOOKING_NAME.test(upper)) {
    return 'secret-looking name: declare it in env so its value stays in the secret store';
  }
  return undefined;
};

/** Longest literal value of a fixed variable. */
export const MAX_FIXED_ENV_VALUE = 200;
const FIXED_ENV_VALUE = /^[A-Za-z0-9._:/=+,-]*$/u;
const PLACEHOLDER_SCHEME = 'package-secret:';

/** True for a value a package may fix: a short literal token that cannot be read as a secret placeholder or credential URL. */
export const isFixedEnvValue = (value: string): boolean =>
  value.length <= MAX_FIXED_ENV_VALUE &&
  FIXED_ENV_VALUE.test(value) &&
  !value.toLowerCase().startsWith(PLACEHOLDER_SCHEME);

export const fixedEnvEntry = z
  .object({
    name: z
      .string()
      .max(64)
      .regex(ENV_KEY)
      .refine((name) => fixedEnvNameProblem(name) === undefined, 'not allowed as a fixed environment variable'),
    value: z.string().max(MAX_FIXED_ENV_VALUE).refine(isFixedEnvValue, 'must be a short literal token'),
  })
  .strict();
export type FixedEnvEntry = z.infer<typeof fixedEnvEntry>;

const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/u;
export const toolClassesSchema = z
  .record(z.string().regex(TOOL_NAME), z.enum(CONNECTOR_TOOL_CLASSES))
  .refine((value) => Object.keys(value).length <= 64, 'at most 64 tools');
export type ToolClassDeclaration = z.infer<typeof toolClassesSchema>;

const SHA256_HEX = /^[0-9a-f]{64}$/u;
const ADDON_VERSION = /^[0-9][0-9A-Za-z.+-]{0,39}$/u;

/**
 * A file shipped inside the package whose bytes must match `sha256` before the person is told to install it.
 *
 * An add-on that is a folder (a Python package) also names that folder in `dir` and pins the digest of the whole
 * folder in `dirSha256` (format: `process/integrations/connections/hosts/exec/sourceTree.ts`). `file` is then the
 * main file inside `dir`. The host refuses to turn the connection on when the folder no longer matches the pin, and
 * the folder digest is part of the approval, so a changed, added or removed file needs a new approval.
 */
export const connectorAddonSchema = z
  .object({
    file: packagePath.refine((value) => value.startsWith('source/'), 'the add-on must live below source/'),
    sha256: z.string().regex(SHA256_HEX),
    version: z.string().regex(ADDON_VERSION),
    dir: packagePath
      .refine((value) => value.startsWith('source/'), 'the add-on folder must live below source/')
      .optional(),
    dirSha256: z.string().regex(SHA256_HEX).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if ((value.dir === undefined) !== (value.dirSha256 === undefined)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dirSha256'],
        message: 'dir and dirSha256 must be given together',
      });
    }
    if (value.dir !== undefined && !value.file.startsWith(`${value.dir}/`)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['file'], message: 'file must be inside dir' });
    }
  });
export type ConnectorAddon = z.infer<typeof connectorAddonSchema>;

export const connectorMetadataSchema = z
  .object({
    category: z.literal('connector'),
    /** Loopback ports of the local app this connector talks to (shown in the approval; never opened by the host). */
    localPorts: z.array(z.number().int().min(1024).max(65535)).max(4).optional(),
    setupSteps: z.array(z.enum(CONNECTOR_SETUP_STEPS)).max(12).optional(),
    addon: connectorAddonSchema.optional(),
  })
  .strict();
export type ConnectorMetadata = z.infer<typeof connectorMetadataSchema>;

/* ---------------------------------------------------------------- loopback MCP address */

/** The only host a loopback MCP connection may name. `localhost` is refused: a name can resolve elsewhere. */
export const LOOPBACK_MCP_HOST = '127.0.0.1';
const MAX_LOOPBACK_MCP_URL = 200;
const LOOPBACK_MCP_URL = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{3,4})(\/[A-Za-z0-9._~/-]*)?$/u;

/**
 * Why `value` is not a loopback MCP address, or `undefined`. Accepted: `http://127.0.0.1:<port>[/path]` with a port
 * from 1024 to 65535. Refused: any other host (localhost, 0.0.0.0, [::1], numeric forms of 127.0.0.1, names), user
 * info, a missing or low port, a query, a fragment, and a path with `..` or `//`. Redirects are refused at connect time.
 */
export const loopbackMcpProblem = (value: string): string | undefined => {
  if (value.length > MAX_LOOPBACK_MCP_URL) return 'The loopback address is too long.';
  const match = LOOPBACK_MCP_URL.exec(value);
  if (match === null) return 'A loopback MCP address must be http://127.0.0.1:<port>[/path].';
  const port = Number(match[1]);
  if (port < 1024 || port > 65535) return 'The loopback port must be between 1024 and 65535.';
  const pathPart = match[2] ?? '';
  if (pathPart.includes('//') || pathPart.split('/').includes('..')) return 'The loopback path is not allowed.';
  return undefined;
};

export const isLoopbackMcpUrl = (value: string): boolean => loopbackMcpProblem(value) === undefined;

/** The port of a loopback MCP address; `undefined` when the address is not one. */
export const loopbackMcpPort = (value: string): number | undefined =>
  isLoopbackMcpUrl(value) ? Number(LOOPBACK_MCP_URL.exec(value)?.[1]) : undefined;

export const loopbackMcpUrl = z.string().max(MAX_LOOPBACK_MCP_URL).refine(isLoopbackMcpUrl, {
  message: 'must be http://127.0.0.1:<port>[/path]',
});

/* ---------------------------------------------------------------- pinned launch */

const UVX_PIN = /^[A-Za-z0-9][A-Za-z0-9._-]*(?:@|==)[0-9]+(?:\.[0-9]+){2,3}(?:[A-Za-z0-9.+-]*)$/u;
const NPX_PIN = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?$/u;

/**
 * Why a connector's launch is not pinned to one exact version, or `undefined`. A connector may start a server only
 * with `uvx` or `npx`, and the package it fetches must carry an exact version (`name@1.2.3`, or `name==1.2.3` for
 * uvx). `latest`, ranges and a bare name are refused, so a registry change cannot swap the code that runs. This does
 * not verify the downloaded artifact: the registry is trusted for the pinned version only.
 */
export const unpinnedLaunchProblem = (command: string, args: readonly string[]): string | undefined => {
  if (command !== 'uvx' && command !== 'npx') return 'A connector may only start a server with uvx or npx.';
  const launch = findLaunchProblem(command, args);
  if (launch !== undefined) return launch.reason;
  const fromIndex = args.indexOf('--from');
  const spec = fromIndex >= 0 ? args[fromIndex + 1] : args.find((arg) => !arg.startsWith('-'));
  if (spec === undefined) return 'The connector does not name a package to start.';
  return (command === 'uvx' ? UVX_PIN : NPX_PIN).test(spec)
    ? undefined
    : `The package "${spec}" is not pinned to an exact version.`;
};

/** A script of the package's own `source/` folder: relative, forward slashes, a Node file extension, no `..`. */
const SOURCE_SCRIPT = /^source\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.(?:mjs|cjs|js)$/u;

/** Why `args` do not start a Node script shipped in the package's `source/` folder, or `undefined`. */
export const sourceScriptProblem = (args: readonly string[]): string | undefined => {
  const entry = args[0];
  if (
    entry === undefined ||
    !SOURCE_SCRIPT.test(entry) ||
    entry.split('/').some((part) => part === '..' || part === '.')
  ) {
    return 'A node connector must start a .js, .mjs or .cjs script below source/.';
  }
  const launch = findLaunchProblem('node', args);
  if (launch !== undefined) return launch.reason;
  return args.slice(1).some((arg) => arg.startsWith('-') || arg.includes('/'))
    ? 'A node connector takes plain arguments only (no flags, no paths).'
    : undefined;
};

/**
 * Why a connector's launch is not allowed, or `undefined`. `uvx` and `npx` stay exactly as `unpinnedLaunchProblem`
 * says (an exact version, nothing else). `node` is accepted only for a script the signed package ships below
 * `source/`: the host hashes that whole folder into the approval and runs a verified copy (`mcpSourceRuntime`).
 * `cwd` and `setup` stay refused for every connector, and `python`, `bun`, `uv` and `docker` are never allowed.
 */
export const connectorLaunchProblem = (command: string, args: readonly string[]): string | undefined =>
  command === 'node' ? sourceScriptProblem(args) : unpinnedLaunchProblem(command, args);
