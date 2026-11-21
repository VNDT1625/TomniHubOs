/**
 * Provision a first-party production signing authority without exposing secret PEM to logs,
 * renderer, source control, or tool results. One key per ID; existing material is never overwritten.
 *
 * Usage: bun scripts/package-apps/provisionProductionSigning.ts
 * GitHub Actions encryption (private source repo): pass --github-secrets explicitly.
 */
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { closeSync, openSync, writeSync } from 'node:fs';
import { mkdir, readFile, chmod } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const KEY_ID = 'tomni-store-2026-10';
const SOURCE_REPO = 'VNDT1625/tomni-hub-agent-os';
const KEY_ROOT = path.join(process.env.LOCALAPPDATA || homedir(), 'Tomni', 'StoreSigning', 'production');
const KEY_FILE = path.join(KEY_ROOT, `${KEY_ID}.private.pem`);
const PUBLIC_FILE = path.join(KEY_ROOT, `${KEY_ID}.public.pem`);

const writeExclusive = (filePath: string, contents: string): void => {
  const descriptor = openSync(filePath, 'wx', 0o600);
  try {
    writeSync(descriptor, contents, 0, 'utf8');
  } finally {
    closeSync(descriptor);
  }
};

const storeEncryptedGithubSecret = async (name: string, value: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.platform === 'win32' ? 'gh.exe' : 'gh',
      ['secret', 'set', name, '--repo', SOURCE_REPO], { stdio: ['pipe', 'ignore', 'pipe'] });
    let failure = '';
    child.stderr.on('data', (chunk: Buffer) => { failure += chunk.toString('utf8').slice(0, 200); });
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`GitHub secret ${name} failed: ${failure.trim() || code}`)));
    child.stdin.end(value);
  });

/** Windows ignores POSIX mode bits. Remove inherited ACLs before creating the private PEM. */
const restrictWindowsDirectory = async (): Promise<void> => {
  if (process.platform !== 'win32') return;
  const username = process.env.USERNAME;
  if (!username) throw new Error('USERNAME is required to create the private production signing directory.');
  await new Promise<void>((resolve, reject) => {
    const child = spawn('icacls.exe',
      [KEY_ROOT, '/inheritance:r', '/grant:r', `${username}:(OI)(CI)F`, '/grant:r', 'SYSTEM:(OI)(CI)F'],
      { stdio: 'ignore' });
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error('Failed to restrict Windows signing directory ACL.')));
  });
};

const main = async (): Promise<void> => {
  await mkdir(KEY_ROOT, { recursive: true, mode: 0o700 });
  await restrictWindowsDirectory();
  let secret: string;
  let created = false;
  try {
    secret = await readFile(KEY_FILE, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const pair = generateKeyPairSync('ed25519');
    secret = pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    writeExclusive(KEY_FILE, secret);
    created = true;
  }
  const publicKey = createPublicKey(secret).export({ format: 'pem', type: 'spki' }).toString();
  const pem = await readFile(PUBLIC_FILE, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    writeExclusive(PUBLIC_FILE, publicKey);
    return publicKey;
  });
  if (pem !== publicKey) throw new Error('Existing public key does not match the protected production secret.');
  if (process.platform !== 'win32') {
    await chmod(KEY_FILE, 0o600);
    await chmod(KEY_ROOT, 0o700);
  }
  if (process.argv.includes('--github-secrets')) {
    await storeEncryptedGithubSecret('TOMNI_STORE_PRODUCTION_PRIVATE_KEY', secret);
    await storeEncryptedGithubSecret('TOMNI_STORE_CATALOG_PRIVATE_KEY', secret);
  }
  // Only public material is printed. Never output the secret PEM.
  const publicDer = createPublicKey(publicKey).export({ format: 'der', type: 'spki' });
  console.log(JSON.stringify({
    keyId: KEY_ID, created, privateKeyPath: KEY_FILE, publicSpkiDerBase64: publicDer.toString('base64'),
    githubSecretsConfigured: process.argv.includes('--github-secrets'),
  }));
};

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Provisioning failed.');
  process.exitCode = 1;
});
