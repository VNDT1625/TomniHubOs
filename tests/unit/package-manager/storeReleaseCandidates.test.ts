import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { FIRST_PARTY_PACKAGE_TRUSTED_KEYS, parsePackageManifest } from '@/common/packages';
import { verifyArtifactSignature } from '@process/extensions/package-manager/artifactSecurity';

const signedReleasePackageIds = [
  'com.tomni.browser',
  'com.tomni.ide',
  'com.tomni.automation-studio',
  'com.tomni.company',
  'com.tomni.knowledge',
  'com.tomni.pet',
  'com.tomni.document-studio',
  'com.tomni.design-studio',
  'com.tomni.runtime-pilot',
  'com.tomni.studio',
];

describe('new first-party Store release artifacts', () => {
  for (const id of signedReleasePackageIds) {
    it(`verifies the new Ed25519 signature and complete ZIP payload: ${id}`, async () => {
      const bytes = await readFile(path.resolve('store-artifacts', `${id}-1.0.1.tomny`));
      const archive = await JSZip.loadAsync(bytes);
      const manifestFile = archive.file('tomny-package.json');
      expect(manifestFile).not.toBeNull();
      const manifest = parsePackageManifest(JSON.parse(await manifestFile!.async('string')) as unknown);
      expect(manifest.id).toBe(id);
      expect(manifest.version).toBe('1.0.1');
      expect(manifest.artifact?.signature.keyId).toBe('tomni-store-2026-10');
      expect(() => verifyArtifactSignature(manifest, FIRST_PARTY_PACKAGE_TRUSTED_KEYS)).not.toThrow();
      const payload = Object.values(archive.files)
        .filter((file) => !file.dir && file.name !== 'tomny-package.json')
        .toSorted((a, b) => a.name.localeCompare(b.name));
      const digest = createHash('sha256');
      let totalBytes = 0;
      for (const file of payload) {
        expect(path.isAbsolute(file.name)).toBe(false);
        expect(file.name).not.toContain('..');
        const content = await file.async('nodebuffer');
        digest.update(file.name);
        digest.update('\0');
        digest.update(content);
        digest.update('\0');
        totalBytes += content.byteLength;
      }
      expect(manifest.artifact?.integrity).toBe(`sha256-${digest.digest('hex')}`);
      expect(manifest.artifact?.sizeBytes).toBe(totalBytes);
    });
  }
});
