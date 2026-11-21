/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Ports of the connect flow (docs/platform/connectors-design.md section 4.4). Everything that touches the computer
 * (run a program, write into the app's folders, start the app, open a socket) is behind these small functions, so the
 * orchestration is tested with fakes and the real implementations (`nodePorts.ts`) stay in one reviewed place.
 */

import type { LoopbackReport } from '../loopbackProbe';

export type IdentityResult =
  | Readonly<{ kind: 'ours'; blenderVersion?: string }>
  /** Something answered but it is not the pinned add-on (another program, another add-on, another protocol). */
  | Readonly<{ kind: 'not-ours' }>
  | Readonly<{ kind: 'no-answer' }>;

export type InstallRequest = Readonly<{
  /** Absolute path of the Blender executable chosen in the plan (verified by the installed-app probe). */
  executable: string;
  /** The add-on bytes, already read from the signed package and hash checked by the caller. */
  addon: Buffer;
  /** The pinned hash; the port checks it again on the staged file and on the installed file. */
  sha256: string;
  /** Python module name the add-on is installed under (`blender_mcp`). */
    module: string;
  /** Signed add-on directory for the Tomny bridge; entire tree is rehashed before and after staging. */
  addonDirectory?: string;
  addonDirSha256?: string;
  /** One-use path to the private pairing provision file; its key is never in argv. */
  provisionFile?: string;

  /** Major and minor version of Blender, used to protect a never-opened Blender from a headless preference save. */
  version: Readonly<{ major: number; minor: number }>;
  signal: AbortSignal;
}>;

export type InstallOutcome =
  | Readonly<{ ok: true; alreadyEnabled: boolean }>
  | Readonly<{
      ok: false;
      stage: 'install' | 'enable';
      /** The pinned file is in Blender's add-ons folder even though the run failed after that. */
      installed: boolean;
    }>;

export type AddonInstallState = Readonly<{
  state: 'missing' | 'current' | 'different' | 'unknown';
  /** The add-ons folder shown to the person; where known before Blender runs. */
  folder: string;
}>;

export type WarmRequest = Readonly<{
  command: string;
  args: readonly string[];
  fixedEnv: Readonly<Record<string, string>>;
  signal: AbortSignal;
}>;

export type ConnectPorts = Readonly<{
  /** Runs `<executable> --version` (reads the version, loads no add-on) and returns its standard output. */
  blenderVersionText: (executable: string, signal: AbortSignal) => Promise<string | undefined>;
  isBlenderRunning: () => Promise<boolean>;
  /** Read only: looks for the add-on file in the add-ons folder of the given version (or any version when unknown). */
  addonInstallState: (
    sha256: string,
    version: string | undefined,
    module?: 'blender_mcp' | 'tomni_bridge'
  ) => Promise<AddonInstallState>;
  /** Writes into Blender's own folders and preferences by running Blender in the background. */
  installAndEnable: (request: InstallRequest) => Promise<InstallOutcome>;
  /** Opens the app as a normal window, detached; true when the process started. */
  launchApp: (executable: string) => Promise<boolean>;
  /** Fetches the pinned server package into the runner's cache without starting the server; true on success. */
  warmRunner: (request: WarmRequest) => Promise<boolean>;
  listener: (port: number) => Promise<LoopbackReport>;
  identity: (port: number, signal: AbortSignal) => Promise<IdentityResult>;
  sleep: (milliseconds: number, signal: AbortSignal) => Promise<void>;
}>;

/** A content-free record of one step; never carries a path, an argument, an output line or a secret. */
export type ConnectAuditEvent = Readonly<{
  runId: string;
  packageId: string;
  connectionId: string;
  step: string;
  outcome: 'started' | 'done' | 'skipped' | 'failed' | 'cancelled';
  code?: string;
}>;
