import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { isPackaged: false },
  BrowserWindow: {},
  dialog: {},
  ipcMain: {},
  MessageChannelMain: {},
}));

import { excludeDefaultSurfaceCatalogEntries, type PackageCatalogEntry } from '@/common/packages';
import { verifyArtifactSignature } from '@/process/extensions/package-manager/artifactSecurity';
import {
  disposeConnectionRuntime,
  loadLocalDevelopmentPackageCatalog,
} from '@/process/extensions/package-manager/packageBridge';

afterEach(() => vi.unstubAllEnvs());

describe('local development Store catalog', () => {
  it('filters legacy IDE placeholders but allows a signed downloadable first-party IDE release', () => {
    const entry = (id: string): PackageCatalogEntry => ({ manifest: { id } }) as unknown as PackageCatalogEntry;

    expect(
      excludeDefaultSurfaceCatalogEntries([
        entry('com.tomni.browser'),
                entry('com.tomni.company'),
        entry('com.tomni.ide'),
        entry('com.tomni.studio'),
      ]).map((item) => item.manifest.id)
    ).toEqual(['com.tomni.browser', 'com.tomni.company']);
    const signedIde = {
      ...entry('com.tomni.ide'),
      delivery: 'downloaded-package' as const,
      trust: 'signed-first-party' as const,
    };
    const masqueradingIde = {
      ...entry('com.tomni.ide'),
      delivery: 'downloaded-package' as const,
      trust: 'signed-store' as const,
    };
    expect(excludeDefaultSurfaceCatalogEntries([signedIde, masqueradingIde])).toEqual([signedIde]);
  });

  it('disposes a connection runtime before the package bridge is torn down', async () => {
    const dispose = vi.fn(async () => undefined);

    await disposeConnectionRuntime({ dispose } as never);

    expect(dispose).toHaveBeenCalledOnce();
  });

  it('does nothing when no connection runtime has been created', async () => {
    await expect(disposeConnectionRuntime()).resolves.toBeUndefined();
  });

  it('loads only allowed signed local development fixtures in an unpackaged build', () => {
    vi.stubEnv('TOMNI_STORE_LOCAL_ARTIFACTS', '1');

    const catalog = loadLocalDevelopmentPackageCatalog();

    const ids = catalog?.catalog.map((item) => item.manifest.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'com.tomni.company',
                'com.tomni.knowledge',
        'com.tomni.connector.blender',
        'com.tomni.pet',

      ])
    );
    const admitted = new Set([
      'com.tomni.automation-studio',
      'com.tomni.browser',
      'com.tomni.company',
      'com.tomni.document-studio',
      'com.tomni.ide',
            'com.tomni.knowledge',
      'com.tomni.connector.blender',
      'com.tomni.pet',

    ]);
    expect(ids?.every((id) => admitted.has(id))).toBe(true);
            expect(ids).toContain('com.tomni.connector.blender');
    expect(ids).not.toContain('com.tomni.ai-challenge');
    expect(ids).not.toContain('com.tomni.sample.notes');
    expect(catalog).toBeDefined();
    for (const entry of catalog!.catalog) {
      expect(entry.manifest.artifact?.signature.keyId).toBe('tomni-store-dev-local');
      expect(() => verifyArtifactSignature(entry.manifest, catalog!.trustedKeys)).not.toThrow();
    }
  });
});
