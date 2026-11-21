/** Test-only Node MCP client: the port override is restricted to this smoke test. */
import { callBlenderBridge } from '../server/bridge.mjs';
import net from 'node:net';
const port = Number(process.env.TOMNY_BRIDGE_SMOKE_PORT);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('INVALID_SMOKE_PORT');
const call = (tool, args) => callBlenderBridge(tool, args, {
  agentKeyHex: process.env.TOMNY_BRIDGE_SMOKE_AGENT_KEY,
  timeoutMs: 4000,
  connect: () => net.createConnection({ host: '127.0.0.1', port }),
});
const state = await call('ui_state', {});
if (state?.frame !== 12 || state?.mode !== 'OBJECT') throw new Error('BRIDGE_SMOKE_RESPONSE_INVALID');
const edited = await call('op_call', { operator: 'mesh.primitive_cube_add', props: { size: 2 } });
if (edited?.operator !== 'mesh.primitive_cube_add' || !edited?.status?.includes('FINISHED'))
  throw new Error('BRIDGE_SMOKE_OPERATOR_FAILED');
const readBatch = await call('batch', { steps: [
  { name: 'ui_state', arguments: {} },
  { name: 'scene_summary', arguments: { max_objects: 3 } },
] });
if (readBatch?.items?.length !== 2 || readBatch.items[0]?.result?.frame !== 12)
  throw new Error('BRIDGE_BATCH_READ_FAILED');
let blocked = false;
try {
  await call('batch', { steps: [{ name: 'op_call', arguments: { operator: 'mesh.primitive_cube_add' } }] });
} catch (error) {
  blocked = error?.code === 'POLICY_BLOCKED';
}
if (!blocked) throw new Error('BRIDGE_MUTATING_BATCH_WAS_ALLOWED');
const snapshot = await call('checkpoint_create', { label: 'Cross-language checkpoint' });
if (!/^[a-f0-9]{32}$/.test(snapshot?.checkpoint_id ?? '')) throw new Error('CHECKPOINT_CREATE_FAILED');
const restore = await call('checkpoint_restore', { checkpoint_id: snapshot.checkpoint_id });
if (!restore?.restored || !restore?.requires_scene_revalidation) throw new Error('CHECKPOINT_RESTORE_FAILED');
const mark = await call('undo_mark', { label: 'Undo snapshot' });
if (!/^[a-f0-9]{32}$/.test(mark?.mark_id ?? '')) throw new Error('UNDO_MARK_FAILED');
const undo = await call('undo_to', { mark_id: mark.mark_id });
if (!undo?.restored) throw new Error('UNDO_TO_FAILED');
console.log('TOMNY_NODE_BRIDGE_OK reads=1 write=1 batch=read_only checkpoints=create+restore undo=mark+to');
