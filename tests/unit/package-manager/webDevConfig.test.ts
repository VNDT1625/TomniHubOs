/**
 * @license
 * Copyright 2025 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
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
    expect(source).toContain("import { pathToFileURL } from 'node:url';");
    expect(source).toContain("const packageApiModule = pathToFileURL(resolve(__dirname, 'src/process/extensions/package-manager/packageHttpApi.ts')).href;");
    expect(source).toContain("const packageManagerServiceModule = pathToFileURL(resolve(__dirname, 'src/process/extensions/package-manager/PackageManagerService.ts')).href;");
    expect(source).toContain("const remoteCatalogModule = pathToFileURL(resolve(__dirname, 'src/process/extensions/package-manager/remoteCatalog.ts')).href;");
    expect(source).toContain('const importDevModule = async (specifier: string) => {');
    expect(source).toContain("return defaultExports && typeof defaultExports === 'object' ? { ...loaded, ...defaultExports } : loaded;");
    expect(source).toContain('importDevModule(packageApiModule)');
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

    it('does not expose retired Blender artifacts even in local developer mode', () => {
    delete process.env.TOMNI_WEB_DEV_PROXY;
    process.env.TOMNI_STORE_LOCAL_ARTIFACTS = '1';
    const config = (electronViteConfig as unknown as ElectronConfigFactory)({ command: 'serve', mode: 'development' });
    expect(pluginNames(config.renderer?.plugins)).not.toContain('vite-plugin-tomny-blender-dev-artifact');
    expect(pluginNames(config.renderer?.plugins)).not.toContain('vite-plugin-tomny-package-api');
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
