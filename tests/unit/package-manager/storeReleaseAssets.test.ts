import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  FIRST_PARTY_PACKAGE_CATALOG,
  FIRST_PARTY_PACKAGE_TRUSTED_KEYS,
  parsePackageManifest,
} from '@/common/packages';
import {
  packageArtifactManifestsMatch,
  verifyArtifactSignature,
} from '@process/extensions/package-manager/artifactSecurity';

/**
 * Signed legacy Store assets may be staged into a DRAFT release only after this verification.
 * A passing signature check alone does NOT constitute a production publication review.
 */
const signedLegacyPackages = [
  'com.tomni.calculator',
  'com.tomni.design-studio',
  'com.tomni.document-studio',
  'com.tomni.ide',
  'com.tomni.studio',
] as const;

describe('existing first-party Store release artifact integrity', () => {
  for (const packageId of signedLegacyPackages) {
    it(`verifies the signature, integrity and manifest for ${packageId}`, async () => {
      const fileName = `${packageId}-1.0.0.tomni-package.json`;
      const artifact = JSON.parse(
        await readFile(path.resolve('store-artifacts', fileName), 'utf8')
      ) as {
        format: string;
        manifest: unknown;
        files: Record<string, string>;
      };

      expect(artifact.format).toBe('tomni-package-bundle-v1');
      const manifest = parsePackageManifest(artifact.manifest);
      expect(manifest.id).toBe(packageId);
      expect(manifest.version).toBe('1.0.0');
      expect(['tomni-store-2026-01', 'tomni-store-2026-02']).toContain(manifest.artifact?.signature.keyId);
      expect(() => verifyArtifactSignature(manifest, FIRST_PARTY_PACKAGE_TRUSTED_KEYS)).not.toThrow();

      const hash = createHash('sha256');
      let total = 0;
      for (const [name, encoded] of Object.entries(artifact.files).toSorted(([a], [b]) =>
        a.localeCompare(b)
      )) {
        expect(path.isAbsolute(name)).toBe(false);
        expect(name).not.toContain('..');
        expect(name).not.toContain(String.fromCharCode(0));
        const bytes = Buffer.from(encoded, 'base64');
        hash.update(name);
        hash.update('\0');
        hash.update(bytes);
        hash.update('\0');
        total += bytes.byteLength;
      }
      expect(manifest.artifact?.integrity).toBe(`sha256-${hash.digest('hex')}`);
      expect(manifest.artifact?.sizeBytes).toBe(total);

      const catalogEntry = FIRST_PARTY_PACKAGE_CATALOG.find((entry) => entry.manifest.id === packageId);
      if (catalogEntry?.manifest.version === manifest.version) {
        expect(packageArtifactManifestsMatch(catalogEntry.manifest, manifest)).toBe(true);
        expect(new URL(catalogEntry.artifactUrl!).pathname.endsWith(`/${fileName}`)).toBe(true);
      }
    });
  }
});
