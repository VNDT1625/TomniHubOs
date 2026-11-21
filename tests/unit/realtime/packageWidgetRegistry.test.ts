import { describe, expect, it } from 'vitest';
import { parsePackageManifest, type PackageListing } from '@/common/packages';
import {
  eligiblePackageRealtimeWidgets,
  parseChosenPackageWidgets,
} from '../../../packages/desktop/src/renderer/pages/realtime/widgets/packageWidgetRegistry';

const manifest = parsePackageManifest({
  schemaVersion: 1,
  id: 'com.acme.realtime',
  publisherId: 'com.acme',
  name: 'Publisher widgets',
  description: 'Declarative approved realtime source cards',
  type: 'app',
  bundleKind: 'single',
  version: '1.0.0',
  engines: { tomni: '>=1.0.0' },
  modules: [
    {
      id: 'main',
      title: 'Main',
      surface: 'apps/demo',
      pinnable: true,
      runtime: 'sandboxed-web',
      entrypoint: 'index.html',
    },
  ],
  permissions: [],
  dependencies: [],
  tags: [],
  contributions: { version: 1, realtimeWidgets: [{ id: 'my-weather', title: 'Weather Lens', source: 'weather' }] },
});
const installed = (overrides: Record<string, unknown> = {}): PackageListing =>
  ({
    manifest,
    state: 'installed',
    enabled: true,
    compatible: true,
    installedManifest: { ...manifest, artifact: {} },
    installedTrust: 'signed-store',
    installedPublicationReview: {},
    installedVersion: manifest.version,
    revoked: false,
    ...overrides,
  }) as unknown as PackageListing;

describe('Signed Store Realtime widget catalog', () => {
  it('accepts only data-only approved host providers from reviewed installed packages', () => {
    expect(eligiblePackageRealtimeWidgets([installed()])).toEqual([
      expect.objectContaining({ key: 'com.acme.realtime/my-weather', title: 'Weather Lens', source: 'weather' }),
    ]);
  });
  it('hides revoked, disabled, unsigned, wrong version or unreviewed installed package widgets', () => {
    for (const bad of [
      { revoked: true },
      { enabled: false },
      { installedTrust: 'unsigned-revoked' },
      { installedPublicationReview: undefined },
      { installedVersion: '2.0.0' },
      { state: 'available' },
    ]) {
      expect(eligiblePackageRealtimeWidgets([installed(bad)])).toEqual([]);
    }
  });
  it('rejects arbitrary package endpoints or executable fields at manifest validation', () => {
    const input = {
      ...manifest,
      contributions: {
        version: 1,
        realtimeWidgets: [{ id: 'evil', title: 'External endpoint', source: 'https://127.0.0.1/admin' }],
      },
    };
    expect(() => parsePackageManifest(input)).toThrow();
    const executable = {
      ...manifest,
      contributions: {
        version: 1,
        realtimeWidgets: [{ id: 'evil', title: 'Script widget', source: 'weather', entrypoint: 'index.js' }],
      },
    };
    expect(() => parsePackageManifest(executable)).toThrow();
  });
  it('ignores forged, malformed or duplicated stored widget keys', () => {
    expect(
      parseChosenPackageWidgets([
        { key: 'com.acme.realtime/my-weather', collapsed: true },
        { key: 'com.acme.realtime/my-weather', collapsed: false },
        { key: 'http://bad/path', collapsed: false },
      ])
    ).toEqual([{ key: 'com.acme.realtime/my-weather', collapsed: true }]);
  });
});
