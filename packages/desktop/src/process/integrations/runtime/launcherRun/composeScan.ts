/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Static check of a Docker Compose file before it may be approved or run (docs/platform/repotopackage-design.md
 * section 10.12). A compose file is configuration for a program with the rights of the Docker engine, so Tomny refuses
 * the few settings that hand the host over (privileged, host namespaces, the engine socket, mounts outside the package,
 * files the approval hash does not cover) and every published port that is not bound to the loopback address.
 *
 * This is a line scan, not a YAML parser, on purpose: it is small, has no dependency, and fails closed. A line it
 * cannot classify as safe in these categories is not "understood"; the person still sees the whole command and the
 * file is part of the approval hash. The scan only ever adds refusals; it never grants anything.
 */

export const MAX_COMPOSE_BYTES = 256 * 1024;
const MAX_ITEMS = 20;

export type ComposeScan = Readonly<{
  /** Reasons the file cannot run. Empty means no refused setting was found. */
  problems: readonly string[];
  /** Short-syntax port mappings, as written. */
  ports: readonly string[];
  /** Image names, as written. */
  images: readonly string[];
}>;

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const HOST_NAMESPACE_KEYS = /^(network_mode|pid|ipc|userns_mode|uts)\s*:\s*["']?host\b/iu;
const HOST_POWER_KEYS = /^(privileged\s*:\s*["']?true\b|cap_add\s*:|devices\s*:|security_opt\s*:)/iu;
const ENGINE_SOCKET = /docker\.sock|docker_engine/iu;
const FILE_REFERENCE_KEYS = /^(include|extends)\s*:/iu;
const PATH_KEY = /^-?\s*(file|context|source|path|env_file)\s*:\s*["']?(.*?)["']?\s*$/iu;
const BIND_ITEM = /^-\s*["']?([^:"'\s]+):/u;
const PORT_ITEM = /^-\s*["']?(.+?)["']?\s*$/u;
const PORT_SHAPE = /^(?:(\[[0-9a-f:]+\]|[0-9a-z.]+):)?(\d+(?:-\d+)?)(?::(\d+(?:-\d+)?))?(?:\/(?:tcp|udp))?$/iu;
const BACKSLASH = String.fromCodePoint(92);

const isOutsidePath = (value: string): boolean => {
  const text = value.trim();
  return (
    text.startsWith('/') ||
    text.startsWith('~') ||
    text.startsWith(BACKSLASH) ||
    text.startsWith('$') ||
    /^[A-Za-z]:/u.test(text) ||
    text.split(/[/\x5c]/u).includes('..')
  );
};

const stripComment = (line: string): string => line.replace(/(^|\s)#.*$/u, '').trimEnd();

const portProblem = (raw: string): string | undefined => {
  const match = PORT_SHAPE.exec(raw.trim());
  if (match === null) return `The port mapping "${raw}" is not in a form Tomny can check; write "127.0.0.1:8080:80".`;
  const host = match[1];
  if (host !== undefined && LOOPBACK_HOSTS.has(host.toLowerCase())) return undefined;
  return `The port mapping "${raw}" would be reachable from other computers; write it as "127.0.0.1:${raw}".`;
};

/** Returns what is wrong with the text of a compose file, and the ports and images it names. */
export const scanComposeFile = (text: string): ComposeScan => {
  const problems = new Set<string>();
  const ports: string[] = [];
  const images: string[] = [];
  let portsIndent = -1;
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = stripComment(rawLine);
    const trimmed = line.trim();
    if (trimmed === '') continue;
    const indent = line.length - line.trimStart().length;

    if (portsIndent >= 0 && indent <= portsIndent && !trimmed.startsWith('-')) portsIndent = -1;
    if (portsIndent >= 0) {
      const item = PORT_ITEM.exec(trimmed);
      if (item !== null && trimmed.startsWith('-')) {
        const mapping = item[1] ?? '';
        if (/^(target|published|host_ip|protocol|mode)\s*:/u.test(mapping)) {
          problems.add('Long-form port mappings are not supported; write each as "127.0.0.1:8080:80".');
        } else {
          if (ports.length < MAX_ITEMS) ports.push(mapping);
          const issue = portProblem(mapping);
          if (issue !== undefined) problems.add(issue);
        }
      }
      continue;
    }

    const portsLine = /^ports\s*:\s*(.*)$/iu.exec(trimmed);
    if (portsLine !== null) {
      const rest = (portsLine[1] ?? '').trim();
      if (rest === '') {
        portsIndent = indent;
      } else if (rest.startsWith('[') && rest.endsWith(']')) {
        for (const part of rest
          .slice(1, -1)
          .split(',')
          .map((entry) => entry.trim().replace(/^["']|["']$/gu, ''))
          .filter((entry) => entry !== '')) {
          if (ports.length < MAX_ITEMS) ports.push(part);
          const issue = portProblem(part);
          if (issue !== undefined) problems.add(issue);
        }
      } else {
        problems.add('The ports list is not in a form Tomny can check; write each as "127.0.0.1:8080:80".');
      }
      continue;
    }

    const image = /^image\s*:\s*["']?([^\s"']+)/iu.exec(trimmed);
    if (image !== null && images.length < MAX_ITEMS) images.push(image[1] ?? '');

    if (HOST_NAMESPACE_KEYS.test(trimmed)) problems.add('The file asks for the host network or host namespaces.');
    if (HOST_POWER_KEYS.test(trimmed)) problems.add('The file asks for extra host power (privileged, capabilities, devices).');
    if (ENGINE_SOCKET.test(trimmed)) problems.add('The file mounts the Docker engine socket.');
    if (FILE_REFERENCE_KEYS.test(trimmed)) {
      problems.add('The file includes or extends other files, which the approval does not cover.');
    }
    const pathKey = PATH_KEY.exec(trimmed);
    if (pathKey !== null && isOutsidePath(pathKey[2] ?? '')) {
      problems.add(`The file points outside the package (${pathKey[1] ?? 'path'}: ${pathKey[2] ?? ''}).`);
    }
    if (/^-\s*["']?[A-Za-z]:[/\x5c]/u.test(trimmed)) problems.add('The file mounts a drive path outside the package.');
    const bind = BIND_ITEM.exec(trimmed);
    if (bind !== null && isOutsidePath(bind[1] ?? '') && !/^\d/u.test(bind[1] ?? '')) {
      problems.add(`The file mounts a folder outside the package (${bind[1] ?? ''}).`);
    }
  }
  return { problems: [...problems], ports, images };
};
