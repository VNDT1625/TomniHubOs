import type { DataRootFs } from '@process/connectors/blender/policy/dataRoots';
import type { PathResolver, ResolvedPath } from '@process/connectors/blender/policy/pathResolver';
import { foldPath, separatorOf, type PathPlatform } from '@process/connectors/blender/policy/pathSyntax';

/**
 * In-memory file system used by the path gate and data folder tests. It models exactly what the gate needs and what the
 * shared vectors describe (`source/contract/path-gate-vectors.json`, field `fs`): directories, files, links (symlinks
 * and junctions) and read-only folders, with Windows case folding. The Python runner implements the same semantics.
 *
 * Link rule: every prefix of a path is looked up as a link, shortest first; a hit replaces the prefix with its target and
 * starts again (at most 40 times). A link whose target does not exist is dangling and makes the whole path unresolvable.
 */
export type VirtualFsSpec = {
  dirs?: readonly string[];
  files?: readonly string[];
  links?: Readonly<Record<string, string>>;
  /** Folders (and everything below) where a write probe fails. */
  readOnly?: readonly string[];
};

export type VirtualFs = {
  resolver: PathResolver;
  fs: DataRootFs;
  dirs: () => string[];
  files: () => string[];
};

export const createVirtualFs = (platform: PathPlatform, spec: VirtualFsSpec): VirtualFs => {
  const sep = separatorOf(platform);
  const fold = (value: string): string => foldPath(value, platform);
  const dirs = new Map<string, string>();
  const files = new Map<string, string>();
  const links = new Map<string, string>();

  const split = (value: string): { root: string; segments: string[] } => {
    const rootMatch = platform === 'win32' ? /^(?:[A-Za-z]:\\|\\\\)/u.exec(value) : /^\//u.exec(value);
    const root = rootMatch === null ? '' : rootMatch[0];
    return {
      root,
      segments: value
        .slice(root.length)
        .split(sep)
        .filter((part) => part !== ''),
    };
  };
  const join = (root: string, segments: readonly string[]): string => `${root}${segments.join(sep)}`;
  const addDir = (value: string): void => {
    const { root, segments } = split(value);
    if (root === '') return;
    if (!dirs.has(fold(root))) dirs.set(fold(root), root);
    for (let index = 1; index <= segments.length; index += 1) {
      const prefix = join(root, segments.slice(0, index));
      if (!dirs.has(fold(prefix)) && !files.has(fold(prefix))) dirs.set(fold(prefix), prefix);
    }
  };
  const addFile = (value: string): void => {
    const { root, segments } = split(value);
    addDir(join(root, segments.slice(0, -1)));
    files.set(fold(value), value);
  };
  for (const dir of spec.dirs ?? []) addDir(dir);
  for (const file of spec.files ?? []) addFile(file);
  for (const [source, target] of Object.entries(spec.links ?? {})) {
    const { root, segments } = split(source);
    addDir(join(root, segments.slice(0, -1)));
    links.set(fold(source), target);
  }
  const exists = (value: string): boolean => dirs.has(fold(value)) || files.has(fold(value)) || links.has(fold(value));

  const canonicalize = (input: string): string | undefined => {
    let current = input;
    for (let guard = 0; guard < 40; guard += 1) {
      const { root, segments } = split(current);
      let replaced = false;
      for (let index = 1; index <= segments.length && !replaced; index += 1) {
        const target = links.get(fold(join(root, segments.slice(0, index))));
        if (target === undefined) continue;
        if (!exists(target)) return undefined;
        const parsed = split(target);
        current = join(parsed.root, [...parsed.segments, ...segments.slice(index)]);
        replaced = true;
      }
      if (!replaced) return current;
    }
    return undefined;
  };

  const resolver: PathResolver = async (normalized) => {
    const canonical = canonicalize(normalized);
    if (canonical === undefined) return undefined;
    const { root, segments } = split(canonical);
    for (let length = segments.length; length >= 0; length -= 1) {
      const prefix = join(root, segments.slice(0, length));
      const dirSpelling = dirs.get(fold(prefix));
      const fileSpelling = files.get(fold(prefix));
      if (dirSpelling === undefined && fileSpelling === undefined) continue;
      if (length === segments.length) {
        const result: ResolvedPath =
          fileSpelling !== undefined
            ? { canonical: fileSpelling, exists: 'file' }
            : { canonical: dirSpelling ?? prefix, exists: 'dir' };
        return result;
      }
      if (fileSpelling !== undefined) return undefined;
      const base = dirSpelling ?? prefix;
      return {
        canonical: `${base}${base.endsWith(sep) ? '' : sep}${segments.slice(length).join(sep)}`,
        exists: 'none',
      };
    }
    return undefined;
  };

  const fsPort: DataRootFs = {
    mkdirp: async (directory) => {
      const canonical = canonicalize(directory);
      if (canonical === undefined) throw new Error('unresolvable');
      const { root, segments } = split(canonical);
      for (let index = 1; index <= segments.length; index += 1) {
        const prefix = join(root, segments.slice(0, index));
        if (files.has(fold(prefix))) throw new Error('not a directory');
        if (!dirs.has(fold(prefix))) dirs.set(fold(prefix), prefix);
      }
    },
    probeWritable: async (directory) => {
      const canonical = canonicalize(directory);
      if (canonical === undefined) return false;
      const writableRoot = (spec.readOnly ?? []).every((blocked) => {
        const folded = fold(canonical);
        const base = fold(blocked);
        return !(folded === base || folded.startsWith(base.endsWith(sep) ? base : base + sep));
      });
      return writableRoot;
    },
  };

  return { resolver, fs: fsPort, dirs: () => [...dirs.values()], files: () => [...files.values()] };
};
