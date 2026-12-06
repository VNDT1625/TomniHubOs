import { describe, expect, it, vi } from 'vitest';
import {
  matchReferenceAgentProbe,
  probeReferenceAgentHandshake,
  testAgentConnection,
} from '@process/resources/referenceAgentProbe';
import { REFERENCE_NATIVE_AGENTS } from '@/common/models/providerAlternativeRoutes';
import { CORE_ADAPTER_DEFINITIONS } from '@process/experimentalCore/coreRegistry';

describe('reference agent readiness', () => {
  it('has a native core route for every declared ACP alternative', () => {
    for (const p of REFERENCE_NATIVE_AGENTS) {
      const target = CORE_ADAPTER_DEFINITIONS.find((t) => t.id === (p.id === 'gemini-cli' ? 'gemini' : p.id));
      expect(target?.protocol).toBe('acp');
      expect(target?.candidates).toContain(p.command);
      expect(target?.args).toEqual(p.args.split(' '));
      expect(matchReferenceAgentProbe({ command: p.command, acp_args: p.args.split(' ') })).toBe(p);
    }
  });
  it('only launches the fixed native preset without renderer env or modified arguments', async () => {
    const resolve = vi.fn(async (_: string[]) => process.execPath);
    const handshake = vi.fn(async () => ({ step: 'success' as const }));
    await expect(
      testAgentConnection({ command: 'node', acp_args: ['-e', 'malicious'] }, resolve, handshake)
    ).resolves.toMatchObject({ step: 'cli_only' });
    await expect(
      testAgentConnection({ command: 'agy', acp_args: ['acp', '--other'] }, resolve, handshake)
    ).resolves.toMatchObject({ step: 'cli_only' });
    await expect(
      testAgentConnection({ command: 'agy', acp_args: ['acp'], env: { FOO: 'bar' } }, resolve, handshake)
    ).resolves.toMatchObject({ step: 'cli_only' });
    expect(handshake).not.toHaveBeenCalled();
    await expect(testAgentConnection({ command: 'agy', acp_args: ['acp'] }, resolve, handshake)).resolves.toEqual({
      step: 'success',
    });
    expect(handshake).toHaveBeenCalledWith({ executable: process.execPath, args: ['acp'] });
    await expect(
      testAgentConnection({ command: 'agy', acp_args: ['acp'] }, async () => null, handshake)
    ).resolves.toMatchObject({ step: 'fail_cli' });
  });
  it('requires a real initialize reply and rejects a version mismatch or a process that just exits', async () => {
    const reply = (version: string) =>
      'process.stdin.once("data",()=>{console.log(JSON.stringify({jsonrpc:"2.0",id:1,result:{protocolVersion:' +
      version +
      ',agentCapabilities:{}}}));setInterval(()=>{},1000)})';
    await expect(
      probeReferenceAgentHandshake({ executable: process.execPath, args: ['-e', reply('1')], timeoutMs: 4000 })
    ).resolves.toEqual({ step: 'success' });
    await expect(
      probeReferenceAgentHandshake({ executable: process.execPath, args: ['-e', reply('999')], timeoutMs: 4000 })
    ).resolves.toMatchObject({ step: 'fail_acp' });
    await expect(
      probeReferenceAgentHandshake({ executable: process.execPath, args: ['-e', 'process.exit(0)'], timeoutMs: 4000 })
    ).resolves.toMatchObject({ step: 'fail_acp' });
  });
});
