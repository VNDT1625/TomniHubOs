import { describe, expect, it } from 'vitest';
import { FoundationTrustRuntime } from '@/process/foundation/runKernel';
import { TrustBroker } from '@/process/foundation/trustBroker';

describe('shared MCP transport trust', () => {
  it('requires the current actor, allowed origin and existing capability, and respects revocation', async () => {
    let actor = 'account-a';
    const runtime = new FoundationTrustRuntime({
      actorId: () => actor,
      trustBroker: new TrustBroker({ allowedOrigins: ['tomny://external-mcp-capability'], allowedCapabilities: ['target.execute'] }),
    });
    const input = { actorId: actor, runId: 'session', targetId: 'capability:desktop', workspaceScope: 'C:/workspace', origin: 'tomny://external-mcp-capability' };
    expect(await runtime.allowsToolTransport(input)).toBe(true);
    expect(await runtime.allowsToolTransport({ ...input, origin: 'unknown' })).toBe(false);
    actor = 'account-b';
    expect(await runtime.allowsToolTransport(input)).toBe(false);
    actor = 'account-a';
    runtime.revoke('test');
    expect(await runtime.allowsToolTransport(input)).toBe(false);
  });
  it('does not invent a grant when the existing broker refuses the capability', async () => {
    const runtime = new FoundationTrustRuntime({ actorId: () => 'a', trustBroker: new TrustBroker({ allowedOrigins: ['tomny://external-mcp-capability'], allowedCapabilities: [] }) });
    expect(await runtime.allowsToolTransport({ actorId: 'a', runId: 's', targetId: 'capability:packages', workspaceScope: 'C:/workspace', origin: 'tomny://external-mcp-capability' })).toBe(false);
  });
});
