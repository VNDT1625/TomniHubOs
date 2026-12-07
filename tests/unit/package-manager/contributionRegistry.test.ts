import { describe, expect, it } from 'vitest';
import type { InstalledPackageRecord, PackageManifest } from '@/common/packages';
import { PackageContributionRegistry } from '@process/extensions/package-manager/contributionRegistry';

const legacyCalculatorManifest: PackageManifest = {
  schemaVersion: 1,
  id: 'com.tomni.calculator',
  publisherId: 'com.tomni',
  name: 'Calculator',
  description: 'A downloaded sandboxed calculator.',
  type: 'app',
  bundleKind: 'single',
  version: '1.0.0',
  engines: { tomni: '>=1.0.0' },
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
};

const installedRecord = (manifest: PackageManifest): InstalledPackageRecord => ({
  id: manifest.id,
  version: manifest.version,
  state: 'installed',
  delivery: 'downloaded-package',
  enabled: true,
  installedAt: 1,
  updatedAt: 1,
  manifest,
  trust: 'signed-first-party',
});

const socialFeedManifest: PackageManifest = {
  ...legacyCalculatorManifest,
  id: 'com.tomni.social',
  name: 'Social',
  modules: [{ id: 'social', title: 'Social', surface: 'apps/social', pinnable: true, runtime: 'trusted-react', entrypoint: 'app.js' }],
  permissions: ['social.feed.read'],
  contributions: {
    version: 1,
    searchSources: [{ id: 'feed', sourceId: 'social-feed', adapterId: 'social-feed-v1', requiredPermission: 'social.feed.read' }],
  },
};

describe('PackageContributionRegistry', () => {
  it('exposes search sources only for enabled installed packages with the required permission', () => {
    const registry = new PackageContributionRegistry();
    const granted = registry.replace([installedRecord(socialFeedManifest)]);
    expect(granted.searchSources).toEqual([
      expect.objectContaining({
        id: 'feed',
        sourceId: 'social-feed',
        adapterId: 'social-feed-v1',
        requiredPermission: 'social.feed.read',
        packageId: 'com.tomni.social',
        packageVersion: '1.0.0',
      }),
    ]);

    expect(registry.replace([{ ...installedRecord(socialFeedManifest), enabled: false }]).searchSources ?? []).toEqual([]);
    const revoked = { ...socialFeedManifest, version: '1.0.1', permissions: [] };
    expect(registry.replace([installedRecord(revoked)]).searchSources ?? []).toEqual([]);
  });

  it('rejects duplicate package search source ids across active packages', () => {
    const second = { ...socialFeedManifest, id: 'com.tomni.social-two', name: 'Social Two' };
    expect(() => new PackageContributionRegistry().replace([
      installedRecord(socialFeedManifest),
      installedRecord(second),
    ])).toThrow('Search source id is already registered: social-feed');
  });
  it('projects a sandboxed app module from a signed legacy manifest without app contributions', () => {
    const snapshot = new PackageContributionRegistry().replace([installedRecord(legacyCalculatorManifest)]);

    expect(snapshot.apps).toEqual([
      expect.objectContaining({
        id: 'calculator',
        title: 'Calculator',
        moduleId: 'calculator',
        packageId: 'com.tomni.calculator',
        packageVersion: '1.0.0',
      }),
    ]);
  });

  it('uses an explicit app contribution instead of the compatibility projection', () => {
    const manifest: PackageManifest = {
      ...legacyCalculatorManifest,
      contributions: {
        version: 1,
        apps: [{ id: 'calculator-app', title: 'My Calculator', moduleId: 'calculator' }],
      },
    };
    const snapshot = new PackageContributionRegistry().replace([installedRecord(manifest)]);

    expect(snapshot.apps).toEqual([
      expect.objectContaining({ id: 'calculator-app', title: 'My Calculator', moduleId: 'calculator' }),
    ]);
  });

  it('does not turn a trusted-react module into an implicit sandboxed app', () => {
    const manifest: PackageManifest = {
      ...legacyCalculatorManifest,
      modules: [
        {
          ...legacyCalculatorManifest.modules[0]!,
          runtime: 'trusted-react',
          entrypoint: 'entry.js',
        },
      ],
    };

    expect(new PackageContributionRegistry().replace([installedRecord(manifest)]).apps).toEqual([]);
  });
});
