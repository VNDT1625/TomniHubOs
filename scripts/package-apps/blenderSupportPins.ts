import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { hashDirectoryTree } from '../../packages/desktop/src/process/integrations/connections/hosts/exec/sourceTree';

const root = path.resolve(__dirname, '../../packages/package-apps/connector-blender');
const addon = path.join(root, 'source', 'addon', 'tomni_bridge');
const sha = (data: Buffer): string => createHash('sha256').update(data).digest('hex');
const [entry, policy, tree, source] = await Promise.all([
  readFile(path.join(addon, '__init__.py')),
  readFile(path.join(addon, 'ops-policy.json')),
  hashDirectoryTree(addon),
  hashDirectoryTree(path.join(root, 'source')),
]);
if (!tree.ok || !source.ok) throw new Error('Invalid source tree');
console.log(JSON.stringify({ entrySha256: sha(entry), policySha256: sha(policy), addonDirSha256: tree.digest, sourceSha256: source.digest }, null, 2));
