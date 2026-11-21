/**
 * @license
 * Copyright 2025 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginOption } from 'vite';
import electronViteConfig from '../../../packages/desktop/electron.vite.config';

type RendererConfig = {
  plugins?: PluginOption[];
  server?: { proxy?: Record<string, { target?: string }> };
};

type ElectronConfig = { renderer?: RendererConfig };
type ElectronConfigFactory = (env: { command: 'serve'; mode: string }) => ElectronConfig;

const originalProxy = process.env.TOMNI_WEB_DEV_PROXY;
const originalLocal = process.env.TOMNI_STORE_LOCAL_ARTIFACTS;

const pluginNames = (plugins: PluginOption[] = []): string[] =>
  plugins.flatMap((plugin) => {
    if (!plugin) return [];
    if (Array.isArray(plugin)) return pluginNames(plugin);
    return typeof plugin === 'object' && 'name' in plugin ? [plugin.name] : [];
  });

afterEach(() => {
  if (originalProxy === undefined) delete process.env.TOMNI_WEB_DEV_PROXY;
  else process.env.TOMNI_WEB_DEV_PROXY = originalProxy;
  if (originalLocal === undefined) delete process.env.TOMNI_STORE_LOCAL_ARTIFACTS;
  else process.env.TOMNI_STORE_LOCAL_ARTIFACTS = originalLocal;
});

describe('Web renderer package API parity', () => {
  it('does not import the packages barrel while Electron-Vite evaluates configuration', async () => {
    const source = await readFile('packages/desktop/electron.vite.config.ts', 'utf8');
    expect(source).toContain("from './src/common/packages/catalog'");
    expect(source).not.toContain("from './src/common/packages';");
    expect(source).toContain("const packageApiModule = './src/process/extensions/package-manager/packageHttpApi';");
  });
  it('does not load the web-only Package API plugin for Electron development', () => {
    delete process.env.TOMNI_WEB_DEV_PROXY;

    const config = (electronViteConfig as unknown as ElectronConfigFactory)({
      command: 'serve',
      mode: 'development',
    });

    expect(pluginNames(config.renderer?.plugins)).not.toContain('vite-plugin-tomny-package-api');
    expect(pluginNames(config.renderer?.plugins)).not.toContain('vite-plugin-tomny-blender-dev-artifact');
  });

  it('serves the fixed Blender development ZIP without exposing the web Package API', async () => {
    delete process.env.TOMNI_WEB_DEV_PROXY;
    process.env.TOMNI_STORE_LOCAL_ARTIFACTS = '1';
    const config = (electronViteConfig as unknown as ElectronConfigFactory)({
      command: 'serve',
      mode: 'development',
    });
    expect(pluginNames(config.renderer?.plugins)).toContain('vite-plugin-tomny-blender-dev-artifact');
    expect(pluginNames(config.renderer?.plugins)).not.toContain('vite-plugin-tomny-package-api');

    const plugin = config.renderer?.plugins?.find(
      (value) =>
        !!value &&
        !Array.isArray(value) &&
        typeof value === 'object' &&
        'name' in value &&
        value.name === 'vite-plugin-tomny-blender-dev-artifact'
    ) as unknown as { configureServer: (server: unknown) => void };
    const middleware = vi.fn();
    plugin.configureServer({ middlewares: { use: middleware } });
    const handler = middleware.mock.calls[0]?.[0] as (
      req: { url: string; method: string; headers: { host: string } },
      res: { writeHead: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> },
      next: () => void
    ) => void;
    const url = '/api/packages/artifacts/com.tomni.connector.blender-0.1.0.dev.tomny';
    const response = { writeHead: vi.fn(), end: vi.fn() };
    const next = vi.fn();
    handler({ url, method: 'GET', headers: { host: '127.0.0.1:5173' } }, response, next);
    expect(response.writeHead).toHaveBeenCalledWith(
      200,
      expect.objectContaining({
        'content-type': 'application/octet-stream',
        'cache-control': 'no-store',
      })
    );
    expect(response.end).toHaveBeenCalledWith(
      await readFile('store-artifacts/com.tomni.connector.blender-0.1.0.dev.tomny')
    );
    expect(next).not.toHaveBeenCalled();
    response.writeHead.mockClear();
    response.end.mockClear();
    handler({ url, method: 'GET', headers: { host: 'not-local:5173' } }, response, next);
    expect(response.writeHead).toHaveBeenCalledWith(403);
    response.writeHead.mockClear();
    handler(
      { url: '/api/packages/artifacts/other.tomny', method: 'GET', headers: { host: '127.0.0.1:5173' } },
      response,
      next
    );
    expect(next).toHaveBeenCalledOnce();
    expect(response.writeHead).not.toHaveBeenCalled();
  });

  it('keeps the local Package API ahead of the backend proxy in dev:web', () => {
    process.env.TOMNI_WEB_DEV_PROXY = 'http://127.0.0.1:25809';

    const config = (electronViteConfig as unknown as ElectronConfigFactory)({
      command: 'serve',
      mode: 'development',
    });

    expect(pluginNames(config.renderer?.plugins)).toContain('vite-plugin-tomny-package-api');
    expect(config.renderer?.server?.proxy?.['/api']?.target).toBe('http://127.0.0.1:25809');
  });
});
