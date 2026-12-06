import { describe, expect, it, vi } from 'vitest';
import * as path from 'node:path';

import { createResourceCoordinator } from '@/process/resource/resourceCoordinator';
import {
  createWorkflowCoordinatorAdmission,
  executeToolWorkflow,
  type WorkflowToolStep,
} from '@/process/agentRuntime/agentMesh/workflowEngine';

const step = (id: string, dependsOn: string[] = [], more: Partial<WorkflowToolStep> = {}): WorkflowToolStep => ({
  id,
  tool: 'mock_read',
  input: { filePath: id },
  dependsOn,
  ...more,
});

const gate = (initial: number) => {
  let capacity = initial;
  let running = 0;
  let peak = 0;
  let nextLeaseId = 0;
  const pending: Array<{ resolve: (value: { id: string; waitMs: number }) => void; id: string }> = [];
  const grant = (): void => {
    while (running < capacity && pending.length) {
      const request = pending.shift()!;
      running += 1;
      peak = Math.max(peak, running);
      request.resolve({ id: request.id, waitMs: 0 });
    }
  };
  const coordinator = {
    requestLease: vi.fn(
      async () =>
        new Promise<{ id: string; waitMs: number }>((resolve) => {
          pending.push({ resolve, id: String(++nextLeaseId) });
          grant();
        })
    ),
    releaseLease: vi.fn(() => {
      running -= 1;
      grant();
    }),
  };
  return {
    coordinator,
    peak: () => peak,
    queued: () => pending.length,
    expand: (newCapacity: number) => {
      capacity = newCapacity;
      grant();
    },
  };
};

