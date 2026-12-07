import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { packageManifestSchema } from '../../packages/desktop/src/common/packages';
import { verifyArtifactSignature } from '../../packages/desktop/src/process/extensions/package-manager/artifactSecurity';

const main = async (): Promise<void> => {
  const root = path.resolve('.');
  const artifactPath = path.join(root, 'store-artifacts/com.tomni.social-1.0.0.dev.tomny');
  const metadata = JSON.parse(await readFile(path.join(root, 'store-artifacts/first-party-package-metadata.dev.json'), 'utf8')) as { keyId: string; publicKey: string; packages: Array<{ manifest: { id: string } }> };
  const archiveBytes = await readFile(artifactPath);
  const archive = await JSZip.loadAsync(archiveBytes);
  const manifestFile = archive.file('tomny-package.json');
  if (!manifestFile) throw new Error('SOCIAL_SIGNED_MANIFEST_MISSING');
  const manifest = packageManifestSchema.parse(JSON.parse(await manifestFile.async('string')));
  if (manifest.id !== 'com.tomni.social' || manifest.artifact?.signature.keyId !== 'tomni-store-dev-local') throw new Error('SOCIAL_DEV_IDENTITY_INVALID');
  const files = Object.values(archive.files).filter((entry) => !entry.dir && entry.name !== 'tomny-package.json').sort((a, b) => a.name.localeCompare(b.name));
  const hash = createHash('sha256');
  let sizeBytes = 0;
  for (const file of files) {
    const bytes = await file.async('nodebuffer');
    hash.update(file.name);
    hash.update('\0');
    hash.update(bytes);
    hash.update('\0');
    sizeBytes += bytes.length;
  }
  if (manifest.artifact.integrity !== 'sha256-' + hash.digest('hex') || manifest.artifact.sizeBytes !== sizeBytes) throw new Error('SOCIAL_ARTIFACT_INTEGRITY_MISMATCH');
  verifyArtifactSignature(manifest, { [metadata.keyId]: metadata.publicKey });
  if (!metadata.packages.some((entry) => entry.manifest.id === manifest.id)) throw new Error('SOCIAL_NOT_IN_DEV_CATALOG');
  console.log(JSON.stringify({ ok: true, signature: 'VALID', keyId: manifest.artifact.signature.keyId, packageId: manifest.id, version: manifest.version, permissions: manifest.permissions, artifactBytes: archiveBytes.length, payloadBytes: sizeBytes, files: files.length, inDevCatalog: true }, null, 2));
  // This verifier imports package/runtime modules that may keep the event loop alive.
  // Exit explicitly only after successful verification; failures retain a non-zero exit code.
  process.exit(0);
};
void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
