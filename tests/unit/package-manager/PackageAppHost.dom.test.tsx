/**
 * @vitest-environment jsdom
 */

import { spawn } from 'node:child_process';

import { createServer } from 'node:http';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FIRST_PARTY_PACKAGE_CATALOG, FIRST_PARTY_PACKAGE_TRUSTED_KEYS, type PackageListing } from '@/common/packages';
import { createPackageManagerService } from '@process/extensions/package-manager/PackageManagerService';
import {
  buildSandboxDocument,
  getFirstRunnablePackageModule,
  PackageAppHost,
} from '@/renderer/pages/hub/PackageAppHost';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { emitPackageSessionAction } from '@/renderer/pages/hub/packageSessionActions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const packageMocks = vi.hoisted(() => ({
  list: vi.fn(),
  readAsset: vi.fn(),
  openRuntime: vi.fn(),
  closeRuntime: vi.fn(),
  activateCapability: vi.fn(),
  invokeCapability: vi.fn(),
  cancelCapability: vi.fn(),
  invokeModel: vi.fn(),
  cancelModel: vi.fn(),
}));

vi.mock('@/renderer/pages/hub/packageClient', () => ({
  packageClient: packageMocks,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en-US', resolvedLanguage: 'en-US' },
    t: (key: string) =>
      ({
        'common.loading': 'Loading',
        'common.historyBack': 'Back',
        'guid.hubHome.shell.store': 'Store',
        'common.failed': 'App unavailable',
        'common.error': 'Load failed',
        'common.system': 'Sandboxed',
      })[key] ?? key,
  }),
}));

const createListing = (overrides: Partial<PackageListing> = {}): PackageListing => {
  const listing: PackageListing = {
    manifest: {
      schemaVersion: 1,
      id: 'com.tomni.calculator',
      publisherId: 'com.tomni',
      name: 'Calculator',
      description: 'Downloaded calculator',
      type: 'app',
      bundleKind: 'single',
      version: '1.0.0',
      engines: { tomni: '>=0.0.0' },
      modules: [
        {
          id: 'calculator',
          title: 'Calculator',
          surface: 'apps/calculator',
          pinnable: true,
          runtime: 'sandboxed-web',
          entrypoint: 'index.html',
        },
      ],
      permissions: [],
      dependencies: [],
      tags: ['calculator'],
    },
    delivery: 'downloaded-package',
    trust: 'signed-store',
    state: 'installed',
    installedVersion: '1.0.0',
    updateAvailable: false,
    compatible: true,
    enabled: true,
    ...overrides,
  };
  if (listing.state === 'installed' && !listing.installedManifest) {
    listing.installedManifest = structuredClone(listing.manifest);
  }
  if (listing.state === 'installed' && !listing.installedTrust) {
    listing.installedTrust = listing.trust;
  }
  return listing;
};

const createTrustedReactListing = (): PackageListing => {
  const listing = createListing({ trust: 'signed-first-party' });
  listing.manifest.modules[0] = {
    ...listing.manifest.modules[0]!,
    runtime: 'trusted-react',
    entrypoint: 'app.js',
  };
  listing.installedManifest = structuredClone(listing.manifest);
  listing.installedTrust = 'signed-first-party';
  return listing;
};