describe('scene composition workflow',()=>{
 const ids=['tomny:space.saturnv','nasa:3D Models/Mobile Launcher/assembled.glb'];
 const steps:WorkflowToolStep[]=[
  {id:'find',tool:'search_3d_models',input:{queries:['Saturn V','Mobile Launcher (assembled)']}},
  {id:'prepare',tool:'load_3d_model',input:{inspectGeometry:true},dependsOn:['find'],inputFrom:{ids:{stepId:'find',decode:'mcpJson',path:['selectedIds'],valueType:'sceneModelIds'}}}
 ];
 const groups=ids.map(id=>({selection:'exact',selectedId:id,results:[{id,availability:'ready'}]}));
 const run=(payload:unknown,stepsToRun=steps)=>{
  const invoke=vi.fn(async(entry:WorkflowToolStep)=>entry.tool==='search_3d_models'?[{type:'text',text:JSON.stringify(payload)}]:[{type:'text',text:'prepared'}]);
  const admit=vi.fn(async()=>({release:()=>undefined}));
  return {invoke,admit,result:executeToolWorkflow(stepsToRun,{signal:new AbortController().signal,invoke,admit})};
 };
 it('passes verified unique IDs to one batch prepare and admits both tools',async()=>{
  const r=run({groups,selectedIds:ids});
  expect((await r.result).status).toBe('completed');
  expect(r.invoke).toHaveBeenCalledTimes(2);
  expect(r.invoke.mock.calls[1][0].input).toEqual({inspectGeometry:true,ids});
  expect(r.admit).toHaveBeenCalledTimes(2);
 });
 it('stops before prepare when any selection is ambiguous or invalid',async()=>{
  for(const payload of [{groups:[groups[0],{selection:'choose',results:[]}]},{groups,selectedIds:['https://example.com/a.glb']},{groups,selectedIds:[ids[0]]}]){
   const r=run(payload);
   expect((await r.result).steps[1]?.error).toContain('WORKFLOW_SCENE_SELECTION_REQUIRED');
   expect(r.invoke).toHaveBeenCalledTimes(1);
  }
 });
 it('rejects use of the dedicated list binding with an unrelated destination',async()=>{
  const r=run({groups,selectedIds:ids},[steps[0],{...steps[1],tool:'mock_read'}]);
  await expect(r.result).rejects.toThrow('WORKFLOW_SCENE_MODEL_BINDING_INVALID');
  expect(r.invoke).not.toHaveBeenCalled();
 });
});
describe('safe dynamic read fan-out', () => {
  const readAll = (maxItems = 32): WorkflowToolStep[] => [
    { id: 'find', tool: 'tomny_glob', input: { pattern: 'docs/plan/**/*', maxResults: 33 } },
    { id: 'read_all', tool: 'tomny_read', input: { maxBytes: 24000 },
      dependsOn: ['find'], foreach: { stepId: 'find', source: 'files', inputKey: 'filePath', maxItems } },
  ];
  const options = (globText: string, read: (filePath: string) => Promise<unknown> = async (filePath) => [{ type: 'text', text: filePath }]) => {
    const admission = vi.fn(async () => ({ release: vi.fn(), waitMs: 0 }));
    const invoke = vi.fn(async (entry: WorkflowToolStep) => entry.tool === 'tomny_glob'
      ? [{ type: 'text', text: globText }] : read(String(entry.input.filePath)));
    return { admission, invoke, config: { admit: admission, invoke, signal: new AbortController().signal } };
  };
  it('discovers N files then admits, authorizes and reads each one without returning to the model', async () => {
    const o = options('docs/plan/a.md\ndocs/plan/b.md\ndocs/plan/c.md');
    const result = await executeToolWorkflow(readAll(), o.config);
    expect(result.status).toBe('completed');
    expect(o.invoke.mock.calls.map(([step]) => step.tool)).toEqual([
      'tomny_glob', 'tomny_read', 'tomny_read', 'tomny_read',
    ]);
    expect(o.admission).toHaveBeenCalledTimes(4);
    expect(o.admission.mock.calls.slice(1).map(([step]) => step.input.filePath)).toEqual([
      'docs/plan/a.md', 'docs/plan/b.md', 'docs/plan/c.md',
    ]);
    expect(result.steps[1]?.output).toMatchObject({ total: 3, completed: 3, failed: 0 });
    expect((result.steps[1]?.output as { files: Array<{output:unknown}> } | undefined)?.files).toHaveLength(3);
  });
    it('accepts absolute Windows file paths from the IDE glob but still refuses UNC and traversal', async () => {
        const file = String.raw`C:\repo\docs\plan\a.md`;
    const o = options(file);
    const result = await executeToolWorkflow(readAll(), o.config);
    expect(result.status).toBe('completed');
    expect(o.admission.mock.calls[1]?.[0].input.filePath).toBe(file);
        for (const unsafe of [String.raw`\\host\share\a.md`, String.raw`C:\repo\..\secret.md`]) {
      const bad = await executeToolWorkflow(readAll(), options(unsafe).config);
      expect(bad.steps[1]?.error).toContain('WORKFLOW_FANOUT_SOURCE_UNAVAILABLE');
    }
  });
  it('anchors dir-relative glob output to the absolute glob dir for fan-out and singleFile reads', async () => {
    const dir = path.resolve('/repo/docs');
    const reads: string[] = [];
    const run = (globText: string, read: WorkflowToolStep) =>
      executeToolWorkflow(
        [{ id: 'find', tool: 'tomny_glob', input: { dir, pattern: '**/*.md' } }, read],
        {
          signal: new AbortController().signal,
          admit: async () => ({ release: () => undefined }),
          invoke: async (entry) => {
            if (entry.tool === 'tomny_glob') return [{ type: 'text', text: globText }];
            reads.push(String(entry.input.filePath));
            return [{ type: 'text', text: 'ok' }];
          },
        }
      );
    const fanout = await run('a.md\nsub/b.md', {
      id: 'read_all', tool: 'tomny_read', input: {}, dependsOn: ['find'],
      foreach: { stepId: 'find', source: 'files', inputKey: 'filePath' },
    });
    expect(fanout.status).toBe('completed');
    expect(reads.toSorted()).toEqual([path.join(dir, 'a.md'), path.join(dir, 'sub', 'b.md')].toSorted());
    reads.length = 0;
    const single = await run('only.md', {
      id: 'read', tool: 'tomny_read', input: {}, dependsOn: ['find'],
      inputFrom: { filePath: { stepId: 'find', select: 'singleFile' } },
    });
    expect(single.status).toBe('completed');
    expect(reads).toEqual([path.join(dir, 'only.md')]);
  });

  it('explicitly fails instead of silently skipping files beyond the limit', async () => {
    const o = options(Array.from({ length: 33 }, (_, i) => `docs/plan/${i}.md`).join('\n'));
    const result = await executeToolWorkflow(readAll(), o.config);
    expect(result.status).toBe('failed');
    expect(result.steps[1]?.error).toContain('WORKFLOW_FANOUT_LIMIT_EXCEEDED');
    expect(o.invoke).toHaveBeenCalledTimes(1);
  });
  it('refuses unsafe or truncated glob lists and forbids foreach for non-read tools', async () => {
    const o = options('docs/plan/a.md\n../secret.txt');
    const result = await executeToolWorkflow(readAll(), o.config);
    expect(result.steps[1]?.error).toContain('WORKFLOW_FANOUT_SOURCE_UNAVAILABLE');
    expect(o.invoke).toHaveBeenCalledTimes(1);
    await expect(executeToolWorkflow([
      readAll()[0]!,
      { ...readAll()[1]!, tool: 'tomny_command' },
    ], o.config)).rejects.toThrow('WORKFLOW_FANOUT_INVALID');
  });
  it('surfaces per-file denial or partial/truncated output instead of success', async () => {
    const o = options('docs/plan/a.md\ndocs/plan/b.md', async (filePath) => {
      if (filePath.endsWith('b.md')) throw new Error('WORKFLOW_CHILD_PERMISSION_DENIED');
      return [{ type: 'text', text: 'ok ...[truncated]' }];
    });
    const result = await executeToolWorkflow(readAll(), o.config);
    expect(result.status).toBe('failed');
    expect(result.steps[1]?.error).toBe('WORKFLOW_FANOUT_INCOMPLETE');
    expect(result.steps[1]?.output).toMatchObject({
      total: 2, completed: 0, failed: 2,
      files: [{ status: 'truncated' }, { status: 'failed', error: 'WORKFLOW_CHILD_PERMISSION_DENIED' }],
    });
  });
});

