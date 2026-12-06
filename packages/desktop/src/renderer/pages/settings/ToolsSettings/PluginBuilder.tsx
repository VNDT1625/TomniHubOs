import { Alert, Button, Input, Progress, Select } from '@arco-design/web-react';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buildPluginDraftPrompt, parsePluginDraftText, pluginDraftSchema, type PluginDraft, type PluginDraftComponent } from '@/common/types/platform/pluginDraft';
import type { PluginDraftModel, RepoStoreProgress } from '@/common/types/platform/repoStore';

const K = 'settings.capabilitiesTab.';
type Kind = PluginDraftComponent['kind'];
type Row = { key: number; kind: Kind; id: string; description: string; content: string };
const kinds: Kind[] = ['skill', 'command', 'character', 'hook', 'mcp', 'resource'];

export const PluginBuilder: React.FC<{ onInstalled: (packageId: string) => void; initialPrompt?: string; openAI?: boolean }> = ({ onInstalled, initialPrompt = '', openAI = false }) => {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [rows, setRows] = useState<Row[]>([{ key: 0, kind: 'skill', id: '', description: '', content: '' }]);
  const counter = useRef(1);
  const [preview, setPreview] = useState(false);
    const [installing, setBusy] = useState(false);
  const [generating, setGenerating] = useState(false);
  const busy = installing || generating;
  const [aiOpen,setAiOpen] = useState(openAI);
  const [models,setModels] = useState<PluginDraftModel[]>([]);
  const [model,setModel] = useState('');
  const [modelLoading,setModelLoading] = useState(false);
  const [proposal,setProposal] = useState<PluginDraft>();
  const [lastRequest,setLastRequest] = useState('');
  const generation = useRef<string | undefined>(undefined);
  const mounted = useRef(true);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<RepoStoreProgress>();
    const [installed, setInstalled] = useState<string>();
  const [requirements, setRequirements] = useState(initialPrompt);
  const [importText, setImportText] = useState('');
  const [notice, setNotice] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const active = useRef<string | undefined>(undefined);
  useEffect(() => {
    const off = window.electronAPI?.repoStore?.onProgress(event => {
      if (active.current === event.requestId) setProgress(event);
    });
        mounted.current=true;
    return () => { mounted.current=false; off?.(); active.current = undefined; const id=generation.current; generation.current=undefined; if(id) void window.electronAPI?.repoStore?.cancelDraft?.({requestId:id}).catch((): undefined => undefined); };
  }, []);
  const raw = { name, description, components: rows.map(({kind,id,description,content}) => ({
    kind, id, description, ...(kind === 'mcp' ? {url:content} : {body:content}),
  })) };
  const parsed = pluginDraftSchema.safeParse(raw);
  const update = (key: number, change: Partial<Row>) => {
    setPreview(false); setInstalled(undefined); setError('');
    setRows(current => current.map(row => row.key === key ? {...row,...change} : row));
  };
    const importDraft = (text: string): void => {
    if (busy) return;
    setError(''); setNotice('');
    try {
      const result = parsePluginDraftText(text);
      if (!result.success) {
        setError(result.error.issues.map(issue => issue.path.join('.') + ': ' + issue.message).slice(0,8).join('\n'));
        return;
      }
      setName(result.data.name); setDescription(result.data.description);
      setRows(result.data.components.map(component => ({
        key: counter.current++, kind: component.kind, id: component.id, description: component.description,
        content: component.kind === 'mcp' ? component.url : component.body,
      })));
      setPreview(false); setInstalled(undefined); setProgress(undefined);
      setImportOpen(false); setImportText('');
      setNotice(t(K+'pluginDraftLoaded',{defaultValue:'Draft loaded. Review and validate before installation.'}));
    } catch {
      setError(t(K+'pluginDraftInvalid',{defaultValue:'Invalid or oversized draft JSON.'}));
    }
  };
    const refreshModels = async (): Promise<void> => {
    const api=window.electronAPI?.repoStore;
    if(!api?.draftModels){setError(t(K+'connectorsUnavailable'));return;}
    setModelLoading(true);setError('');
    try {
      const result=await api.draftModels();
      if(!mounted.current)return;
      if(!result.ok){setModels([]);setModel('');setError(t(K+'pluginDraftModelError'));return;}
      setModels(result.models);
      setModel(previous=>result.models.some(item=>item.id===previous)?previous:'');
    } catch {if(mounted.current){setModels([]);setModel('');setError(t(K+'pluginDraftModelError'));}}
    finally {if(mounted.current)setModelLoading(false);}
  };
    useEffect(() => { if (openAI) void refreshModels(); }, [openAI]);
  const generateDraft = async (): Promise<void> => {
    const api=window.electronAPI?.repoStore;
    if(!api?.generateDraft){setError(t(K+'connectorsUnavailable'));return;}
    if(busy||generation.current||!model||!requirements.trim()||requirements.trim().length>8000)return;
    const requestId=crypto.randomUUID();
    generation.current=requestId;
    setGenerating(true);setError('');setNotice('');
    const instruction=requirements.trim();
    try {
      const result=await api.generateDraft({requestId,model,requirements:instruction,current:proposal??(parsed.success?parsed.data:undefined)});
      if(!mounted.current||generation.current!==requestId)return;
      if(result.ok===false){setError(t(K+'pluginDraftGenerateError',{code:result.error}));return;}
      const checked=pluginDraftSchema.safeParse(result.draft);
      if(!checked.success){setError(t(K+'pluginDraftInvalid'));return;}
      setProposal(checked.data);setLastRequest(instruction);setRequirements('');
    } catch {if(mounted.current&&generation.current===requestId)setError(t(K+'pluginDraftGenerateError',{code:'FAILED'}));}
    finally {if(mounted.current&&generation.current===requestId){generation.current=undefined;setGenerating(false);}}
  };
  const cancelGeneration = async (): Promise<void> => {
    const requestId=generation.current;
    if(!requestId)return;
    try {
      const result=await window.electronAPI?.repoStore?.cancelDraft({requestId});
      if(result?.ok===false)setError(t(K+'pluginDraftGenerateError',{code:'FAILED'}));
    } catch {setError(t(K+'pluginDraftGenerateError',{code:'FAILED'}));}
  };
  const downloadDraft = (): void => {
    if (busy || !parsed.success) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(parsed.data,null,2)], {type:'application/json'}));
    const anchor = document.createElement('a');
    anchor.href=url; anchor.download=parsed.data.name+'.plugin-draft.json';
    document.body.appendChild(anchor);
    try { anchor.click(); } finally { anchor.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000); }
  };
  const copyPrompt = async (): Promise<void> => {
    setError(''); setNotice('');
    try {
      await navigator.clipboard.writeText(buildPluginDraftPrompt(requirements));
      setNotice(t(K+'pluginDraftCopied',{defaultValue:'Prompt copied. Send it to your chosen AI in chat, then paste the returned JSON here.'}));
    } catch { setError(t(K+'pluginDraftClipboardFailed',{defaultValue:'Clipboard unavailable. Select and copy the prompt manually.'})); }
  };
  const build = async () => {
    const api = window.electronAPI?.repoStore;
        if (!api) { setError(t(K+'connectorsUnavailable')); return; }
    if (!parsed.success || !preview || busy) return;
    const requestId = crypto.randomUUID();
    active.current = requestId;
    setBusy(true); setError(''); setInstalled(undefined); setProgress(undefined);
    try {
      const result = await api.import({ requestId, kind:'plugin-draft', draft:parsed.data });
      if (result.ok === false) { setError(result.error + (result.report ? ': ' + result.report.slice(0,2000) : '')); return; }
      setInstalled(result.packageId);
      onInstalled(result.packageId);
      window.dispatchEvent(new Event('tomni-packages-changed'));
    } catch { setError(t(K+'connectorsUnavailable')); }
    finally { setBusy(false); active.current = undefined; }
  };
  return <div className='flex flex-col gap-12px' data-testid='plugin-builder'>
        <div className='flex flex-wrap gap-8px'>
      <Button disabled={busy || !parsed.success} onClick={downloadDraft}>{t(K+'pluginDraftSave',{defaultValue:'Save draft JSON'})}</Button>
      <Button disabled={busy} onClick={()=>setImportOpen(value=>!value)}>{t(K+'pluginDraftOpen',{defaultValue:'Open / import draft'})}</Button>
    </div>
    {importOpen && <section className='flex flex-col gap-8px'>
      <label>{t(K+'pluginDraftFile',{defaultValue:'Choose a draft JSON file'})}
        <input type='file' accept='.json,application/json' disabled={busy} onChange={event=>{
          const file=event.currentTarget.files?.[0]; event.currentTarget.value='';
          if (!file) return;
          if(file.size>1080000){setError(t(K+'pluginDraftInvalid',{defaultValue:'Invalid or oversized draft JSON.'}));return;}
          void file.text().then(importDraft).catch(()=>setError(t(K+'pluginDraftInvalid',{defaultValue:'Invalid or oversized draft JSON.'})));
        }}/>
      </label>
      <label>{t(K+'pluginDraftPaste',{defaultValue:'Paste draft JSON (including AI output)'})}<Input.TextArea value={importText} onChange={setImportText} maxLength={270000} autoSize={{minRows:3,maxRows:8}} disabled={busy}/></label>
      <Button disabled={busy||!importText.trim()} onClick={()=>importDraft(importText)}>{t(K+'pluginDraftLoad',{defaultValue:'Load draft'})}</Button>
    </section>}
        <details open={aiOpen} onToggle={event=>{const open=event.currentTarget.open;setAiOpen(open);if(open&&!aiOpen&&!modelLoading)void refreshModels();}}>
      <summary>{t(K+'pluginDraftAI',{defaultValue:'Create with AI'})}</summary>
      <div className='flex flex-col gap-8px mt-8px'>
        <label>{t(K+'pluginDraftRequirements',{defaultValue:'Describe your plugin'})}<Input.TextArea data-testid='plugin-draft-requirements' value={requirements} onChange={setRequirements} maxLength={8000} disabled={busy} autoSize={{minRows:2,maxRows:5}}/></label>
                <label>{t(K+'pluginDraftModel')}<Select data-testid='plugin-draft-model' value={model||undefined} placeholder={t(K+'pluginDraftModel')} disabled={busy||modelLoading} loading={modelLoading} showSearch options={models.map(item=>({label:item.label,value:item.id}))} onChange={setModel}/></label>
        <div className='flex flex-wrap gap-8px'>
          <Button disabled={busy||modelLoading} onClick={()=>void refreshModels()}>{t(K+'pluginDraftReloadModels')}</Button>
          <Button type='primary' disabled={busy||!model||!requirements.trim()||requirements.trim().length>8000} loading={generating} onClick={()=>void generateDraft()} data-testid='plugin-draft-generate'>{t(K+'pluginDraftGenerate')}</Button>
          {generating&&<Button onClick={()=>void cancelGeneration()}>{t(K+'pluginDraftCancel')}</Button>}
        </div>
        {!modelLoading&&models.length===0&&<Alert type='warning' content={t(K+'pluginDraftNoModels')}/>}
        {proposal&&<section className='flex flex-col gap-8px' data-testid='plugin-draft-proposal'>
          <strong>{t(K+'pluginDraftProposal')}</strong>
          <p>{lastRequest}</p>
          <pre className='max-h-180px overflow-auto whitespace-pre-wrap'>{JSON.stringify(proposal,null,2)}</pre>
          <div className='flex gap-8px'>
            <Button data-testid='plugin-draft-apply' type='primary' disabled={busy} onClick={()=>{importDraft(JSON.stringify(proposal));setProposal(undefined);}}>{t(K+'pluginDraftApply')}</Button>
            <Button disabled={busy} onClick={()=>setProposal(undefined)}>{t(K+'pluginDraftDiscard')}</Button>
          </div>
        </section>}
        <p>{t(K+'pluginDraftDirectHint')}</p>
        <details><summary>{t(K+'pluginDraftCopyPrompt')}</summary>
          {requirements.trim()&&<Input.TextArea readOnly value={buildPluginDraftPrompt(requirements)} autoSize={{minRows:3,maxRows:8}}/>}
          <Button disabled={busy||!requirements.trim()} onClick={()=>{setImportOpen(true);void copyPrompt();}}>{t(K+'pluginDraftCopyPrompt')}</Button>
        </details>
      </div>
    </details>
    <label>{t(K+'pluginBuilderName',{defaultValue:'Plugin ID (lowercase, hyphens)'})}<Input disabled={busy} value={name} onChange={value => {setName(value);setPreview(false);setInstalled(undefined);}} placeholder='my-plugin' maxLength={64}/></label>
    <label>{t(K+'pluginBuilderDescription',{defaultValue:'Description / when to use'})}<Input disabled={busy} value={description} onChange={value => {setDescription(value);setPreview(false);setInstalled(undefined);}} maxLength={500}/></label>
    {rows.map(row => <section key={row.key} className='border border-border-2 rd-8px p-12px flex flex-col gap-8px'>
      <div className='flex items-center gap-8px'>
        <Select disabled={busy} value={row.kind} onChange={(value:Kind) => update(row.key,{kind:value,content:''})} options={kinds.map(kind=>({value:kind,label:t(K+'pluginComponent.'+kind,{defaultValue:kind})}))}/>
        <Button disabled={busy || rows.length===1} size='small' onClick={()=>{setRows(current=>current.filter(item=>item.key!==row.key));setPreview(false);}}>{t('common.delete')}</Button>
      </div>
      <label>{t(K+'pluginBuilderComponentId',{defaultValue:'Component ID'})}<Input disabled={busy} value={row.id} onChange={id=>update(row.key,{id})} maxLength={64}/></label>
      <label>{t(K+'pluginBuilderDescription',{defaultValue:'Description / when to use'})}<Input disabled={busy} value={row.description} onChange={description=>update(row.key,{description})} maxLength={500}/></label>
      <label>{row.kind==='mcp' ? 'HTTPS URL' : row.kind==='hook' ? 'hooks.json' : 'Markdown'}
        <Input.TextArea disabled={busy} autoSize={{minRows:3,maxRows:8}} value={row.content} onChange={content=>update(row.key,{content})} maxLength={32000}/>
      </label>
    </section>)}
    <div className='flex gap-8px'>
      <Button disabled={busy || rows.length>=32} onClick={()=>{setRows(current=>[...current,{key:counter.current++,kind:'skill',id:'',description:'',content:''}]);setPreview(false);}}>{t(K+'pluginBuilderAdd',{defaultValue:'Add component'})}</Button>
      <Button disabled={busy} onClick={()=>{setPreview(parsed.success);setError(parsed.success?'':parsed.error.issues.map(issue=>issue.path.join('.')+': '+issue.message).slice(0,8).join('\n'));}}>{t(K+'pluginBuilderPreview',{defaultValue:'Validate & preview'})}</Button>
    </div>
    <Alert type='info' content={t(K+'pluginBuilderSafety',{defaultValue:'Do not embed credentials. The draft uses the same signed local package importer and permission approval as RepoToPackage.'})}/>
    {preview && parsed.success && <pre className='max-h-180px overflow-auto whitespace-pre-wrap' data-testid='plugin-builder-preview'>{JSON.stringify(parsed.data,null,2)}</pre>}
        {notice && <Alert type='info' content={notice}/>}
    {error && <Alert type='error' content={error}/>}
    {progress && <div role='status'><Progress percent={progress.progress}/><pre className='max-h-100px overflow-auto whitespace-pre-wrap'>{progress.text}</pre></div>}
    {installed && <Alert type='success' content={installed}/>}
    <Button type='primary' disabled={!parsed.success || !preview || busy || !!installed} loading={busy} onClick={()=>void build()} data-testid='plugin-builder-install'>{t(K+'pluginBuilderInstall',{defaultValue:'Create & install plugin'})}</Button>
  </div>;
};
