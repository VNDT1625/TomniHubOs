/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The Blender path gate (design 3.9 and task T6). Every path a tool or operator names goes through here, on the Main
 * side before the job runs and again, with the Python mirror, inside the add-on. The answer is one of three:
 *
 * - `allow`: the path, resolved, lies inside an allowed root (the app data folder or the conversation's workspace).
 *   The verdict carries the resolved path to hand to Blender and the lowest consent class the access implies.
 * - `ask`: outside every root but not forbidden. Ask the person each time, showing the resolved path; a yes becomes
 *   `grant.once` for exactly that job and never widens the roots. With nobody to ask (cron, workflow) it is refused.
 * - `deny`: forbidden outright, with no question: malformed or dangerous spelling, UNC and device paths, script and
 *   executable files, deny zones (system, Tomni data, Blender configuration, credentials), a link that leaves its root,
 *   a library link from outside the roots.
 *
 * Roots are given by Main only. Nothing in a request can add one. The check is a snapshot (see `pathResolver.ts`).
 */

import type { PathRoot, PathRootKind } from './dataRoots';
import type { PathResolver } from './pathResolver';
import {
  checkResolvedSyntax,
  hasScriptExtension,
  isInsidePath,
  parsePathSyntax,
  type PathDenyReason,
  type PathPlatform,
} from './pathSyntax';

/**
 * What the caller means to do with the path:
 * `read` (import, open, load), `write` (produce this file; an existing file makes it an overwrite), `overwrite`
 * (replace or save over a file even if it cannot be seen yet, for example saving the current .blend) and `link`
 * (append or link a library; only allowed inside a root).
 */
export type PathAction = 'read' | 'write' | 'overwrite' | 'link';

/** Consent classes of the connector gate that a path implies; the gate takes the highest of this and its own. */
export type PathClass = 'read' | 'write' | 'destructive';

export type PathGateConfig = Readonly<{
  platform: PathPlatform;
  /** Resolved roots, from Main. */
  roots: readonly PathRoot[];
  /** Resolved deny zones. */
  zones: readonly string[];
  resolver: PathResolver;
}>;

export type PathRequest = Readonly<{
  path: unknown;
  action: PathAction;
  /** Relative paths are joined to this absolute folder (the tools take names relative to a root). */
  base?: string;
  /** True in cron and workflow runs, where nobody can answer a question. */
  automation?: boolean;
}>;

export type PathDenyCode = 'PATH_DENIED' | 'AUTOMATION_REFUSED';

export type PathVerdict =
  | Readonly<{ decision: 'allow'; path: string; root: PathRootKind; minClass: PathClass }>
  | Readonly<{ decision: 'ask'; path: string; action: 'read' | 'write' | 'overwrite'; minClass: PathClass }>
  | Readonly<{ decision: 'deny'; code: PathDenyCode; reason: PathDenyReason }>;

const denied = (reason: PathDenyReason): PathVerdict => ({ decision: 'deny', code: 'PATH_DENIED', reason });

const samePath = (left: string, right: string, platform: PathPlatform): boolean =>
  isInsidePath(left, right, platform) && isInsidePath(right, left, platform);

/**
 * A zone refuses its whole subtree except where a root that lies strictly inside the zone covers the path. That
 * exception exists for the data folder Tomni itself puts under `<userData>` when `Documents` is unusable and for the
 * built-in workspace; it does not exist for any root that merely contains the zone (a workspace set to the home folder
 * still cannot reach `.ssh`).
 */
const zoneRefuses = (canonical: string, config: PathGateConfig): boolean =>
  config.zones.some((zone) => {
    if (!isInsidePath(canonical, zone, config.platform)) return false;
    return !config.roots.some(
      (root) =>
        isInsidePath(canonical, root.path, config.platform) &&
        isInsidePath(root.path, zone, config.platform) &&
        !samePath(root.path, zone, config.platform)
    );
  });

const classOf = (action: 'read' | 'write' | 'overwrite' | 'link'): PathClass =>
  action === 'read' ? 'read' : action === 'overwrite' ? 'destructive' : 'write';

export const checkPath = async (config: PathGateConfig, request: PathRequest): Promise<PathVerdict> => {
  const { platform } = config;
  const syntax = parsePathSyntax(request.path, platform, request.base);
  if (syntax.ok === false) return denied(syntax.reason);
  if (hasScriptExtension(syntax.path, platform)) return denied('script-extension');

  let resolved: Awaited<ReturnType<PathResolver>>;
  try {
    resolved = await config.resolver(syntax.path);
  } catch {
    return denied('unresolvable');
  }
  if (resolved === undefined) return denied('unresolvable');
  const real = checkResolvedSyntax(resolved.canonical, platform);
  if (real.ok === false) return denied(real.reason);
  const canonical = real.path;
  if (hasScriptExtension(canonical, platform)) return denied('script-extension');
  if (zoneRefuses(canonical, config)) return denied('zone');

  const hit = config.roots.find((root) => isInsidePath(canonical, root.path, platform));
  let action: 'read' | 'write' | 'overwrite' | 'link' = request.action;
  if (action === 'write') {
    if (resolved.exists === 'dir') return denied('is-directory');
    if (resolved.exists === 'file') action = 'overwrite';
  }
  if (hit !== undefined) {
    if (action === 'overwrite' && resolved.exists === 'dir') return denied('is-directory');
    return { decision: 'allow', path: canonical, root: hit.kind, minClass: classOf(action) };
  }

  // Spelled inside a root but resolving outside it: a link or junction leaves the root.
  if (config.roots.some((root) => isInsidePath(syntax.path, root.path, platform))) return denied('link-escape');
  if (action === 'link') return denied('link-outside-root');
  if (action === 'overwrite' && resolved.exists === 'dir') return denied('is-directory');
  if (request.automation === true) return { decision: 'deny', code: 'AUTOMATION_REFUSED', reason: 'outside-root' };
  return { decision: 'ask', path: canonical, action, minClass: classOf(action) };
};