describe('tool workflow DAG under ResourceCoordinator admission', () => {
  it('runs A and B together, then C after both; sends one collected result', async () => {
    const started: string[] = [];
    const completed: string[] = [];
    const waits: Array<() => void> = [];
    const admission = gate(3);
    const run = executeToolWorkflow(
      [
        step('A'),
        step('B'),
        step('C', ['A', 'B'], {
          when: [
            { stepId: 'A', status: 'succeeded', path: ['ready'], equals: true },
            { stepId: 'B', status: 'succeeded', path: ['ready'], equals: true },
          ],
        }),
      ],
      {
        admit: createWorkflowCoordinatorAdmission(
          admission.coordinator,
          () => ({ kind: 'semanticIndex', costMB: 24 }),
          {
            processKind: 'main',
            serviceId: 'workflow-test',
          }
        ),
        signal: new AbortController().signal,
        invoke: async ({ id }) => {
          started.push(id);
          if (id !== 'C') await new Promise<void>((resolve) => waits.push(resolve));
          completed.push(id);
          return { ready: true, id };
        },
      }
    );
    await vi.waitFor(() => expect(started).toEqual(['A', 'B']));
    expect(started).not.toContain('C');
    waits.splice(0).forEach((resolve) => resolve());
    const result = await run;
    expect(started).toEqual(['A', 'B', 'C']);
    expect(result.status).toBe('completed');
    expect(result.steps.map((entry) => entry.status)).toEqual(['succeeded', 'succeeded', 'succeeded']);
    expect(completed).toContain('C');
    expect(admission.peak()).toBe(2);
  });

  it('schedules many ready steps, but only machine-admitted jobs actually start', async () => {
    const admission = gate(2);
    let active = 0;
    let peak = 0;
    const result = await executeToolWorkflow(
      Array.from({ length: 18 }, (_, index) => step(`T${index}`)),
      {
        admit: createWorkflowCoordinatorAdmission(
          admission.coordinator,
          () => ({ kind: 'semanticIndex', costMB: 32 }),
          {
            processKind: 'main',
            serviceId: 'workflow-test',
          }
        ),
        signal: new AbortController().signal,
        invoke: async () => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise<void>((resolve) => setTimeout(resolve, 1));
          active -= 1;
          return 'ok';
        },
      }
    );
    expect(result.status).toBe('completed');
    expect(result.steps).toHaveLength(18);
    expect(peak).toBe(2);
    expect(admission.peak()).toBe(2);
    expect(admission.coordinator.releaseLease).toHaveBeenCalledTimes(18);
  });

  it('adapts to more capacity while requests are queued without changing the DAG', async () => {
    const admission = gate(1);
    const started: string[] = [];
    const releases: Array<() => void> = [];
    const run = executeToolWorkflow(
      Array.from({ length: 6 }, (_, i) => step(`N${i}`)),
      {
        admit: createWorkflowCoordinatorAdmission(admission.coordinator, () => ({ kind: 'semanticIndex', costMB: 8 }), {
          processKind: 'main',
          serviceId: 'workflow-test',
        }),
        signal: new AbortController().signal,
        invoke: async ({ id }) => {
          started.push(id);
          await new Promise<void>((resolve) => releases.push(resolve));
          return id;
        },
      }
    );
    await vi.waitFor(() => expect(admission.queued()).toBe(5));
    await vi.waitFor(() => expect(started).toHaveLength(1));
    admission.expand(4);
    await vi.waitFor(() => expect(started).toHaveLength(4));
    releases.splice(0).forEach((release) => release());
    await vi.waitFor(() => expect(started).toHaveLength(6));
    releases.splice(0).forEach((release) => release());
    const result = await run;
    expect(result.status).toBe('completed');
    expect(admission.peak()).toBe(4);
  });

  it('runs error recovery when B fails and skips the success-only C', async () => {
    const admission = gate(3);
    const executed: string[] = [];
    const result = await executeToolWorkflow(
      [
        step('A'),
        step('B'),
        step('C', ['A', 'B']),
        step('Recover', ['A', 'B'], { when: [{ stepId: 'B', status: 'failed' }] }),
      ],
      {
        admit: createWorkflowCoordinatorAdmission(
          admission.coordinator,
          () => ({ kind: 'semanticIndex', costMB: 12 }),
          {
            processKind: 'main',
            serviceId: 'workflow-test',
          }
        ),
        signal: new AbortController().signal,
        invoke: async ({ id }) => {
          executed.push(id);
          if (id === 'B') throw new Error('B failed');
          return id;
        },
      }
    );
    expect(result.status).toBe('failed');
    expect(executed).toEqual(['A', 'B', 'Recover']);
    expect(result.steps.map((entry) => entry.status)).toEqual(['succeeded', 'failed', 'skipped', 'succeeded']);
  });

  it('does not wait for unrelated slow branches before starting a dependent step', async () => {
    const admission = gate(3);
    let releaseSlow!: () => void;
    const started: string[] = [];
    const run = executeToolWorkflow([step('A'), step('SlowB'), step('C', ['A'])], {
      admit: createWorkflowCoordinatorAdmission(admission.coordinator, () => ({ kind: 'semanticIndex', costMB: 12 }), {
        processKind: 'main',
        serviceId: 'workflow-test',
      }),
      signal: new AbortController().signal,
      invoke: async ({ id }) => {
        started.push(id);
        if (id === 'SlowB')
          await new Promise<void>((resolve) => {
            releaseSlow = resolve;
          });
        return id;
      },
    });
    await vi.waitFor(() => expect(started).toContain('C'));
    expect(started).toContain('SlowB');
    releaseSlow();
    expect((await run).status).toBe('completed');
  });

  it('honors a real ResourceCoordinator machine budget and queues tool leases', async () => {
    const coordinator = createResourceCoordinator({
      autoStartBalanceLoop: false,
      probe: async () => ({ totalMemMB: 16_384, cpuCores: 8, hasDiscreteGPU: false, freeDiskMB: 10_000 }),
      store: {
        dir: 'memory',
        fs: {
          readFile: async () => {
            throw new Error('ENOENT');
          },
          writeFile: async () => undefined,
          rename: async () => undefined,
          mkdir: async () => undefined,
        },
      },
    });
    try {
      await coordinator.init();
      const budget = coordinator.getState().budget;
      coordinator.setBudget({ maxConcurrent: { ...budget.maxConcurrent, semanticIndex: 2 } });
      let active = 0;
      let peak = 0;
      const result = await executeToolWorkflow(
        Array.from({ length: 12 }, (_, i) => step(`T${i}`)),
        {
          admit: createWorkflowCoordinatorAdmission(coordinator, () => ({ kind: 'semanticIndex', costMB: 32 }), {
            processKind: 'main',
            serviceId: 'workflow-real-coordinator',
          }),
          signal: new AbortController().signal,
          invoke: async () => {
            active += 1;
            peak = Math.max(active, peak);
            await new Promise<void>((resolve) => setTimeout(resolve, 2));
            active -= 1;
            return 'ok';
          },
        }
      );
      expect(result.status).toBe('completed');
      expect(result.steps).toHaveLength(12);
      expect(peak).toBe(2);
      expect(coordinator.getState().active).toHaveLength(0);
      expect(coordinator.getState().queued).toHaveLength(0);
    } finally {
      await coordinator.dispose();
    }
  });

  it('passes only a bounded scalar from the prerequisite MCP content to a later tool', async () => {
    const inputs: Record<string, unknown>[] = [];
    const result = await executeToolWorkflow(
      [
        step('A'),
        step('C', ['A'], {
          inputFrom: { query: { stepId: 'A', path: ['0', 'text'] } },
          when: [{ stepId: 'A', status: 'succeeded', path: ['0', 'text'], equals: 'file-result' }],
        }),
      ],
      {
        admit: async () => ({ release: () => undefined }),
        signal: new AbortController().signal,
        invoke: async (current) => {
          if (current.id === 'A') return [{ type: 'text', text: 'file-result' }];
          inputs.push({ ...current.input });
          return 'done';
        },
      }
    );
    expect(result.status).toBe('completed');
    expect(inputs).toEqual([{ filePath: 'C', query: 'file-result' }]);
  });

    it('explains why an inputFrom singleFile binding is invalid instead of a bare error code', async () => {
    await expect(executeToolWorkflow([
      { id: 'find', tool: 'tomny_glob', input: { pattern: '*.ts' } },
      { id: 'read', tool: 'tomny_read', input: {}, dependsOn: ['find'],
        inputFrom: { filePath: { stepId: 'find', select: 'singleFile', path: ['text'] } } },
    ], { signal: new AbortController().signal, admit: async () => ({ release: () => undefined }),
      invoke: async () => [] })).rejects.toThrow('must specify EITHER select=singleFile OR path');
    await expect(executeToolWorkflow([
      { id: 'find', tool: 'tomny_glob', input: { pattern: '*.ts' } },
      { id: 'read', tool: 'tomny_read', input: {}, dependsOn: ['find'],
        inputFrom: { filePath: { stepId: 'find', select: 'singleFile', decode: 'mcpText' } } },
    ], { signal: new AbortController().signal, admit: async () => ({ release: () => undefined }),
      invoke: async () => [] })).rejects.toThrow('cannot be combined with decode');
  });

  it('explains the actual match count when singleFile receives nine files', async () => {
    const result = await executeToolWorkflow([
      { id: 'find', tool: 'tomny_glob', input: { pattern: '*.ts' } },
      { id: 'read', tool: 'tomny_read', input: {}, dependsOn: ['find'],
        inputFrom: { filePath: { stepId: 'find', select: 'singleFile' } } },
    ], { signal: new AbortController().signal, admit: async () => ({ release: () => undefined }),
      invoke: async (step) => {
        if (step.tool !== 'tomny_glob') throw new Error('Unexpected read');
        return [{ type: 'text', text: Array.from({ length: 9 }, (_, i) => `src/file${i}.ts`).join('\n') }];
      } });
    expect(result.steps[1]?.status).toBe('failed');
    expect(result.steps[1]?.error).toContain('received 9');
    expect(result.steps[1]?.error).toContain('foreach');
  });

  it('reads automatically only when tomny_glob returns one verified path', async () => {
    const calls: string[] = [];
    const result = await executeToolWorkflow(
      [
        { id: 'find', tool: 'tomny_glob', input: { pattern: 'target-*.txt' } },
        {
          id: 'read',
          tool: 'tomny_read',
          input: {},
          dependsOn: ['find'],
          when: [{ stepId: 'find', status: 'succeeded', fileCount: 1 }],
          inputFrom: { filePath: { stepId: 'find', select: 'singleFile' } },
        },
      ],
      {
        admit: async () => ({ release: () => undefined }),
        signal: new AbortController().signal,
        invoke: async (current) => {
          calls.push(current.tool);
          if (current.tool === 'tomny_glob') return [{ type: 'text', text: 'src/target-file.txt' }];
          expect(current.input).toEqual({ filePath: 'src/target-file.txt' });
          return [{ type: 'text', text: 'The file content' }];
        },
      }
    );
    expect(calls).toEqual(['tomny_glob', 'tomny_read']);
    expect(result.status).toBe('completed');
    expect(result.steps[0]?.fileMatchCount).toBe(1);
    expect(JSON.stringify(result)).toContain('The file content');
  });

  it.each([
    { text: 'No files match the pattern.', count: 0 },
    { text: ['src/a.txt', 'src/b.txt'].join(String.fromCharCode(10)), count: 2 },
  ])('skips read for $count matching files while returning the glob result', async ({ text: globText, count }) => {
    const invoke = vi.fn(async (current: WorkflowToolStep) => {
      if (current.tool !== 'tomny_glob') throw new Error('Read should not run');
      return [{ type: 'text', text: globText }];
    });
    const result = await executeToolWorkflow(
      [
        { id: 'find', tool: 'tomny_glob', input: { pattern: '*.txt' } },
        {
          id: 'read',
          tool: 'tomny_read',
          input: {},
          dependsOn: ['find'],
          when: [{ stepId: 'find', fileCount: 1 }],
          inputFrom: { filePath: { stepId: 'find', select: 'singleFile' } },
        },
      ],
      { admit: async () => ({ release: () => undefined }), signal: new AbortController().signal, invoke }
    );
    expect(result.status).toBe('completed');
    expect(result.steps[0]?.fileMatchCount).toBe(count);
    expect(result.steps[1]?.status).toBe('skipped');
    expect(result.steps[0]?.output).toEqual([{ type: 'text', text: globText }]);
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('does not promote truncated, ambiguous or non-glob outputs to a Read input', async () => {
    await Promise.all(
      (
        [
          ['tomny_glob', [{ type: 'text', text: ['src/a.txt', '...[truncated]'].join(String.fromCharCode(10)) }]],
          ['tomny_glob', [{ type: 'text', text: '../escape.txt' }]],
          ['tomny_glob', [{ type: 'text', text: ['src/a.txt', 'src/a.txt'].join(String.fromCharCode(10)) }]],
          ['tomny_search', [{ type: 'text', text: 'src/a.txt' }]],
        ] as const
      ).map(async ([tool, output]) => {
        const invoke = vi.fn(async () => output);
        const result = await executeToolWorkflow(
          [
            { id: 'find', tool, input: { pattern: '*.txt' } },
            {
              id: 'read',
              tool: 'tomny_read',
              input: {},
              dependsOn: ['find'],
              when: [{ stepId: 'find', fileCount: 1 }],
              inputFrom: { filePath: { stepId: 'find', select: 'singleFile' } },
            },
          ],
          { admit: async () => ({ release: () => undefined }), signal: new AbortController().signal, invoke }
        );
        expect(result.steps[0]?.fileMatchCount).toBeUndefined();
        expect(result.steps[1]?.status).toBe('skipped');
        expect(invoke).toHaveBeenCalledOnce();
      })
    );
  });

  it('rejects cycles and unknown or unsafe conditional dependencies before calling tools', async () => {
    const admission = gate(2);
    const invoke = vi.fn(async () => 'should not execute');
    const options = {
      admit: createWorkflowCoordinatorAdmission(admission.coordinator, () => ({ kind: 'semanticIndex', costMB: 12 }), {
        processKind: 'main' as const,
        serviceId: 'workflow-test',
      }),
      signal: new AbortController().signal,
      invoke,
    };
    await expect(executeToolWorkflow([step('A', ['B']), step('B', ['A'])], options)).rejects.toThrow('WORKFLOW_CYCLE');
    await expect(executeToolWorkflow([step('A', ['Missing'])], options)).rejects.toThrow(
      'WORKFLOW_DEPENDENCY_NOT_FOUND'
    );
    await expect(
      executeToolWorkflow([step('A'), step('B', [], { when: [{ stepId: 'A', status: 'succeeded' }] })], options)
    ).rejects.toThrow('WORKFLOW_CONDITION_NOT_DEPENDENCY');
    await expect(
      executeToolWorkflow(
        [step('A'), step('B', [], { inputFrom: { query: { stepId: 'A', path: ['text'] } } })],
        options
      )
    ).rejects.toThrow('WORKFLOW_BINDING_INVALID');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('cancels queued work, never invokes it, and releases admitted leases', async () => {
    const controller = new AbortController();
    let releaseFirst!: () => void;
    let running = false;
    const invoke = vi.fn(async () => {
      running = true;
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      return 'ok';
    });
    let granted = 0;
    let released = 0;
    const pending: Array<(error: Error) => void> = [];
    const admission = createWorkflowCoordinatorAdmission(
      {
        requestLease: async (_request, options) => {
          if (granted++ === 0) return { id: 'lease-1', kind: 'semanticIndex', grantedAt: 0, estCostMB: 8 };
          return new Promise((_, reject) => {
            const abort = () => reject(new Error('CANCELLED'));
            pending.push(abort);
            options?.signal?.addEventListener('abort', abort, { once: true });
          });
        },
        releaseLease: () => {
          released += 1;
        },
      },
      () => ({ kind: 'semanticIndex', costMB: 8 }),
      { processKind: 'main', serviceId: 'workflow-test' }
    );
    const run = executeToolWorkflow([step('A'), step('B'), step('C')], {
      admit: admission,
      signal: controller.signal,
      invoke,
    });
    await vi.waitFor(() => expect(running).toBe(true));
    controller.abort();
    expect(pending).toHaveLength(2);
    releaseFirst();
    const result = await run;
    expect(result.status).toBe('cancelled');
    expect(result.steps.map((entry) => entry.status)).toEqual(['succeeded', 'cancelled', 'cancelled']);
    expect(released).toBe(1);
    expect(invoke).toHaveBeenCalledOnce();
  });
});
