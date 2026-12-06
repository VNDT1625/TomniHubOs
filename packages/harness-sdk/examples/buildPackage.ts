import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { wasmFixture } from '../src/wasmFixture';

const destination = process.argv[2];
if (!destination) throw new Error('Usage: bun run packages/harness-sdk/examples/buildPackage.ts <new-directory>');
const root = path.resolve(destination);
await mkdir(root);
await mkdir(path.join(root, 'payload'));
const manifest = {
  schemaVersion: 1, id: 'com.example.harness-demo', publisherId: 'com.example',
  name: 'Harness fixture', description: 'Developer fixture, not a production reasoning agent',
  type: 'agent-capsule', bundleKind: 'single', version: '1.0.0',
  engines: { tomni: '*' }, modules: [], permissions: [], dependencies: [], tags: ['harness'],
  contributions: {
    version: 1,
    harnessToolsets: [{ id: 'demo-tools', title: 'Demo tools', scope: 'chat', abi: 'wasm-json-v1',
      tools: [{ id: 'lookup', description: 'Returns a deterministic synthetic observation', inputType: 'text', outputType: 'text', wasm: wasmFixture(['synthetic observation']) }] }],
    harnessExecutions: [{ id: 'demo-execution', title: 'Demo execution', abi: 'wasm-json-v1',
      wasm: wasmFixture([{ kind: 'tool', id: 'lookup', input: 'test' }, { kind: 'model', messages: [{ role: 'user', text: 'synthetic prompt' }] }, { kind: 'return', text: 'Fixture completed' }]) }],
  },
};
await writeFile(path.join(root, 'tomny-package.json'), JSON.stringify(manifest, null, 2));
await writeFile(path.join(root, 'payload', 'README.txt'), 'Deterministic local harness test fixture. Review and replace publisher identity before distribution.\n');
console.log('Created fixture project:', root);
