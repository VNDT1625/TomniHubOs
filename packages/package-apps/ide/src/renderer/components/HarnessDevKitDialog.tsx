import React, { useState } from 'react';
import { Button, Input, Modal, Select } from '@arco-design/web-react';
import { ipcBridge } from '@/common';
import type { HarnessDevTestResult } from '@/common/types/harnessPackage';

export default function HarnessDevKitDialog({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [manifest, setManifest] = useState('');
  const [executionId, setExecutionId] = useState('');
  const [toolsetId, setToolsetId] = useState('');
  const [toolId, setToolId] = useState('');
  const [toolInput, setToolInput] = useState('"test"');
  const [prompt, setPrompt] = useState('Hello');
  const [fixtures, setFixtures] = useState('["Fixture response"]');
  const [result, setResult] = useState<HarnessDevTestResult>();
  const [busy, setBusy] = useState(false);
    const [mode, setMode] = useState<'execution' | 'tool' | 'stage' | 'mechanism'>('execution');
    const [stageId, setStageId] = useState('');
  const [mechanismId, setMechanismId] = useState('');
  const [mechanismInput, setMechanismInput] = useState('{"kind":"tool-policy","tool":"read"}');
  const [stageConfig, setStageConfig] = useState('{}');
  const [connectorFixture, setConnectorFixture] = useState('Synthetic documentation');
  const load = async (file: File) => {
    try {
      if (file.size > 1200000) throw new Error('Manifest exceeds 1.2 MB');
      const value = await file.text();
      const parsed = JSON.parse(value);
      setManifest(value);
      setExecutionId(parsed.contributions?.harnessExecutions?.[0]?.id ?? '');
      setToolsetId(parsed.contributions?.harnessToolsets?.[0]?.id ?? '');
            setToolId(parsed.contributions?.harnessToolsets?.[0]?.tools?.[0]?.id ?? '');
      setStageId(parsed.contributions?.harnessStages?.[0]?.id ?? '');
            setMechanismId(parsed.contributions?.harnessMechanisms?.[0]?.id ?? '');
      if (!parsed.contributions?.harnessExecutions?.length && parsed.contributions?.harnessStages?.length) setMode('stage');
      else if (!parsed.contributions?.harnessExecutions?.length && parsed.contributions?.harnessMechanisms?.length) setMode('mechanism');
      setResult(undefined);
    } catch (error) { setResult({ status: 'failed', events: [], error: String(error) }); }
  };
  const run = async () => {
    setBusy(true);
    setResult(undefined);
    try {
      const responses: unknown = JSON.parse(fixtures);
      if (!Array.isArray(responses) || responses.some(v => typeof v !== 'string')) throw new Error('Model fixtures must be a JSON string array');
      setResult(await ipcBridge.conversation.testHarnessPackage.invoke({
        manifest: JSON.parse(manifest), executionId, toolsetId, prompt, modelResponses: responses,
        ...(mode === 'tool' ? { toolId, toolInput: JSON.parse(toolInput) } : mode === 'stage' ? { stageId, stageConfig: JSON.parse(stageConfig), connectorFixture } : mode === 'mechanism' ? { mechanismId, mechanismInput: JSON.parse(mechanismInput) } : {}),
      }));
    } catch (error) { setResult({ status: 'failed', events: [], error: String(error) }); }
    finally { setBusy(false); }
  };
  return <Modal visible={visible} title="Harness DevKit" onCancel={onClose} footer={null} style={{ width: 720, maxWidth: '95vw' }}>
    <div className="flex flex-col gap-3">
      <div className="text-xs text-secondary">Isolated local fixture test · no live model requests · no filesystem or network access. Use synthetic data only.</div>
      <input type="file" accept=".json,application/json" disabled={busy} onChange={e => { const file = e.target.files?.[0]; if (file) void load(file); }} />
      <Input.TextArea aria-label="Package manifest" placeholder="tomny-package.json" value={manifest} onChange={setManifest} autoSize={{ minRows: 3, maxRows: 5 }} disabled={busy} />
      <Select value={mode} onChange={setMode} disabled={busy}><Select.Option value="execution">Execution + toolset</Select.Option><Select.Option value="tool">Single tool</Select.Option><Select.Option value="stage">Pipeline mechanism</Select.Option><Select.Option value="mechanism">Independent runtime mechanism</Select.Option></Select>
            {(mode === 'execution' || mode === 'tool') && <Input aria-label="Toolset ID" placeholder="Toolset ID" value={toolsetId} onChange={setToolsetId} disabled={busy} />}
      {mode === 'execution' ? <>
        <Input aria-label="Execution ID" placeholder="Execution ID" value={executionId} onChange={setExecutionId} disabled={busy} />
        <Input.TextArea aria-label="Prompt" value={prompt} onChange={setPrompt} disabled={busy} />
        <Input.TextArea aria-label="Model response fixtures" value={fixtures} onChange={setFixtures} disabled={busy} />
            </> : mode === 'stage' ? <>
        <Input aria-label="Stage ID" placeholder="Stage ID" value={stageId} onChange={setStageId} disabled={busy} />
        <Input.TextArea aria-label="Stage configuration JSON" value={stageConfig} onChange={setStageConfig} disabled={busy} />
        <Input.TextArea aria-label="Connector fixture" value={connectorFixture} onChange={setConnectorFixture} disabled={busy} />
            </> : mode === 'mechanism' ? <>
        <Input aria-label="Mechanism ID" placeholder="Mechanism ID" value={mechanismId} onChange={setMechanismId} disabled={busy} />
        <Input.TextArea aria-label="Mechanism input JSON" value={mechanismInput} onChange={setMechanismInput} disabled={busy} />
      </> : <>
        <Input aria-label="Tool ID" placeholder="Tool ID" value={toolId} onChange={setToolId} disabled={busy} />
        <Input.TextArea aria-label="Tool input JSON" value={toolInput} onChange={setToolInput} disabled={busy} />
      </>}
      <Button type="primary" loading={busy} disabled={busy || !manifest || (mode === 'stage' ? !stageId : mode === 'mechanism' ? !mechanismId : !toolsetId || (mode === 'execution' ? !executionId : !toolId))} onClick={() => void run()}>Run fixture test</Button>
      {result && <pre style={{ whiteSpace: 'pre-wrap', maxHeight: 240, overflow: 'auto' }}>{JSON.stringify(result, null, 2)}</pre>}
    </div>
  </Modal>;
}
