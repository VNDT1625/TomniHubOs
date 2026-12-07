/**
 * Build a signed, optional Tomny Blender Support package. It contains NO builtin Core tools:
 * one adapter document, thirty package-local MCP tools, and the Tomni-owned Blender add-on.
 * Publishing the result to Store requires a separate signed release/deployment.
 */
import { createHash, sign } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import {
  packageManifestSchema,
  packageSignaturePayload,
  type PackageManifest,
} from '../../packages/desktop/src/common/packages';
import { loadPackageSigningKey } from './signing';
import { verifyArtifactSignature } from '../../packages/desktop/src/process/extensions/package-manager/artifactSecurity';
import { createPackageBuildProvenance } from './buildProvenance';

const repo = path.resolve(__dirname, '../..');
const pkg = path.join(repo, 'packages/package-apps/connector-blender');
const output = path.resolve(process.env.TOMNI_PACKAGE_OUTPUT_ROOT || path.join(repo, 'store-artifacts'));
const filenames = [
  'adapter/adapter.json',
  'source/server/index.mjs',
  'source/server/bridge.mjs',
  'source/server/tools/catalog.mjs',
  'source/server/tools/dispatch.mjs',
  'source/addon/tomni_bridge/__init__.py',
  'source/addon/tomni_bridge/bridge.py',
  'source/addon/tomni_bridge/operations.py',
  'source/addon/tomni_bridge/actions.py',
  'source/addon/tomni_bridge/advanced.py',
  'source/addon/tomni_bridge/capture.py',
  'source/addon/tomni_bridge/ops_policy.py',
  'source/addon/tomni_bridge/path_gate.py',
  'source/addon/tomni_bridge/ops-policy.json',
];

const main = async (): Promise<void> => {
  const raw = JSON.parse(await readFile(path.join(pkg, 'tomny-package.json'), 'utf8')) as PackageManifest;
  if (raw.id !== 'com.tomni.connector.blender' || raw.type !== 'agent-capsule')
    throw new Error('Wrong package identity');
  const adapter = JSON.parse(await readFile(path.join(pkg, 'adapter/adapter.json'), 'utf8')) as {
    connections?: Array<{ kind: string; command?: string; args?: string[]; connector?: { addon?: { dir: string } } }>;
  };
  const connections = adapter.connections?.filter((c) => c.kind === 'mcp') ?? [];
  if (
    connections.length !== 1 ||
    connections[0].command !== 'node' ||
    connections[0].args?.join(',') !== 'source/server/index.mjs' ||
    connections[0].connector?.addon?.dir !== 'source/addon/tomni_bridge'
  ) {
    throw new Error('Only the reviewed Tomny Blender Bridge connection can be packaged');
  }
  const files: Array<{ relativePath: string; content: Buffer }> = [];
  for (const name of filenames) {
    const full = path.join(pkg, name);
    // A symlink/junction could substitute executable content after review.
    const stat = await lstat(full);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8 * 1024 * 1024)
      throw new Error('Unverified package file: ' + name);
    files.push({ relativePath: name, content: await readFile(full) });
  }
  // Verify the entire addon directory and the signed pins, before signing.
  const { hashDirectoryTree } =
    await import('../../packages/desktop/src/process/integrations/connections/hosts/exec/sourceTree');
  const tree = await hashDirectoryTree(path.join(pkg, 'source/addon/tomni_bridge'));
  const pin = connections[0].connector?.addon as { sha256: string; dirSha256: string } | undefined;
  const digest = createHash('sha256')
    .update(files.find((f) => f.relativePath.endsWith('/__init__.py'))!.content)
    .digest('hex');
  if (!tree.ok || !pin || tree.digest !== pin.dirSha256 || pin.sha256 !== digest)
    throw new Error('The reviewed addon folder does not match the signed pins');
  // Use the exact ordinal order required by PackageManagerService.computeArtifactIntegrity.
  // Locale-aware sorting can sign a digest the installer will always reject.
  files.sort((a, b) => (a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0));
  const hash = createHash('sha256');
  let sizeBytes = 0;
  for (const file of files) {
    hash.update(file.relativePath);
    hash.update('\0');
    hash.update(file.content);
    hash.update('\0');
    sizeBytes += file.content.length;
  }
  const key = await loadPackageSigningKey();
  const buildProvenance = createPackageBuildProvenance(repo, 'tomny-blender-support-builder@1');
  const unsigned: PackageManifest = {
    ...raw,
    buildProvenance,
    artifact: {
      integrity: 'sha256-' + hash.digest('hex'),
      sizeBytes,
      signature: { algorithm: 'ed25519', keyId: key.keyId, value: '' },
    },
  };
  const signature = sign(null, Buffer.from(packageSignaturePayload(unsigned)), key.privateKey).toString('base64');
  const manifest: PackageManifest = {
    ...unsigned,
    artifact: { ...unsigned.artifact!, signature: { ...unsigned.artifact!.signature, value: signature } },
  };
  verifyArtifactSignature(manifest, { [key.keyId]: key.publicKey });
  if (!packageManifestSchema.safeParse(manifest).success)
    throw new Error('Signed manifest fails Store schema validation');
  const archive = new JSZip();
  archive.file('tomny-package.json', JSON.stringify(manifest, null, 2) + '\n');
  for (const file of files) archive.file(file.relativePath, file.content);
  await mkdir(output, { recursive: true });
  const archiveName = `${manifest.id}-${manifest.version}${key.production ? '' : '.dev'}.tomny`;
  await writeFile(
    path.join(output, archiveName),
    await archive.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
      platform: 'UNIX',
    }),
    { mode: 0o600 }
  );
  // Development-only, explicitly opt-in Store fixture. Keep other development
  // packages; do not mix manifests signed with different local keys. Never
  // change production catalog metadata here (publishing needs review).
  if (!key.production) {
    const metadataPath = path.join(output, 'first-party-package-metadata.dev.json');
    let preserved: Array<{ artifactUrl: string; manifest: PackageManifest }> = [];
    try {
      const previous = JSON.parse(await readFile(metadataPath, 'utf8')) as {
        keyId: string;
        publicKey: string;
        packages: Array<{ artifactUrl: string; manifest: PackageManifest }>;
      };
      if (previous.keyId !== key.keyId || previous.publicKey !== key.publicKey) {
        throw new Error('Blender development signing key differs from the existing Store fixture key');
      }
      if (!Array.isArray(previous.packages)) throw new Error('Invalid development Store metadata');
      preserved = previous.packages.filter((entry) => entry.manifest.id !== manifest.id);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const metadata = {
      keyId: key.keyId,
      publicKey: key.publicKey,
      packages: [...preserved, { artifactUrl: archiveName, manifest }].sort((a, b) =>
        a.manifest.id.localeCompare(b.manifest.id)
      ),
    };
    await writeFile(metadataPath, JSON.stringify(metadata, null, 2) + '\n', { mode: 0o600 });
  }
  console.log(
    JSON.stringify({
      artifact: archiveName,
      id: manifest.id,
      version: manifest.version,
      files: files.length,
      sizeBytes,
      signing: key.production ? 'production' : 'development',
    })
  );
};

void main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : 'Blender package build failed');
    process.exit(1);
  });
