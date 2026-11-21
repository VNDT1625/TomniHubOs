/** Verify the actual optional Blender .tomny artifact, not just its source tree. No network or Blender executable. */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import JSZip from 'jszip';
import { packageManifestSchema } from '../../packages/desktop/src/common/packages';
import {
  computeArtifactIntegrity,
  verifyArtifactSignature,
} from '../../packages/desktop/src/process/extensions/package-manager/artifactSecurity';

import { hashDirectoryTree } from '../../packages/desktop/src/process/integrations/connections/hosts/exec/sourceTree';

const file = path.resolve(
  process.argv[2] || path.join(__dirname, '../../store-artifacts/com.tomni.connector.blender-0.1.0.dev.tomny')
);
const allow = new Set([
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
]);
const temp = await mkdtemp(path.join(os.tmpdir(), 'tomni-blender-artifact-'));
try {
  const archive = await JSZip.loadAsync(await readFile(file));
  const entries = Object.values(archive.files).filter((entry) => !entry.dir);
  const files = entries.filter((entry) => entry.name !== 'tomny-package.json');
  if (files.length !== allow.size || files.some((entry) => !allow.has(entry.name)))
    throw new Error('The archive contains unexpected or missing executable content');
  const manifestRaw = archive.file('tomny-package.json');
  if (!manifestRaw) throw new Error('The signed manifest is missing');
  const parsed = packageManifestSchema.safeParse(JSON.parse(await manifestRaw.async('string')));
  if (!parsed.success) throw new Error('The package manifest is invalid');
  const manifest = parsed.data;
  if (manifest.id !== 'com.tomni.connector.blender' || manifest.type !== 'agent-capsule')
    throw new Error('Not the Blender Support package');
  const hash = createHash('sha256');
  let sizeBytes = 0;
  for (const entry of files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const payload = await entry.async('nodebuffer');
    hash.update(entry.name);
    hash.update('\0');
    hash.update(payload);
    hash.update('\0');
    sizeBytes += payload.length;
    const target = path.join(temp, entry.name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, payload, { flag: 'wx' });
  }
  if (manifest.artifact?.integrity !== 'sha256-' + hash.digest('hex') || manifest.artifact.sizeBytes !== sizeBytes)
    throw new Error('Archive bytes do not match the declared signed manifest integrity');
  // Compare with the *installer's* filesystem scanner, not only the packager's
  // checksum implementation. Otherwise ordering bugs can pass both tests.
  const installedIntegrity = await computeArtifactIntegrity(temp, undefined, { setupOutputs: 'reject' });
  if (
    installedIntegrity.integrity !== manifest.artifact.integrity ||
    installedIntegrity.sizeBytes !== manifest.artifact.sizeBytes
  )
    throw new Error('Signed Blender artifact would fail Store installation integrity verification');
  const metadata = JSON.parse(
    await readFile(path.join(__dirname, '../../store-artifacts/first-party-package-metadata.dev.json'), 'utf8')
  ) as {
    keyId: string;
    publicKey: string;
  };
  if (manifest.artifact.signature.keyId === metadata.keyId)
    verifyArtifactSignature(manifest, { [metadata.keyId]: metadata.publicKey });
  const adapter = JSON.parse(await readFile(path.join(temp, 'adapter/adapter.json'), 'utf8'));
  const conn = adapter.connections.find((item: { kind: string }) => item.kind === 'mcp');
  if (!conn || Object.keys(conn.toolClasses).length !== 30 || conn.command !== 'node')
    throw new Error('Adapter does not declare the expected thirty tools');
  const addon = await hashDirectoryTree(path.join(temp, conn.connector.addon.dir));
  if (!addon.ok || addon.digest !== conn.connector.addon.dirSha256)
    throw new Error('The extracted addon does not match its signed pin');
  const result = spawnSync('node', [path.join(temp, 'source/server/index.mjs')], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000,
    input: [
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      '',
    ].join('\n'),
    env: { ...process.env, TOMNY_BLENDER_AGENT_KEY: '' },
  });
  if (result.status !== 0)
    throw new Error('Packaged MCP could not run: ' + (result.stderr || result.error?.message || result.status));
  const output = result.stdout
    .trim()
    .split(/\r?\n/u)
    .map((row) => JSON.parse(row));
  const names: string[] =
    output.find((response) => response.id === 2)?.result?.tools?.map((item: { name: string }) => item.name) || [];
  if (names.length !== 30 || new Set(names).size !== 30 || names.some((name) => !(name in conn.toolClasses)))
    throw new Error('Packaged MCP does not expose thirty matching tools');
  console.log(
    JSON.stringify({
      ok: true,
      artifact: path.basename(file),
      files: files.length,
      sizeBytes,
      tools: names.length,
      addonHashMatched: true,
      runnableMcp: true,
    })
  );
} finally {
  await rm(temp, { recursive: true, force: true });
}
// Package schema imports initialize shared storage in this CLI process. Verification
// has completed and the temporary extraction was removed; close those handles.
process.exit(0);