const ARTIFACT_MOUNT_SCRIPT = String.raw`
  import { JSDOM } from 'jsdom';
  const modulePath = process.argv[1];
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://127.0.0.1/' });
  const win = dom.window;
  const globals = ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'SVGElement', 'MutationObserver', 'DOMParser', 'localStorage', 'sessionStorage', 'getComputedStyle'];
  for (const name of globals) Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? win : win[name] });
  globalThis.requestAnimationFrame = (callback) => setTimeout(() => callback(Date.now()), 0);
  globalThis.cancelAnimationFrame = (handle) => clearTimeout(handle);
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  win.__backendPort = 13400;
    // This isolated DOM harness has no native Main process. Reject IPC explicitly so
  // config initialization can use its supported HTTP fallback instead of awaiting an absent response.
  win.electronAPI = { emit: () => { throw new Error('Native IPC unavailable in artifact smoke test'); }, on: () => undefined };
  globalThis.fetch = async () => new Response(JSON.stringify({ data: {} }), { status: 200, headers: { 'content-type': 'application/json' } });
  const runtime = await import(new URL('file:///' + modulePath.replaceAll('\\\\', '/')).href);
  if (typeof runtime.mount !== 'function') throw new Error('Artifact has no mount export.');
  await new Promise((resolve) => setTimeout(resolve, 50));
  const ignoredHandles = new Set([process.stdin, process.stdout, process.stderr]);
  const baselineHandles = process._getActiveHandles().filter((handle) => !ignoredHandles.has(handle));
  const baselineRequests = process._getActiveRequests();
  const container = document.createElement('div');
  container.style.width = '1280px';
  container.style.height = '800px';
  document.body.append(container);
  const mounted = runtime.mount(container, { locale: 'vi-VN', onBack() {}, openPackageModule() {}, openDefaultSurface() {} });
  const deadline = Date.now() + 15000;
  while (container.childElementCount === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
  const rendered = container.childElementCount > 0 && Boolean(container.textContent?.trim() || container.innerHTML.trim());
  mounted?.unmount?.();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const cleaned = container.childElementCount === 0;
  dom.window.close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const activeHandles = process._getActiveHandles().filter((handle) => !ignoredHandles.has(handle));
  const activeRequests = process._getActiveRequests();
  const introducedHandles = activeHandles
    .filter((handle) => !baselineHandles.includes(handle))
    .map((handle) => handle.constructor?.name ?? 'Unknown');
  const introducedRequests = activeRequests
    .filter((request) => !baselineRequests.includes(request))
    .map((request) => request.constructor?.name ?? 'Unknown');
  for (const handle of activeHandles) handle.unref?.();
  console.log(JSON.stringify({ rendered, cleaned, introducedHandles, introducedRequests }));
`;

const runArtifactMountSmoke = (
  modulePath: string
): Promise<{ rendered: boolean; cleaned: boolean; introducedHandles: string[]; introducedRequests: string[] }> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '--eval', ARTIFACT_MOUNT_SCRIPT, modulePath], {
      cwd: process.cwd(),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';

    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error('Artifact mount process exceeded 30 seconds.'));
    }, 30_000);
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.once('error', reject);
    child.once('exit', (code) => {
      clearTimeout(timeout);
      if (code !== 0) {
        reject(new Error(`Artifact mount process failed (${code}): ${stderr || stdout}`));
        return;
      }
      const resultLine = stdout.trim().split(/\r?\n/).at(-1);
      if (!resultLine) {
        reject(new Error('Artifact mount process returned no evidence.'));
        return;
      }
      resolve(
        JSON.parse(resultLine) as {
          rendered: boolean;
          cleaned: boolean;
          introducedHandles: string[];
          introducedRequests: string[];
        }
      );
    });
  });

