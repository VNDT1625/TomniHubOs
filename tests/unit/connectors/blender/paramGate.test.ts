import { describe, expect, it } from 'vitest';
import { createConnectorConsentStore } from '@process/connectors/consent';
import { createConnectorToolGate, type ConnectorRiskEvaluator } from '@process/connectors/gate';
import type { ConnectorToolIndex } from '@process/connectors/toolIndex';
import type { ConnectorToolClass } from '@/common/packages/adapter';

const TOOL = 'mcp__tomni_blender__op_call';
const index = (toolClass: ConnectorToolClass): ConnectorToolIndex => ({
  resolve: async (name) =>
    name === TOOL
      ? {
          connectorKey: 'blender:bridge',
          packageId: 'blender',
          connectionId: 'bridge',
          serverName: 'tomni_blender',
          tool: 'op_call',
          toolClass,
          classified: true,
          classificationSource: 'manifest',
        }
      : undefined,
  list: async () => [],
});
const build = (toolClass: ConnectorToolClass, risk: ConnectorRiskEvaluator) => {
  const store = createConnectorConsentStore();
  const gate = createConnectorToolGate(index(toolClass), store, risk);
  gate.beginRun('r', { conversationId: 'c' });
  return { gate, store };
};

describe('parameter-aware connector risk seam', () => {
  it('raises risk above a signed read declaration and re-asks on each destructive operator', async () => {
    const { gate } = build('read', async () => ({ action: 'allow', minClass: 'destructive' }));
    expect(await gate.evaluate({ requestId: 'r', tool: TOOL, input: { op: 'object.delete' } })).toMatchObject({
      action: 'ask',
    });
    expect(gate.neverRemember(TOOL)).toBe(true);
    gate.recordAnswer('r', TOOL, true);
    expect(await gate.evaluate({ requestId: 'r', tool: TOOL })).toMatchObject({ action: 'ask' });
  });

  it('one-time outside-root approval is never remembered even after a prior write grant', async () => {
    let outsideRoot = false;
    const { gate, store } = build('write', async () =>
      outsideRoot ? { action: 'ask', reason: 'Path outside allowed folders' } : { action: 'allow' }
    );
    expect(await gate.evaluate({ requestId: 'r', tool: TOOL })).toMatchObject({ action: 'ask' });
    gate.recordAnswer('r', TOOL, true);
    expect(store.writeRemembered('c', 'blender:bridge', 'op_call')).toBe(true);
    outsideRoot = true;
    expect(await gate.evaluate({ requestId: 'r', tool: TOOL })).toMatchObject({
      action: 'ask',
      reason: 'Path outside allowed folders',
    });
    gate.recordAnswer('r', TOOL, true);
    expect(await gate.evaluate({ requestId: 'r', tool: TOOL })).toMatchObject({ action: 'ask' });
  });

  it('blocks an unknown operator and never allows approval to override a policy denial', async () => {
    const { gate } = build('read', async () => ({ action: 'deny', reason: 'POLICY_UNCLASSIFIED' }));
    expect(await gate.evaluate({ requestId: 'r', tool: TOOL })).toEqual({
      action: 'deny',
      reason: 'POLICY_UNCLASSIFIED',
    });
    gate.recordAnswer('r', TOOL, true);
    expect(await gate.evaluate({ requestId: 'r', tool: TOOL })).toMatchObject({ action: 'deny' });
  });

  it('cannot lower code-execution risk and still needs Allow scripts', async () => {
    const { gate, store } = build('code-execution', async () => ({ action: 'allow', minClass: 'read' }));
    expect(await gate.evaluate({ requestId: 'r', tool: TOOL })).toMatchObject({ action: 'deny' });
    store.setSessionCodeExecution('c', 'blender:bridge', true);
    expect(await gate.evaluate({ requestId: 'r', tool: TOOL })).toMatchObject({ action: 'ask' });
  });

  it('fails closed when the parameter evaluator throws', async () => {
    const { gate } = build('read', async () => {
      throw new Error('Path resolver failed');
    });
    const result = await gate.evaluate({ requestId: 'r', tool: TOOL });
    expect(result).toMatchObject({ action: 'deny' });
    expect(JSON.stringify(result)).not.toContain('Path resolver failed');
  });

  it('an unattended run cannot approve destructive behavior', async () => {
    const { gate, store } = build('read', async () => ({ action: 'allow', minClass: 'destructive' }));
    const end = store.beginAutomationRun('r');
    try {
      expect(await gate.evaluate({ requestId: 'r', tool: TOOL })).toMatchObject({ action: 'deny' });
    } finally {
      end();
    }
  });
});
