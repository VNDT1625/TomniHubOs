import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Input, Message, Modal, Select, Spin, Tabs, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { StoreControls } from '@/renderer/pages/integrations/store/StoreControls';
import { mutate } from 'swr';
import { ipcBridge } from '@/common';
import type { ChatPipelineDefinition } from '@/common/types/pipeline';
import { HARNESS_NATIVE_MECHANISM_SLOTS, type HarnessPackageCatalog } from '@/common/types/harnessPackage';
import {
  DEFAULT_HARNESS_TOOLSET,
  DEFAULT_HARNESS_EXECUTION,
  isRunnableHarness,
  materializeHarnessPipeline,
  type HarnessProfile,
  type HarnessDraft,
} from '@/common/types/harness';
import { HARNESS_PROFILES_SWR_KEY } from '@/renderer/utils/model/agentTypes';
import { PipelineStageList } from '@/renderer/pages/conversation/components/pipeline/PipelineStageList';
import { PipelineStageInspector } from '@/renderer/pages/conversation/components/pipeline/PipelineStageInspector';
import { usePipelineEditor } from '@/renderer/pages/conversation/components/pipeline/usePipelineEditor';

const draftOf = ({
  name,
  description,
  pipeline,
  toolsetId,
  executionId,
  mechanismOverrides,
}: HarnessProfile): HarnessDraft =>
  structuredClone({
    name,
    description: description ?? '',
    pipeline,
    toolsetId,
    executionId,
    ...(mechanismOverrides ? { mechanismOverrides } : {}),
  });

const HarnessPipeline: React.FC<{
  definition: ChatPipelineDefinition;
  overrides: HarnessDraft['mechanismOverrides'];
  catalog: HarnessPackageCatalog;
  onChange: (definition: ChatPipelineDefinition) => void;
}> = ({ definition, overrides, catalog, onChange }) => {
  const { t } = useTranslation();
  const simulationDefinition = useMemo(() => {
    try {
      return materializeHarnessPipeline({ pipeline: definition, mechanismOverrides: overrides }, catalog);
    } catch {
      return null;
    }
  }, [definition, overrides, catalog]);
  const editor = usePipelineEditor({
    visible: true,
    draftDefinition: definition,
    simulationDefinition,
    onDraftChange: onChange,
  });
  return (
    <div data-testid='harness-pipeline-editor' className='tomny-harness-pipeline'>
      <div className='tomny-harness-pipeline-toolbar'>
        <span>
          {t('settings.harnessCenter.activeStages', {
            count: definition.stages.filter((stage) => stage.enabled).length,
          })}
        </span>
        {editor.simulating ? (
          <Spin size={14} />
        ) : editor.simulation ? (
          <Tag color={editor.simulation.success ? 'green' : 'red'}>
            {t(editor.simulation.success ? 'conversation.pipeline.health.ok' : 'conversation.pipeline.health.failed')} ·{' '}
            {Math.round(editor.simulation.totalDurationMs)} ms
          </Tag>
        ) : null}
        <Button size='small' onClick={editor.reset} disabled={editor.loading}>
          {t('conversation.pipeline.actions.reset')}
        </Button>
      </div>
      <Spin loading={editor.loading} className='tomny-harness-pipeline-body'>
        <div className='tomny-harness-flow'>
          <PipelineStageList editor={editor} visual />
        </div>
        <div className='tomny-harness-inspector'>
          <PipelineStageInspector editor={editor} />
        </div>
      </Spin>
    </div>
  );
};

