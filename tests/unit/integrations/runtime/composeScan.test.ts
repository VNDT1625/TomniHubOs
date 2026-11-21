import { describe, expect, it } from 'vitest';
import { scanComposeFile } from '@process/integrations/runtime/launcherRun/composeScan';

const SAFE = `
services:
  web:
    image: ghcr.io/acme/web:1.2
    ports:
      - "127.0.0.1:8080:80"
      - 127.0.0.1:9090:9090/tcp
    volumes:
      - ./data:/data
      - cache:/cache
    environment:
      - MODE=prod
  db:
    image: postgres:16
    ports: ["localhost:5432:5432"]
volumes:
  cache: {}
`;

describe('compose file scan', () => {
  it('accepts loopback ports and package-relative mounts, and lists images and ports', () => {
    const scan = scanComposeFile(SAFE);
    expect(scan.problems).toEqual([]);
    expect(scan.images).toEqual(['ghcr.io/acme/web:1.2', 'postgres:16']);
    expect(scan.ports).toEqual(['127.0.0.1:8080:80', '127.0.0.1:9090:9090/tcp', 'localhost:5432:5432']);
  });

  it.each([
    ['a port open to the network', 'services:\n  a:\n    ports:\n      - "8080:80"\n'],
    ['a bare container port', 'services:\n  a:\n    ports:\n      - 3000\n'],
    ['an all-interfaces address', 'services:\n  a:\n    ports:\n      - "0.0.0.0:8080:80"\n'],
    ['an inline port list', 'services:\n  a:\n    ports: ["8080:80"]\n'],
    ['a long-form port', 'services:\n  a:\n    ports:\n      - target: 80\n        published: 8080\n'],
    ['privileged', 'services:\n  a:\n    privileged: true\n'],
    ['host network', 'services:\n  a:\n    network_mode: host\n'],
    ['host pid', 'services:\n  a:\n    pid: "host"\n'],
    ['capabilities', 'services:\n  a:\n    cap_add:\n      - SYS_ADMIN\n'],
    ['the engine socket', 'services:\n  a:\n    volumes:\n      - /var/run/docker.sock:/var/run/docker.sock\n'],
    ['an absolute mount', 'services:\n  a:\n    volumes:\n      - /etc:/host-etc\n'],
    ['a home mount', 'services:\n  a:\n    volumes:\n      - ~/.ssh:/ssh\n'],
    ['a parent mount', 'services:\n  a:\n    volumes:\n      - ../secrets:/s\n'],
    ['a drive mount', 'services:\n  a:\n    volumes:\n      - "C:/Users:/u"\n'],
    ['a variable mount', 'services:\n  a:\n    volumes:\n      - ${HOME}:/h\n'],
    ['a build outside the package', 'services:\n  a:\n    build:\n      context: ../other\n'],
    ['an include', 'include:\n  - other.yml\n'],
    ['an extends', 'services:\n  a:\n    extends:\n      file: ../x.yml\n'],
  ])('refuses %s', (_name, text) => {
    expect(scanComposeFile(text).problems.length).toBeGreaterThan(0);
  });

  it('ignores comments and does not mistake an environment list for ports', () => {
    const scan = scanComposeFile(
      'services:\n  a:\n    # ports:\n    #   - "8080:80"\n    environment:\n      - TOKEN=a:b\n      - 8080:80\n'
    );
    expect(scan.problems).toEqual([]);
    expect(scan.ports).toEqual([]);
  });
});
