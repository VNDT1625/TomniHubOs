import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHarnessProfileStore, selectHarnessAutomatically, validateHarnessDraft } from '@process/services/database/nativeConversation/harnessProfileStore';
import { DEFAULT_HARNESS_TOOLSET, DEFAULT_HARNESS_EXECUTION, harnessAgentKey, isRunnableHarness, materializeHarnessPipeline, type HarnessDraft } from '@/common/types/harness';
import { getAgentKey } from '@/renderer/pages/guid/hooks/agentSelectionUtils';

let dir: string;
let file: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tomny-harness-')); file = path.join(dir, 'profiles.json'); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
const draft = (name = 'Tomny Code'): HarnessDraft => ({
  name, pipeline: { schemaVersion: 1, id: 'p', name: 'Pipeline', enabled: true, stages: [] },
  toolsetId: DEFAULT_HARNESS_TOOLSET, executionId: DEFAULT_HARNESS_EXECUTION,
});
describe('versioned chat harness profiles', () => {
  it('validates the complete draft against the live catalog before commit', () => {
    const base = draft();
    const catalog = { toolsets: [], executions: [] };
    const phase = (id: string) => id === 'builtin:rtk-knowledge' ? 'retrieve' : undefined;
    const stage = { id: 's', stageRegistryId: 'builtin:rtk-knowledge', phase: 'retrieve' as const, enabled: true };
    const next = { ...base, pipeline: { ...base.pipeline, stages: [stage] } };
    expect(validateHarnessDraft(next, catalog, phase)).toMatchObject(next);
    expect(() => validateHarnessDraft({ ...next, toolsetId: 'missing' }, catalog, phase)).toThrow('HARNESS_RUNTIME_UNAVAILABLE');
    expect(() => validateHarnessDraft({ ...next, pipeline: { ...next.pipeline, stages: [stage, stage] } }, catalog, phase)).toThrow('HARNESS_DUPLICATE_STAGE');
    expect(() => validateHarnessDraft({ ...next, pipeline: { ...next.pipeline, stages: [{ ...stage, phase: 'post_model' }] } }, catalog, phase)).toThrow('HARNESS_STAGE_UNAVAILABLE');
    expect(() => validateHarnessDraft({ ...next, pipeline: { ...next.pipeline, stages: [{ ...stage, stageRegistryId: 'missing' }] } }, catalog, phase)).toThrow('HARNESS_STAGE_UNAVAILABLE');
  });
  it('replaces a native mechanism independently of pipeline order and pins its revision', () => {
    const store = createHarnessProfileStore(file);
    const id = 'harness-stage:' + 'a'.repeat(64);
    const base = draft();
    base.pipeline = { ...base.pipeline, stages: [
      { id: 'one', stageRegistryId: 'builtin:user-hooks', phase: 'pre_query', enabled: true },
      { id: 'two', stageRegistryId: 'builtin:rtk-knowledge', phase: 'retrieve', enabled: true, config: { connectorInput: { query: 'React' } } },
      { id: 'three', stageRegistryId: 'builtin:output-security', phase: 'post_model', enabled: true },
    ] };
    const original = store.create(base);
    const saved = store.update(original.id, original.revision, { ...base, mechanismOverrides: { 'builtin:rtk-knowledge': id } });
    const catalog = { toolsets: [], executions: [], stages: [{ id, title: 'Documentation', description: 'Read-only mechanism', packageId: 'example.docs', phase: 'retrieve' as const, replaces: 'builtin:rtk-knowledge' as const }] };
    const reopened = createHarnessProfileStore(file);
    const loaded = reopened.resolve(saved, true);
    expect(isRunnableHarness(loaded, catalog)).toBe(true);
    expect(isRunnableHarness(loaded, { toolsets: [], executions: [] })).toBe(false);
    expect(materializeHarnessPipeline(loaded, catalog).stages).toEqual([base.pipeline.stages[0], { ...base.pipeline.stages[1], stageRegistryId: id }, base.pipeline.stages[2]]);
    expect(loaded.pipeline).toEqual(base.pipeline);
    expect(materializeHarnessPipeline(reopened.resolve(original), catalog)).toEqual(base.pipeline);
    expect(() => materializeHarnessPipeline(loaded, { ...catalog, stages: [{ ...catalog.stages[0], replaces: undefined }] })).toThrow('HARNESS_MECHANISM_UNAVAILABLE');
    expect(() => store.create({ ...base, mechanismOverrides: { 'builtin:laya-security': id } })).toThrow('HARNESS_INVALID_MECHANISM');
  });
  it('saves metadata and all three components as a single revision', () => {
    const store = createHarnessProfileStore(file);
    const original = store.create({ ...draft(), description: 'Programming' });
    const updated = store.update(original.id, 1, { ...draft('Research'), description: 'Research sources', toolsetId: 'example.tools', executionId: 'example.logic', pipeline: { ...original.pipeline, enabled: false } });
    const reopened = createHarnessProfileStore(file);
    expect(reopened.resolve(original, true)).toEqual(original);
    expect(reopened.resolve(updated, true)).toMatchObject({ name: 'Research', description: 'Research sources', toolsetId: 'example.tools', executionId: 'example.logic', pipeline: { enabled: false }, revision: 2 });
    expect(() => store.create({ ...draft(), description: 'x'.repeat(1001) })).toThrow('HARNESS_INVALID_DESCRIPTION');
  });
  it('routes to a compatible saved revision using local Laya', async () => {
    const store = createHarnessProfileStore(file);
    const code = store.create({ ...draft(), description: 'Code debug' });
    const blocked = store.create({ ...draft('Unavailable'), description: 'Debug', executionId: 'unavailable' });
    const args = { request: 'Debug code', profiles: [blocked, code], catalog: { toolsets: [], executions: [] }, stageAvailable: () => true };
    expect(await selectHarnessAutomatically({ ...args, predictor: async () => ({ answers: { harness: { choice: 'h0', confidence: .9 } } }) })).toEqual({ id: code.id, revision: 1 });
    for (const choice of ['h1', 'default', 'unexpected']) {
      expect(await selectHarnessAutomatically({ ...args, predictor: async () => ({ answers: { harness: { choice, confidence: .9 } } }) })).toBeUndefined();
    }
    expect(await selectHarnessAutomatically({ ...args, predictor: async () => ({ answers: { harness: { choice: 'h0', confidence: .2 } } }) })).toBeUndefined();
    expect(await selectHarnessAutomatically({ ...args, timeoutMs: 1, predictor: () => new Promise(() => {}) })).toBeUndefined();
  });
  it('persists independent profiles and original revisions across restarts', () => {
    const store = createHarnessProfileStore(file);
    const code = store.create(draft());
    const research = store.create(draft('Tomny Research'));
    const updated = store.update(code.id, code.revision, { ...draft(), pipeline: { ...code.pipeline, enabled: false } });
    expect(updated.revision).toBe(2);
    const reopened = createHarnessProfileStore(file);
    expect(reopened.list().map((p) => p.name)).toEqual(['Tomny Code', 'Tomny Research']);
    expect(reopened.resolve(code).pipeline.enabled).toBe(true);
    expect(reopened.resolve(updated).pipeline.enabled).toBe(false);
    expect(reopened.resolve(research).pipeline.enabled).toBe(true);
  });
  it('archives without invalidating chats pinned to that revision', () => {
    const store = createHarnessProfileStore(file);
    const profile = store.create(draft());
    store.archive(profile.id);
    const reopened = createHarnessProfileStore(file);
    expect(reopened.list()).toEqual([]);
    expect(reopened.get(profile.id)).toBeUndefined();
    expect(reopened.resolve(profile)).toEqual(profile);
  });
  it('refuses stale writes and malformed imports', () => {
    const store = createHarnessProfileStore(file);
    const p = store.create(draft());
    store.update(p.id, 1, draft('Edited'));
    expect(() => store.update(p.id, 1, draft('Stale'))).toThrow('HARNESS_REVISION_CONFLICT');
    expect(() => store.create({ ...draft(), pipeline: {} })).toThrow('HARNESS_INVALID');
    expect(() => store.resolve({ id: p.id, revision: 99 })).toThrow('HARNESS_REVISION_NOT_FOUND');
  });
  it('stores external dependencies as drafts but never silently executes the default logic instead', () => {
    const store = createHarnessProfileStore(file);
    const profile = store.create({ ...draft(), toolsetId: 'community.tools', executionId: 'community.logic' });
    expect(isRunnableHarness(profile)).toBe(false);
    expect(() => store.resolve(profile)).toThrow('HARNESS_RUNTIME_UNAVAILABLE');
  });
  it('does not collapse two harnesses into the same existing Agent Selector identity', () => {
    const store = createHarnessProfileStore(file);
    const profiles = [store.create(draft()), store.create(draft('Tomny Research'))];
    const keys = profiles.map((p) => getAgentKey({ id: harnessAgentKey(p.id), agent_type: 'tomnyagentic', agent_source: 'extension', backend: 'tomnyagentic' }));
    expect(new Set(keys).size).toBe(2);
    expect(keys[0]).toBe(harnessAgentKey(profiles[0].id));
    expect(getAgentKey({ id: 'codex', agent_type: 'acp', backend: 'codex' })).toBe('codex');
  });
  it('does not change persisted state if callers mutate a returned object', () => {
    const store = createHarnessProfileStore(file);
    const p = store.create(draft());
    p.pipeline.enabled = false;
    expect(store.resolve(p).pipeline.enabled).toBe(true);
  });
});