const HarnessCenter: React.FC<{ defaultPipeline: ChatPipelineDefinition | null }> = ({ defaultPipeline }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const h = (key: string, options?: Record<string, unknown>) => t(`settings.harnessCenter.${key}`, options);
  const [profiles, setProfiles] = useState<HarnessProfile[]>([]);
  const [catalog, setCatalog] = useState<HarnessPackageCatalog>({ toolsets: [], executions: [] });
  const [selected, setSelected] = useState<HarnessProfile>();
  const [draft, setDraft] = useState<HarnessDraft>();
  const [tab, setTab] = useState('pipeline');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [archive, setArchive] = useState<HarnessProfile>();
  const [loading, setLoading] = useState(true);
  const [importModule, setImportModule] = useState<'toolset' | 'execution'>();
  const [paletteRevision, setPaletteRevision] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const dirty = !!draft && (!selected || JSON.stringify(draft) !== JSON.stringify(draftOf(selected)));
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const busyRef = useRef(false);
      const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await ipcBridge.conversation.listHarnessProfiles.invoke();
      setProfiles(next);
      setFailed(false);
      try {
        setCatalog((await ipcBridge.conversation.listHarnessCatalog?.invoke()) ?? { toolsets: [], executions: [] });
        setCatalogFailed(false);
      } catch {
        setCatalogFailed(true);
      }
      return next;
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const refresh = () => {
      void load().then(() => mutate(HARNESS_PROFILES_SWR_KEY));
    };
    window.addEventListener('tomni-packages-changed', refresh);
    return () => window.removeEventListener('tomni-packages-changed', refresh);
  }, [load]);
  const open = (profile?: HarnessProfile) => {
    if (dirtyRef.current || busyRef.current) return;
    setSelected(profile);
    setDraft(profile ? draftOf(profile) : undefined);
    setTab('pipeline');
  };
  const patch = (change: Partial<HarnessDraft>) => {
    if (!busyRef.current) setDraft((current) => (current ? { ...current, ...change } : current));
  };
  const create = () => {
    if (!defaultPipeline || busyRef.current || dirtyRef.current) return;
    setSelected(undefined);
    setDraft({
      name: h('newName'),
      description: '',
      pipeline: structuredClone(defaultPipeline),
      toolsetId: DEFAULT_HARNESS_TOOLSET,
      executionId: DEFAULT_HARNESS_EXECUTION,
    });
    setTab('pipeline');
  };
  const change = async (work: () => Promise<HarnessProfile | void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
            try {
      const next = await work();
      const persisted = await load();
      if (!persisted) throw new Error('HARNESS_READBACK_FAILED');
      if (next) {
        const actual = persisted.find((profile) => profile.id === next.id);
        if (!actual || actual.revision !== next.revision || JSON.stringify(draftOf(actual)) !== JSON.stringify(draftOf(next))) {
          throw new Error('HARNESS_READBACK_MISMATCH');
        }
        setSelected(actual);
        setDraft(draftOf(actual));
      }
      await mutate(HARNESS_PROFILES_SWR_KEY);
      Message.success(h('saved'));
    } catch (error) {
      Message.error(h('failed', { code: error instanceof Error ? error.message : 'HARNESS_OPERATION_FAILED' }));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const save = () => {
    if (!draft || !draft.name.trim() || catalogFailed || !isRunnableHarness(draft, catalog)) return;
    const next = structuredClone(draft);
    void change(() =>
      selected
        ? ipcBridge.conversation.updateHarnessProfile.invoke({
            id: selected.id,
            revision: selected.revision,
            draft: next,
          })
        : ipcBridge.conversation.createHarnessProfile.invoke(next)
    );
  };
  const exportProfile = (profile: HarnessDraft) => {
    const blob = new Blob([JSON.stringify({ schemaVersion: 1, ...profile }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = (profile.name.replace(/[^a-zA-Z0-9._-]/g, '_') || 'harness') + '.harness.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <Card
      bordered
      className='tomny-harness-center rd-12px'
      title={h('title')}
      extra={
        <div className='flex gap-8px flex-wrap'>
          <Button size='small' disabled={busy || dirty} onClick={() => fileInput.current?.click()}>
            {h('import')}
          </Button>
          <Button size='small' type='primary' disabled={busy || dirty || !defaultPipeline} onClick={create}>
            {h('create')}
          </Button>
        </div>
      }
    >
      <input
        ref={fileInput}
        type='file'
        accept='.json,application/json'
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file || busyRef.current || dirtyRef.current) return;
          void (async () => {
            try {
              if (file.size > 1024 * 1024) throw new Error(h('importTooLarge'));
              const raw: unknown = JSON.parse(await file.text());
              if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(h('schemaUnsupported'));
              const value = raw as Partial<HarnessDraft> & { schemaVersion?: number };
              if (
                value.schemaVersion !== 1 ||
                typeof value.name !== 'string' ||
                !value.name.trim() ||
                value.name.length > 120 ||
                !value.pipeline ||
                !Array.isArray(value.pipeline.stages) ||
                value.pipeline.stages.length > 32 ||
                value.pipeline.schemaVersion !== 1 ||
                typeof value.pipeline.id !== 'string' ||
                typeof value.pipeline.name !== 'string' ||
                typeof value.pipeline.enabled !== 'boolean' ||
                value.pipeline.stages.some(
                  (stage) =>
                    !stage ||
                    typeof stage.id !== 'string' ||
                    typeof stage.stageRegistryId !== 'string' ||
                    typeof stage.enabled !== 'boolean' ||
                    !['pre_query', 'retrieve', 'pre_model', 'post_model'].includes(stage.phase)
                ) ||
                typeof value.toolsetId !== 'string' ||
                typeof value.executionId !== 'string'
              )
                throw new Error(h('schemaUnsupported'));
              if (dirtyRef.current || busyRef.current) return;
              setSelected(undefined);
              setDraft({
                name: value.name,
                description: typeof value.description === 'string' ? value.description : '',
                pipeline: value.pipeline,
                toolsetId: value.toolsetId,
                executionId: value.executionId,
                ...(value.mechanismOverrides ? { mechanismOverrides: value.mechanismOverrides } : {}),
              });
              setTab('pipeline');
            } catch (error) {
              Message.error(h('failed', { code: error instanceof Error ? error.message : 'HARNESS_INVALID' }));
            }
          })();
        }}
      />
      <p className='settings-harness-description text-12px text-t-secondary mt-0'>{h('descriptionV2')}</p>
      {(failed || catalogFailed) && (
        <div role='alert' className='flex items-center gap-8px'>
          <span>{h('loadFailed')}</span>
                              <Button size='mini' loading={loading} disabled={loading} onClick={() => void load()}>
            {h('retry')}
          </Button>
        </div>
      )}
      <Spin loading={loading}>
        <div className='tomny-harness-profiles'>
          <Button size='small' disabled={busy || dirty} type={!draft ? 'primary' : 'secondary'} onClick={() => open()}>
            {h('defaultProfile')}
          </Button>
          {profiles.map((profile) => (
            <Button
              key={profile.id}
              size='small'
              disabled={busy || dirty}
              type={profile.id === selected?.id ? 'primary' : 'secondary'}
              onClick={() => open(profile)}
            >
              {h('version', { name: profile.name, revision: profile.revision })}
            </Button>
          ))}
        </div>
      </Spin>
                  {!draft && !loading && !failed && <p className='text-12px text-t-tertiary'>{h('empty')}</p>}
      {draft && (
        <div className='tomny-harness-workspace'>
          <div className='tomny-harness-metadata settings-inset-panel'>
            <label>
              {h('name')}
              <Input
                value={draft.name}
                maxLength={120}
                disabled={busy}
                onChange={(name) => patch({ name })}
                aria-label={h('name')}
              />
            </label>
            <label>
              {h('purpose')}
              <Input.TextArea
                value={draft.description ?? ''}
                maxLength={1000}
                disabled={busy}
                onChange={(description) => patch({ description })}
                aria-label={h('purpose')}
                autoSize={{ minRows: 2, maxRows: 4 }}
              />
            </label>
          </div>
          <Tabs className='settings-harness-tabs' activeTab={tab} onChange={setTab} destroyOnHide={false}>
            <Tabs.TabPane key='pipeline' title={h('pipeline')}>
              <HarnessPipeline
                key={paletteRevision}
                definition={draft.pipeline}
                overrides={draft.mechanismOverrides}
                catalog={catalog}
                onChange={(pipeline) => patch({ pipeline })}
              />
            </Tabs.TabPane>
            <Tabs.TabPane key='toolset' title={h('toolset')}>
              <div className='tomny-harness-module'>
                <label>{h('toolset')}</label>
                <Select
                  value={draft.toolsetId}
                  disabled={busy || catalogFailed}
                  onChange={(toolsetId) => patch({ toolsetId })}
                  options={[
                    { label: h('defaultTools'), value: DEFAULT_HARNESS_TOOLSET },
                    ...catalog.toolsets.map((item) => ({ label: item.title, value: item.id })),
                    ...(!catalog.toolsets.some((item) => item.id === draft.toolsetId) &&
                    draft.toolsetId !== DEFAULT_HARNESS_TOOLSET
                      ? [{ label: draft.toolsetId + ' (' + h('unavailable') + ')', value: draft.toolsetId }]
                      : []),
                  ]}
                />
                <p className='text-12px text-t-secondary'>{h('toolsetHint')}</p>
                <Button size='small' disabled={busy} onClick={() => setImportModule('toolset')}>
                  {h('importToolset')}
                </Button>
                <Button size='small' disabled={dirty || busy} onClick={() => navigate('/store')}>
                  {h('browsePackages')}
                </Button>
              </div>
            </Tabs.TabPane>
            <Tabs.TabPane key='execution' title={h('execution')}>
              <div className='tomny-harness-module'>
                <label>{h('execution')}</label>
                                <Select
                  aria-label={h('execution')}
                  value={draft.executionId}
                  disabled={busy || catalogFailed}
                  onChange={(executionId) => patch({ executionId })}
                  options={[
                    { label: h('defaultExecution'), value: DEFAULT_HARNESS_EXECUTION },
                    ...catalog.executions.map((item) => ({ label: item.title, value: item.id })),
                    ...(!catalog.executions.some((item) => item.id === draft.executionId) &&
                    draft.executionId !== DEFAULT_HARNESS_EXECUTION
                      ? [{ label: draft.executionId + ' (' + h('unavailable') + ')', value: draft.executionId }]
                      : []),
                  ]}
                />
                <p className='text-12px text-t-secondary'>{h('executionHint')}</p>
                <label>{h('knowledgeMechanism')}</label>
                <Select
                  aria-label={h('knowledgeMechanism')}
                  disabled={busy || catalogFailed}
                  value={draft.mechanismOverrides?.['builtin:rtk-knowledge'] ?? 'builtin:rtk-knowledge'}
                  options={[
                    { label: h('defaultKnowledgeMechanism'), value: 'builtin:rtk-knowledge' },
                    ...(catalog.stages ?? [])
                      .filter((stage) => stage.replaces === 'builtin:rtk-knowledge')
                      .map((stage) => ({ label: stage.title, value: stage.id })),
                    ...(draft.mechanismOverrides?.['builtin:rtk-knowledge'] &&
                    !(catalog.stages ?? []).some(
                      (stage) => stage.id === draft.mechanismOverrides?.['builtin:rtk-knowledge']
                    )
                      ? [{ label: h('unavailable'), value: draft.mechanismOverrides['builtin:rtk-knowledge'] }]
                      : []),
                  ]}
                  onChange={(value) => {
                    const next = { ...draft.mechanismOverrides };
                    if (value === 'builtin:rtk-knowledge') delete next['builtin:rtk-knowledge'];
                    else next['builtin:rtk-knowledge'] = value;
                    patch({ mechanismOverrides: Object.keys(next).length ? next : undefined });
                  }}
                />
                <p className='text-12px text-t-secondary'>{h('knowledgeMechanismHint')}</p>
                {HARNESS_NATIVE_MECHANISM_SLOTS.map((slot) => {
                  const options = (catalog.mechanisms ?? []).filter((item) => item.slot === slot);
                  const value = draft.mechanismOverrides?.[slot] ?? 'default';
                  const key = (
                    {
                      'builtin:capability-rank': 'capabilityRank',
                      'builtin:context-builder': 'contextBuilder',
                      'builtin:model-response': 'modelResponse',
                      'builtin:tool-policy': 'toolPolicy',
                      'builtin:session-context': 'sessionContext',
                    } as const
                  )[slot];
                  const label = h(key + 'Mechanism');
                  return (
                    <React.Fragment key={slot}>
                      <label>{label}</label>
                      <Select
                        aria-label={label}
                        value={value}
                        disabled={busy || catalogFailed}
                        options={[
                          { label: h('defaultExecution'), value: 'default' },
                          ...options.map((item) => ({
                            label: item.title,
                            value: item.id,
                            disabled:
                              slot === 'builtin:model-response' && draft.executionId === DEFAULT_HARNESS_EXECUTION,
                          })),
                          ...(value !== 'default' && !options.some((item) => item.id === value)
                            ? [{ label: h('unavailable'), value }]
                            : []),
                        ]}
                        onChange={(nextId) => {
                          const next = { ...draft.mechanismOverrides };
                          if (nextId === 'default') delete next[slot];
                          else next[slot] = nextId;
                          patch({ mechanismOverrides: Object.keys(next).length ? next : undefined });
                        }}
                      />
                      <p className='text-12px text-t-secondary'>{h(key + 'Hint')}</p>
                    </React.Fragment>
                  );
                })}
                <Button size='small' disabled={busy} onClick={() => setImportModule('execution')}>
                  {h('importLogic')}
                </Button>
                <Button size='small' disabled={dirty || busy} onClick={() => navigate('/store')}>
                  {h('browsePackages')}
                </Button>
                {(catalog.stages ?? []).map((stage) => (
                  <Card key={stage.id} size='small' bordered>
                    <div className='flex items-center justify-between gap-8px'>
                      <strong>{stage.title}</strong>
                      <Tag>{t('conversation.pipeline.phase.' + stage.phase)}</Tag>
                    </div>
                    <p className='text-12px text-t-secondary'>{stage.description}</p>
                    <span className='text-12px text-t-tertiary'>{stage.packageId}</span>
                  </Card>
                ))}
              </div>
            </Tabs.TabPane>
          </Tabs>
          <div className='tomny-harness-footer'>
            <p role='status' className='text-12px text-t-secondary m-0'>
              {catalogFailed || !isRunnableHarness(draft, catalog) ? h('draft') : h('compatible')}
            </p>
            <div className='tomny-harness-footer-actions'>
              {selected && (
                <Button
                  size='small'
                  disabled={busy || dirty}
                  onClick={() => {
                    setSelected(undefined);
                    setDraft({ ...draftOf(selected), name: (selected.name + ' ' + h('copySuffix')).slice(0, 120) });
                  }}
                >
                  {h('duplicate')}
                </Button>
              )}
              <Button size='small' disabled={busy || dirty} onClick={() => exportProfile(draft)}>
                {h('export')}
              </Button>
              {selected && (
                <Button size='small' status='danger' disabled={busy || dirty} onClick={() => setArchive(selected)}>
                  {h('archive')}
                </Button>
              )}
              <div className='flex-1' />
              <Button
                size='small'
                disabled={busy || !dirty}
                onClick={() => setDraft(selected ? draftOf(selected) : undefined)}
              >
                {h('discard')}
              </Button>
                                                        <Button
                data-tomny-guide='settings.pipeline.saveHarness'
                type='primary'
                loading={busy}
                disabled={!dirty || !draft.name.trim() || catalogFailed || !isRunnableHarness(draft, catalog)}
                onClick={save}
              >
                {h('saveHarness')}
              </Button>
            </div>
          </div>
        </div>
      )}
      {importModule && (
        <Modal
          visible
          title={h(importModule === 'toolset' ? 'importToolset' : 'importLogic')}
          footer={null}
          onCancel={() => setImportModule(undefined)}
        >
          <p>{h('moduleImportHint')}</p>
          <StoreControls
            sourceOnly
            filter='all'
            onFilter={() => {}}
            onImported={async () => {
              await load();
              setPaletteRevision((v) => v + 1);
              await mutate(HARNESS_PROFILES_SWR_KEY);
            }}
            onKeyRevoked={async () => {
              await load();
              setPaletteRevision((v) => v + 1);
            }}
            onOpenDetails={() => setImportModule(undefined)}
          />
        </Modal>
      )}
      <Modal
        visible={!!archive}
        title={h('archiveTitle')}
        onCancel={() => setArchive(undefined)}
        onOk={() => {
          if (!archive) return;
          const id = archive.id;
          setArchive(undefined);
          void change(async () => {
            await ipcBridge.conversation.archiveHarnessProfile.invoke({ id });
            setSelected(undefined);
            setDraft(undefined);
          });
        }}
      >
        <p>{h('archiveHint')}</p>
      </Modal>
    </Card>
  );
};

export default HarnessCenter;