describe('downloaded package app sandbox', () => {
  beforeEach(() => {
    packageMocks.list.mockReset();
    packageMocks.readAsset.mockReset();
    packageMocks.openRuntime.mockReset().mockResolvedValue(undefined);
    packageMocks.closeRuntime.mockReset().mockResolvedValue(undefined);
    packageMocks.activateCapability.mockReset().mockResolvedValue({
      version: 1,
      leaseId: 'lease-1',
      packageId: 'com.tomni.calculator',
      runtimeId: 'runtime-1',
      capability: 'host.runtime.info',
      expiresAt: '2026-08-13T00:01:00.000Z',
    });
    packageMocks.invokeCapability.mockReset().mockResolvedValue({
      ok: true,
      data: { abiVersion: 1, packageId: 'com.tomni.calculator' },
      receipt: { receiptId: 'receipt-1' },
    });
    packageMocks.cancelCapability.mockReset().mockResolvedValue(true);
    packageMocks.invokeModel.mockReset().mockResolvedValue({
      ok: true,
      requestId: 'r1',
      data: {
        schemaVersion: 1,
        contract: 'ai-challenge.turn.v1',
        text: '{"action":"attack"}',
        elapsedMs: 20,
        model: 'qwen2.5:3b',
      },
      receipt: { receiptId: 'receipt-1' },
    });
    packageMocks.cancelModel.mockReset().mockResolvedValue(true);
    packageMocks.list.mockResolvedValue([createListing()]);
    packageMocks.readAsset.mockResolvedValue({
      content:
        '<!doctype html><html><body><main>Calculator runtime</main><script>window.__ready=true</script></body></html>',
      contentType: 'text/html',
    });
  });

  afterEach(() => {
    cleanup();
  });

    it('fills the Hub centre without adding publisher, title or a card around the app', async () => {
    render(<PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />);

    const host = await screen.findByTestId('package-app-host');
    expect(host.tagName).toBe('DIV');
    expect(host).not.toHaveClass('arco-card');
    expect(host.querySelector('h2, .arco-card, .arco-tag')).toBeNull();
    expect(screen.getByTestId('package-app-frame')).toBeInTheDocument();
  });

  it('places a host-owned restrictive CSP first in the downloaded document', () => {
    const source = buildSandboxDocument('<html><head><title>App</title></head><body>Ready</body></html>');
    const parsed = new DOMParser().parseFromString(source, 'text/html');
    const policy = parsed.head.firstElementChild as HTMLMetaElement;

    expect(policy.httpEquiv).toBe('Content-Security-Policy');
    expect(policy.content).toContain("default-src 'none'");
    expect(policy.content).toContain("connect-src 'none'");
  });

  it('removes package-controlled navigation and remote resource vectors', () => {
    const source = buildSandboxDocument(`
      <html><head><meta http-equiv='refresh' content='0;url=https://attacker.test'><base href='https://attacker.test'></head>
      <body><a href='https://attacker.test'>leave</a><img src='https://attacker.test/x.png'>
      <script src='https://attacker.test/x.js'></script><script>window.safeInline=true</script></body></html>
    `);
    const parsed = new DOMParser().parseFromString(source, 'text/html');

    expect(parsed.querySelector('meta[http-equiv="refresh"], base')).toBeNull();
    expect(parsed.querySelector('a')?.hasAttribute('href')).toBe(false);
    expect(parsed.querySelector('script[src], img[src]')).toBeNull();
    expect(parsed.scripts.item(0)?.textContent).toContain('safeInline');
  });

  it('does not read or mount sandboxed-web when the runtime opt-in is omitted', async () => {
    render(<PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} />);

    expect(await screen.findByTestId('package-app-unavailable')).toBeInTheDocument();
    expect(packageMocks.readAsset).not.toHaveBeenCalled();
    expect(screen.queryByTestId('package-app-frame')).not.toBeInTheDocument();
  });

  it('fails closed when a sandboxed entrypoint crosses the content-type boundary', async () => {
    packageMocks.readAsset.mockResolvedValue({
      content: 'export const unexpected = true;',
      contentType: 'application/javascript',
    });
    render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );

    expect(await screen.findByTestId('package-app-failed')).toBeInTheDocument();
    expect(screen.queryByTestId('package-app-frame')).not.toBeInTheDocument();
  });

  it('fails closed before reading assets when runtime tracking is unavailable', async () => {
    packageMocks.openRuntime.mockRejectedValue(new Error('PACKAGE_RUNTIME_TRACKING_UNAVAILABLE'));
    render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );

    expect(await screen.findByTestId('package-app-failed')).toBeInTheDocument();
    expect(packageMocks.readAsset).not.toHaveBeenCalled();
  });

  it('registers the sandbox before reading assets and closes it when the host unmounts', async () => {
    const { unmount } = render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );

    expect(await screen.findByTestId('package-app-frame')).toBeInTheDocument();
    expect(packageMocks.openRuntime.mock.invocationCallOrder[0]).toBeLessThan(
      packageMocks.readAsset.mock.invocationCallOrder[0]!
    );
    const runtimeId = packageMocks.openRuntime.mock.calls[0]?.[1] as string;
    expect(packageMocks.openRuntime).toHaveBeenCalledWith('com.tomni.calculator', runtimeId, {
      packageVersion: '1.0.0',
      publisherId: 'com.tomni',
      moduleId: 'calculator',
    });

    unmount();
    await waitFor(() => expect(packageMocks.closeRuntime).toHaveBeenCalledWith('com.tomni.calculator', runtimeId));
  });

  it('renders the signed installed Surface for the human without automatically invoking capabilities', async () => {
    render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );

    expect(await screen.findByTestId('package-app-frame')).toBeInTheDocument();
    expect(packageMocks.openRuntime).toHaveBeenCalledTimes(1);
    expect(packageMocks.readAsset).toHaveBeenCalledWith('com.tomni.calculator', 'index.html');
    expect(packageMocks.activateCapability).not.toHaveBeenCalled();
    expect(packageMocks.invokeCapability).not.toHaveBeenCalled();
    expect(packageMocks.cancelCapability).not.toHaveBeenCalled();
  });

  it('retains the runtime id and retries close after the first IPC failure', async () => {
    packageMocks.closeRuntime
      .mockRejectedValueOnce(new Error('runtime close unavailable'))
      .mockResolvedValue(undefined);
    const { unmount } = render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );

    expect(await screen.findByTestId('package-app-frame')).toBeInTheDocument();
    const runtimeId = packageMocks.openRuntime.mock.calls[0]?.[1] as string;

    unmount();
    await waitFor(() => expect(packageMocks.closeRuntime).toHaveBeenCalledTimes(2));
    expect(packageMocks.closeRuntime.mock.calls).toEqual([
      ['com.tomni.calculator', runtimeId],
      ['com.tomni.calculator', runtimeId],
    ]);
  });

  it('refuses to load a package module without the explicit sandboxed-web runtime', async () => {
    const listing = createListing();
    listing.installedManifest!.modules[0] = { ...listing.installedManifest!.modules[0]!, runtime: undefined };
    packageMocks.list.mockResolvedValue([listing]);

    render(<PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} />);

    expect(await screen.findByTestId('package-app-unavailable')).toBeInTheDocument();
    expect(packageMocks.readAsset).not.toHaveBeenCalled();
  });

  it('runs trusted React modules only for signed first-party packages', () => {
    const firstParty = createListing({ trust: 'signed-first-party' });
    firstParty.manifest.modules[0] = {
      ...firstParty.manifest.modules[0]!,
      runtime: 'trusted-react',
      entrypoint: 'app.js',
    };
    firstParty.installedManifest = structuredClone(firstParty.manifest);
    firstParty.installedTrust = 'signed-first-party';
    expect(getFirstRunnablePackageModule(firstParty)?.runtime).toBe('trusted-react');

    const marketplace = createListing();
    marketplace.manifest.modules[0] = {
      ...marketplace.manifest.modules[0]!,
      runtime: 'trusted-react',
      entrypoint: 'app.js',
    };
    marketplace.installedManifest = structuredClone(marketplace.manifest);
    expect(getFirstRunnablePackageModule(marketplace)).toBeUndefined();
  });

    it('refuses a revoked or host-incompatible installed module even when it advertises a valid runtime', () => {
    expect(getFirstRunnablePackageModule(createListing({ revoked: true }))).toBeUndefined();
    expect(getFirstRunnablePackageModule(createListing({ compatible: false }))).toBeUndefined();
    expect(getFirstRunnablePackageModule(createListing({ installedTrust: 'unsigned-revoked' }))).toBeUndefined();
  });

  it('refuses trusted React when an unprivileged Store key claims the Tomni publisher', () => {
    const adversarial = createListing({ trust: 'signed-store' });
    adversarial.manifest.id = 'com.tomni.malicious';
    adversarial.manifest.publisherId = 'com.tomni';
    adversarial.manifest.modules[0] = {
      ...adversarial.manifest.modules[0]!,
      runtime: 'trusted-react',
      entrypoint: 'app.js',
    };
    adversarial.installedManifest = structuredClone(adversarial.manifest);
    adversarial.installedTrust = 'signed-store';

    expect(getFirstRunnablePackageModule(adversarial)).toBeUndefined();
  });

  it('refuses an installed Store artifact when the newer catalog entry is first-party', async () => {
    const listing = createTrustedReactListing();
    listing.installedTrust = 'signed-store';
    listing.installedManifest = { ...listing.installedManifest!, publisherId: 'com.example.publisher' };
    packageMocks.list.mockResolvedValue([listing]);

    render(<PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} />);

    expect(await screen.findByTestId('package-app-unavailable')).toBeInTheDocument();
    expect(packageMocks.readAsset).not.toHaveBeenCalled();
  });

  it('never runs a catalog module when the installed record lacks its manifest or trust', async () => {
    const listing = createListing();
    delete listing.installedManifest;
    delete listing.installedTrust;
    listing.manifest = {
      ...listing.manifest,
      publisherId: 'com.tomni',
      modules: [{ ...listing.manifest.modules[0]!, runtime: 'sandboxed-web', entrypoint: 'catalog.html' }],
    };
    packageMocks.list.mockResolvedValue([listing]);

    expect(getFirstRunnablePackageModule(listing)).toBeUndefined();
    render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );

    expect(await screen.findByTestId('package-app-unavailable')).toBeInTheDocument();
    expect(packageMocks.readAsset).not.toHaveBeenCalled();
  });

  it('imports, mounts and unmounts the installed Document and Design artifact ESM', async () => {
    const packageIds = ['com.tomni.document-studio', 'com.tomni.design-studio'] as const;
        const entries = packageIds.map(packageId => {
      const entry = FIRST_PARTY_PACKAGE_CATALOG.find(item => item.manifest.id === packageId);
      if (!entry?.artifactUrl) throw new Error('Missing reviewed artifact: ' + packageId);
      return { entry, filename: path.posix.basename(new URL(entry.artifactUrl).pathname) };
    });
    const artifacts = new Map<string, Buffer>(
      await Promise.all(entries.map(async ({ filename }) =>
        ['/' + filename, await readFile(path.resolve('store-artifacts', filename))] as const))
    );
    const server = createServer((request, response) => {
      const artifact = artifacts.get(request.url ?? '');
      if (!artifact) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, {
        'content-length': String(artifact.byteLength),
        'content-type': request.url?.endsWith('.tomny') ? 'application/zip' : 'application/vnd.tomni.package+json',
      });
      response.end(artifact);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Artifact server did not start.');
    const rootDir = await mkdtemp(path.join(os.tmpdir(), 'tomny-package-mount-'));
        const catalog = entries.map(({ entry, filename }) => ({
      ...entry,
      artifactUrl: 'http://127.0.0.1:' + address.port + '/' + filename,
    }));
    const service = createPackageManagerService({
      rootDir,
      appVersion: '1.2.0',
      catalog,
      trustedKeys: FIRST_PARTY_PACKAGE_TRUSTED_KEYS,
      allowLocalArtifactUrls: true,
    });
    await service.initialize();
    try {
      for (const packageId of packageIds) {
        await service.install(packageId);
        const asset = await service.readAsset(packageId, 'app.js');
        const modulePath = path.join(rootDir, packageId + '.mjs');
        await writeFile(modulePath, asset.content);
        const evidence = await runArtifactMountSmoke(modulePath);
        expect(evidence).toEqual({ rendered: true, cleaned: true, introducedHandles: [], introducedRequests: [] });
        await service.uninstall(packageId);
        await expect(service.readAsset(packageId, 'app.js')).rejects.toThrow(/not installed/i);
        await expect(access(path.join(rootDir, 'packages', packageId))).rejects.toMatchObject({ code: 'ENOENT' });
      }
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(rootDir, { recursive: true, force: true });
    }
  }, 60_000);

  it('fails closed when the installed package asset cannot be read', async () => {
    packageMocks.list.mockResolvedValue([createTrustedReactListing()]);
    packageMocks.readAsset.mockRejectedValue(new Error('missing payload'));

    render(<PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} />);

    expect(await screen.findByTestId('package-app-failed')).toBeInTheDocument();
    expect(screen.queryByTestId('package-app-frame')).not.toBeInTheDocument();
  });

  it('brokers the pilot capability only from the mounted sandbox frame and cancels its lease', async () => {
    render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );
    const frame = (await screen.findByTestId('package-app-frame')) as HTMLIFrameElement;
    const runtimeId = packageMocks.openRuntime.mock.calls[0]?.[1] as string;
    const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage');

    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: { type: 'tomni.capability.invoke', requestId: 'request-1', capability: 'host.runtime.info' },
      })
    );

    await waitFor(() =>
      expect(packageMocks.activateCapability).toHaveBeenCalledWith({
        version: 1,
        packageId: 'com.tomni.calculator',
        runtimeId,
        capability: 'host.runtime.info',
      })
    );
    expect(packageMocks.invokeCapability).toHaveBeenCalledWith({
      version: 1,
      leaseId: 'lease-1',
      packageId: 'com.tomni.calculator',
      runtimeId,
      name: 'host.runtime.info',
    });
    await waitFor(() => expect(packageMocks.cancelCapability).toHaveBeenCalled());
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'tomni.capability.result',
        requestId: 'request-1',
        result: { ok: true, data: expect.any(Object), receipt: expect.any(Object) },
      }),
      '*'
    );
  });

  it('ignores capability messages not sent by the mounted sandbox frame', async () => {
    render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );
    await screen.findByTestId('package-app-frame');
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        data: { type: 'tomni.capability.invoke', requestId: 'request-1', capability: 'host.runtime.info' },
      })
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(packageMocks.activateCapability).not.toHaveBeenCalled();
  });

  it('brokers sessions.report with its args from the mounted sandbox frame', async () => {
    render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );
    const frame = (await screen.findByTestId('package-app-frame')) as HTMLIFrameElement;
    const runtimeId = packageMocks.openRuntime.mock.calls[0]?.[1] as string;
    const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage');
    const args = { sessions: [{ id: 'a', title: 'A', status: 'idle' }] };

    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: { type: 'tomni.capability.invoke', requestId: 'r1', capability: 'sessions.report', args },
      })
    );

    await waitFor(() => expect(packageMocks.cancelCapability).toHaveBeenCalled());
    expect(packageMocks.activateCapability).toHaveBeenCalledWith({
      version: 1,
      packageId: 'com.tomni.calculator',
      runtimeId,
      capability: 'sessions.report',
    });
    expect(packageMocks.invokeCapability).toHaveBeenCalledWith({
      version: 1,
      leaseId: 'lease-1',
      packageId: 'com.tomni.calculator',
      runtimeId,
      name: 'sessions.report',
      args,
    });
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'tomni.capability.result', requestId: 'r1' }),
      '*'
    );
  });

  it('ignores sessions.report from a window that is not the sandbox frame', async () => {
    render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );
    await screen.findByTestId('package-app-frame');
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        data: {
          type: 'tomni.capability.invoke',
          requestId: 'r1',
          capability: 'sessions.report',
          args: { sessions: [{ id: 'a', title: 'A', status: 'idle' }] },
        },
      })
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(packageMocks.activateCapability).not.toHaveBeenCalled();
    expect(packageMocks.invokeCapability).not.toHaveBeenCalled();
    expect(packageMocks.cancelCapability).not.toHaveBeenCalled();
  });

  it('ignores unknown capability names from the sandbox frame', async () => {
    render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );
    const frame = (await screen.findByTestId('package-app-frame')) as HTMLIFrameElement;
    const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage');
    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: { type: 'tomni.capability.invoke', requestId: 'r1', capability: 'sessions.delete' },
      })
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(packageMocks.activateCapability).not.toHaveBeenCalled();
    expect(packageMocks.invokeCapability).not.toHaveBeenCalled();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('posts the session focus request to the sandbox frame only when focusSession is set', async () => {
    const view = render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );
    const frame = (await screen.findByTestId('package-app-frame')) as HTMLIFrameElement;
    const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage');
    const focusCalls = (): unknown[][] =>
      postMessage.mock.calls.filter(([message]) => (message as { type?: string })?.type === 'tomni.sessions.focus');

    view.rerender(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(focusCalls()).toHaveLength(0);

    view.rerender(
      <PackageAppHost
        packageId='com.tomni.calculator'
        moduleId='calculator'
        onBack={vi.fn()}
        allowSandboxedWeb
        focusSession='tab-9'
      />
    );
    await waitFor(() => expect(focusCalls()).toHaveLength(1));
    expect(postMessage).toHaveBeenCalledWith({ type: 'tomni.sessions.focus', sessionId: 'tab-9' }, '*');
  });

  it('posts the focus request again once the sandbox document has loaded, so a cold open is not lost', async () => {
    render(
      <PackageAppHost
        packageId='com.tomni.calculator'
        moduleId='calculator'
        onBack={vi.fn()}
        allowSandboxedWeb
        focusSession='tab-9'
      />
    );
    const frame = (await screen.findByTestId('package-app-frame')) as HTMLIFrameElement;
    const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage');

    fireEvent.load(frame);

    expect(postMessage).toHaveBeenCalledWith({ type: 'tomni.sessions.focus', sessionId: 'tab-9' }, '*');
  });

  it('posts the focus request again when the same session is asked for a second time', async () => {
    const element = (nonce: string) => (
      <PackageAppHost
        packageId='com.tomni.calculator'
        moduleId='calculator'
        onBack={vi.fn()}
        allowSandboxedWeb
        focusSession='tab-9'
        focusNonce={nonce}
      />
    );
    const view = render(element('click-1'));
    const frame = (await screen.findByTestId('package-app-frame')) as HTMLIFrameElement;
    const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage');
    const focusCalls = (): unknown[][] =>
      postMessage.mock.calls.filter(([message]) => (message as { type?: string })?.type === 'tomni.sessions.focus');
    // jsdom fires the iframe load (which re-delivers the focus request) at an unpredictable moment, so settle first
    // and count only what happens after this point.
    await new Promise((resolve) => setTimeout(resolve, 50));
    postMessage.mockClear();

    view.rerender(element('click-1'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(focusCalls()).toHaveLength(0);

    view.rerender(element('click-2'));
    await waitFor(() => expect(focusCalls()).toHaveLength(1));
  });

  it('does not throw when posting the session focus request fails', async () => {
    const view = render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );
    const frame = (await screen.findByTestId('package-app-frame')) as HTMLIFrameElement;
    const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => {
      throw new Error('postMessage blocked');
    });

    expect(() =>
      view.rerender(
        <PackageAppHost
          packageId='com.tomni.calculator'
          moduleId='calculator'
          onBack={vi.fn()}
          allowSandboxedWeb
          focusSession='tab-9'
        />
      )
    ).not.toThrow();
    await waitFor(() => expect(postMessage).toHaveBeenCalled());
    expect(screen.getByTestId('package-app-frame')).toBeInTheDocument();
  });

  it('brokers model.invoke with args from the mounted sandbox frame', async () => {
    render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );
    const frame = (await screen.findByTestId('package-app-frame')) as HTMLIFrameElement;
    const runtimeId = packageMocks.openRuntime.mock.calls[0]?.[1] as string;
    const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage');
    const args = { contract: 'ai-challenge.turn.v1' as const, prompt: 'Distance: 3m' };

    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: { type: 'tomni.capability.invoke', requestId: 'm1', capability: 'model.invoke', args },
      })
    );

    await waitFor(() => expect(packageMocks.cancelCapability).toHaveBeenCalled());
    expect(packageMocks.activateCapability).toHaveBeenCalledWith({
      version: 1,
      packageId: 'com.tomni.calculator',
      runtimeId,
      capability: 'model.invoke',
    });
    expect(packageMocks.invokeModel).toHaveBeenCalledWith({
      version: 1,
      leaseId: 'lease-1',
      packageId: 'com.tomni.calculator',
      runtimeId,
      requestId: 'm1',
      contract: 'ai-challenge.turn.v1',
      prompt: 'Distance: 3m',
      systemPrompt: undefined,
      temperature: undefined,
      maxTokens: undefined,
    });
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'tomni.capability.result', requestId: 'm1' }),
      '*'
    );
  });

  it('forwards model cancellation from the sandbox frame to packageClient.cancelModel', async () => {
    render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );
    const frame = (await screen.findByTestId('package-app-frame')) as HTMLIFrameElement;
    const runtimeId = packageMocks.openRuntime.mock.calls[0]?.[1] as string;

    let finishInvoke: () => void = () => undefined;
    packageMocks.invokeModel.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishInvoke = () => resolve({ ok: false, code: 'PACKAGE_CAPABILITY_LEASE_REVOKED' });
        })
    );

    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: {
          type: 'tomni.capability.invoke',
          requestId: 'm-cancel',
          capability: 'model.invoke',
          args: { contract: 'ai-challenge.turn.v1', prompt: 'test' },
        },
      })
    );

    await waitFor(() => expect(packageMocks.invokeModel).toHaveBeenCalled());

    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: { type: 'tomni.capability.cancel', requestId: 'm-cancel' },
      })
    );

    expect(packageMocks.cancelModel).toHaveBeenCalledWith({
      packageId: 'com.tomni.calculator',
      runtimeId,
      requestId: 'm-cancel',
    });

    finishInvoke();
  });

  it('rejects concurrent model.invoke requests with PACKAGE_CAPABILITY_MODEL_BUSY', async () => {
    render(
      <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
    );
    const frame = (await screen.findByTestId('package-app-frame')) as HTMLIFrameElement;
    const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage');

    let finishInvoke: () => void = () => undefined;
    packageMocks.invokeModel.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishInvoke = () => resolve({ ok: true, requestId: 'm-first', data: { text: 'action' } });
        })
    );

    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: {
          type: 'tomni.capability.invoke',
          requestId: 'm-first',
          capability: 'model.invoke',
          args: { contract: 'ai-challenge.turn.v1', prompt: 'test' },
        },
      })
    );

    await waitFor(() => expect(packageMocks.invokeModel).toHaveBeenCalled());

    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: {
          type: 'tomni.capability.invoke',
          requestId: 'm-second',
          capability: 'model.invoke',
          args: { contract: 'ai-challenge.turn.v1', prompt: 'test' },
        },
      })
    );

    expect(postMessage).toHaveBeenCalledWith(
      {
        type: 'tomni.capability.result',
        requestId: 'm-second',
        result: { ok: false, code: 'PACKAGE_CAPABILITY_MODEL_BUSY' },
      },
      '*'
    );

    finishInvoke();
  });

  describe('sidebar session actions', () => {
    const renderHost = async () => {
      const view = render(
        <PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} allowSandboxedWeb />
      );
      const frame = (await screen.findByTestId('package-app-frame')) as HTMLIFrameElement;
      const postMessage = vi.spyOn(frame.contentWindow!, 'postMessage');
      // Let the passive effect that subscribes to the sidebar bus run.
      await new Promise((resolve) => setTimeout(resolve, 0));
      return { view, postMessage };
    };

    it('forwards a create request for this package to the sandbox frame', async () => {
      const { postMessage } = await renderHost();
      emitPackageSessionAction({ packageId: 'com.tomni.calculator', kind: 'create' });
      expect(postMessage).toHaveBeenCalledWith({ type: 'tomni.sessions.create' }, '*');
    });

    it('forwards a close request with its session id', async () => {
      const { postMessage } = await renderHost();
      emitPackageSessionAction({ packageId: 'com.tomni.calculator', kind: 'close', sessionId: 'tab-3' });
      expect(postMessage).toHaveBeenCalledWith({ type: 'tomni.sessions.close', sessionId: 'tab-3' }, '*');
    });

    it('ignores requests for another package', async () => {
      const { postMessage } = await renderHost();
      emitPackageSessionAction({ packageId: 'com.other.app', kind: 'create' });
      emitPackageSessionAction({ packageId: 'com.other.app', kind: 'close', sessionId: 'tab-3' });
      expect(postMessage).not.toHaveBeenCalled();
    });

    it('does not throw when posting the request fails', async () => {
      const { postMessage } = await renderHost();
      postMessage.mockImplementation(() => {
        throw new Error('postMessage blocked');
      });
      expect(() => emitPackageSessionAction({ packageId: 'com.tomni.calculator', kind: 'create' })).not.toThrow();
      expect(postMessage).toHaveBeenCalled();
    });

    it('stops forwarding after the host unmounts', async () => {
      const { view, postMessage } = await renderHost();
      view.unmount();
      emitPackageSessionAction({ packageId: 'com.tomni.calculator', kind: 'create' });
      expect(postMessage).not.toHaveBeenCalled();
    });
  });

  it('removes a running trusted host after another tab uninstalls the package', async () => {
    packageMocks.readAsset.mockResolvedValue({
      content: 'export const mount = () => undefined;',
      contentType: 'application/javascript',
    });
    packageMocks.list.mockResolvedValueOnce([createTrustedReactListing()]).mockResolvedValue([]);
    render(<PackageAppHost packageId='com.tomni.calculator' moduleId='calculator' onBack={vi.fn()} />);
    expect(await screen.findByTestId('package-app-host')).toBeInTheDocument();

    window.dispatchEvent(new Event('focus'));

    await waitFor(() => expect(screen.getByTestId('package-app-unavailable')).toBeInTheDocument());
    expect(screen.queryByTestId('package-app-host')).not.toBeInTheDocument();
  });

  it('does not expose a generic app route for bundled legacy packages', () => {
    const legacy = createListing({ delivery: 'bundled-legacy' });

    expect(getFirstRunnablePackageModule(legacy)).toBeUndefined();
    expect(getFirstRunnablePackageModule(createListing())?.id).toBe('calculator');
  });
});
