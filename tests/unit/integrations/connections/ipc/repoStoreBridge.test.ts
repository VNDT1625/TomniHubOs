import { describe, expect, it, vi } from 'vitest';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { buildPluginDraftPrompt, parsePluginDraftText } from '@/common/types/platform/pluginDraft';
import { REPO_STORE_CHANNELS } from '@/common/types/platform/repoStore';
import { registerRepoStoreBridge } from '@process/integrations/connections/ipc/repoStoreBridge';

const setup = (authoring: Partial<Pick<Parameters<typeof registerRepoStoreBridge>[0], 'draftChat' | 'draftModels' | 'draftTimeoutMs'>> = {}) => {
  const handlers = new Map<string, (event: unknown, data: unknown) => Promise<unknown>>();
  const sender = { send: vi.fn() };
  const event = { sender };
  const pick = vi.fn().mockResolvedValue('C:/test-folder');
  const build = vi.fn(
    async (
      source: string,
      workspace: string | undefined,
      publish: (value: { text: string; progress: number; completed: boolean }) => void
    ) => {
      publish({ text: 'Inspecting source', progress: 45, completed: false });
      return { ok: true, artifactPath: 'MAIN_GENERATED_ARTIFACT', text: 'Signed safely' };
    }
  );
  const install = vi.fn().mockResolvedValue({ packageId: 'user.local.demo', version: '1.0.0' });
  const selectExtensionFile = vi.fn().mockResolvedValue('C:/downloads/ext.zip');
  const installExtensionFile = vi.fn().mockResolvedValue({ packageId: 'user.ext', version: '1.0.0' });
  const installChromeWebStore = vi.fn().mockResolvedValue({ packageId: 'user.cws', version: '2.0.0' });
  const chromeWebStoreEnabled = vi.fn(() => true);
  const checkUpdate = vi
    .fn()
    .mockResolvedValue({ status: 'update-available', installedCommit: 'a'.repeat(40), remoteCommit: 'b'.repeat(40) });
  const dispose = registerRepoStoreBridge({
    ipcMain: {
      handle: (channel: string, fn: (event: unknown, data: unknown) => Promise<unknown>) => {
        handlers.set(channel, fn);
      },
      removeHandler: (channel: string) => {
        handlers.delete(channel);
      },
    } as never,
    verifySender: (candidate) => candidate === event,
    selectFolder: pick,
    build,
    install,
    checkUpdate,
    selectExtensionFile,
    installExtensionFile,
    installChromeWebStore,
        chromeWebStoreEnabled,
    ...authoring,
  });
  const invoke = (request: unknown, from = event): Promise<unknown> =>
    handlers.get(REPO_STORE_CHANNELS.import)!(from, request);
  const invokeCheck = (request: unknown, from = event): Promise<unknown> =>
    handlers.get(REPO_STORE_CHANNELS.checkUpdate)!(from, request);
  return {
    event,
    sender,
    pick,
    build,
    install,
    checkUpdate,
    selectExtensionFile,
    installExtensionFile,
    installChromeWebStore,
    chromeWebStoreEnabled,
    invoke,
    invokeCheck,
    handlers,
    dispose,
  };
};
const requestId = '991711e3-bdd8-4af9-a454-18239e3ea001';

describe('native RepoStore import bridge T2.7', () => {
  it('rejects a forged sender, arbitrary local paths and remote URLs outside the allowed host', async () => {
    const setupState = setup();
    expect(await setupState.invoke({ requestId, kind: 'folder', url: 'C:/private' })).toEqual({
      ok: false,
      error: 'INVALID_REQUEST',
    });
    expect(await setupState.invoke({ requestId, kind: 'github', url: 'https://evil.example.com/a/b' })).toEqual({
      ok: false,
      error: 'INVALID_REQUEST',
    });
    expect(
      await setupState.invoke(
        { requestId, kind: 'github', url: 'https://github.com/a/b' },
        { sender: setupState.sender }
      )
    ).toEqual({ ok: false, error: 'DENIED' });
    expect(setupState.build).not.toHaveBeenCalled();
    setupState.dispose();
  });
  it('builds only a validated HTTPS GitHub URL and installs only Main-produced artifact', async () => {
    const state = setup();
    expect(await state.invoke({ requestId, kind: 'github', url: 'https://github.com/acme/demo' })).toEqual({
      ok: true,
      packageId: 'user.local.demo',
      version: '1.0.0',
      report: 'Signed safely',
    });
    expect(state.build).toHaveBeenCalledWith('https://github.com/acme/demo', undefined, expect.any(Function));
    expect(state.install).toHaveBeenCalledWith('MAIN_GENERATED_ARTIFACT');
    expect(state.sender.send).toHaveBeenCalledWith(
      REPO_STORE_CHANNELS.progress,
      expect.objectContaining({ requestId, phase: 'building', progress: 45 })
    );
    expect(state.sender.send).toHaveBeenCalledWith(
      REPO_STORE_CHANNELS.progress,
      expect.objectContaining({ requestId, phase: 'finished', progress: 100 })
    );
    state.dispose();
  });
  it('cancels a native folder selection without packaging and does not accept paths from IPC', async () => {
    const state = setup();
    state.pick.mockResolvedValueOnce(undefined);
    expect(await state.invoke({ requestId, kind: 'folder' })).toEqual({ ok: false, error: 'CANCELLED' });
    expect(state.build).not.toHaveBeenCalled();
    expect(await state.invoke({ requestId, kind: 'folder' })).toMatchObject({ ok: true });
    expect(state.build).toHaveBeenCalledWith('.', 'C:/test-folder', expect.any(Function));
    state.dispose();
    expect(state.handlers.size).toBe(0);
  });
    it('builds a user-authored plugin through the normal signed importer and cleans up its source', async () => {
    const state = setup();
    let sourceRoot = '';
    state.build.mockImplementationOnce(async (source, workspace) => {
      expect(source).toBe('.');
      sourceRoot = workspace!;
      const metadata = JSON.parse(await readFile(path.join(sourceRoot, '.claude-plugin/plugin.json'), 'utf8'));
      expect(metadata.name).toBe('example-plugin');
      expect(await readFile(path.join(sourceRoot, 'skills/example/SKILL.md'), 'utf8')).toContain('Read this first');
      return { ok: true, artifactPath: 'MAIN_GENERATED_ARTIFACT', text: 'Signed safely' };
    });
    const draft = { name: 'example-plugin', description: 'Use for example tasks', components: [{ kind: 'skill', id: 'example', description: 'Example tasks', body: 'Read this first' }] };
    expect(await state.invoke({ requestId, kind: 'plugin-draft', draft })).toMatchObject({ ok: true });
    expect(state.install).toHaveBeenCalledWith('MAIN_GENERATED_ARTIFACT');
    expect(state.pick).not.toHaveBeenCalled();
    await expect(stat(sourceRoot)).rejects.toThrow();
    expect(await state.invoke({ requestId, kind: 'plugin-draft', draft: { ...draft, name: '../escape' } })).toEqual({ ok: false, error: 'INVALID_REQUEST' });
    expect(await state.invoke({ requestId, kind: 'plugin-draft', draft }, { sender: state.sender })).toEqual({ ok: false, error: 'DENIED' });
    state.dispose();
  });
    it('round-trips editable draft JSON and validates AI output without installing', async () => {
    const state=setup();
    const draft={name:'personal-review',description:'Review work',components:[{kind:'skill',id:'review',description:'Review changes',body:'Check the changed files.'}]};
    const json=JSON.stringify(draft);
    expect(parsePluginDraftText(json)).toMatchObject({success:true,data:draft});
    expect(parsePluginDraftText('\x60\x60\x60json\n'+json+'\n\x60\x60\x60')).toMatchObject({success:true,data:draft});
    expect(parsePluginDraftText(JSON.stringify({...draft,components:[{kind:'mcp',id:'bad',description:'Invalid',url:'not-a-url'}]})).success).toBe(false);
    expect(parsePluginDraftText(JSON.stringify({...draft,components:[{kind:'mcp',id:'bad',description:'Invalid',url:'https://user:password@example.com/mcp'}]})).success).toBe(false);
    expect(()=>parsePluginDraftText('x'.repeat(270001))).toThrow('PLUGIN_DRAFT_TOO_LARGE');
    expect(buildPluginDraftPrompt('Review work')).toContain('Do not install or run anything');
    expect(state.install).not.toHaveBeenCalled();
    expect(await state.invoke({requestId,kind:'plugin-draft',draft:{...draft,components:[{kind:'mcp',id:'bad',description:'Bad URL',url:'not-a-url'}]}})).toEqual({ok:false,error:'INVALID_REQUEST'});
    state.dispose();
  });
    it('generates and revises a draft with an exact selected model, without installing',async()=>{
    const model='tomny-provider:fixture/model';
    const draft={name:'react-helper',description:'React assistance',components:[{kind:'skill',id:'review',description:'Review React',body:'Review changes.'}]};
    const draftChat=vi.fn(async()=>JSON.stringify(draft));
    const state=setup({draftChat,draftModels:async()=>[{id:model,label:'Fixture model'}]});
    const generate=(request:unknown,event:unknown=state.event)=>state.handlers.get(REPO_STORE_CHANNELS.generateDraft)!(event,request);
    const list=state.handlers.get(REPO_STORE_CHANNELS.draftModels)!;
    expect(await list(state.event,undefined)).toEqual({ok:true,models:[{id:model,label:'Fixture model'}]});
    expect(await list({},undefined)).toEqual({ok:false,error:'DENIED'});
    expect(await generate({requestId,model,requirements:'Build a React plugin'})).toEqual({ok:true,draft});
    expect(draftChat).toHaveBeenCalledWith(expect.objectContaining({model,messages:[expect.objectContaining({content:expect.stringContaining('Build a React plugin')})],signal:expect.any(AbortSignal)}));
    expect(await generate({requestId,model,requirements:'Add review instructions',current:draft})).toEqual({ok:true,draft});
    expect(draftChat).toHaveBeenLastCalledWith(expect.objectContaining({messages:[expect.objectContaining({content:expect.stringContaining('Existing draft')})]}));
    expect(await generate({requestId,model:'tomny-provider:other/model',requirements:'test'})).toEqual({ok:false,error:'MODEL_UNAVAILABLE'});
    expect(await generate({requestId,model:'cli:codex',requirements:'test'})).toEqual({ok:false,error:'INVALID_REQUEST'});
    expect(await generate({requestId,model,requirements:'test'},{})).toEqual({ok:false,error:'DENIED'});
    draftChat.mockResolvedValueOnce('not JSON');
    expect(await generate({requestId,model,requirements:'test'})).toEqual({ok:false,error:'INVALID_DRAFT'});
    expect(state.install).not.toHaveBeenCalled();
    expect(state.build).not.toHaveBeenCalled();
    state.dispose();
  });
  it('bounds concurrent draft requests and cancels only the owner request',async()=>{
    const model='tomny-provider:fixture/model';
    let started!:()=>void;
    const ready=new Promise<void>(resolve=>{started=resolve;});
    const draftChat=vi.fn(({signal}:Parameters<NonNullable<Parameters<typeof registerRepoStoreBridge>[0]['draftChat']>>[0])=>new Promise<string>((_,reject)=>{
      started();signal!.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});
    }));
    const state=setup({draftChat,draftModels:async()=>[{id:model,label:'Fixture model'}]});
    const generate=state.handlers.get(REPO_STORE_CHANNELS.generateDraft)!;
    const cancel=state.handlers.get(REPO_STORE_CHANNELS.cancelDraft)!;
    const request={requestId,model,requirements:'Create plugin'};
    const pending=generate(state.event,request);
    await ready;
    expect(await generate(state.event,request)).toEqual({ok:false,error:'BUSY'});
    expect(await cancel({}, {requestId})).toEqual({ok:false});
    expect(await cancel(state.event,{requestId:'00000000-0000-4000-8000-000000000000'})).toEqual({ok:false});
    expect(await cancel(state.event,{requestId})).toEqual({ok:true});
    expect(await pending).toEqual({ok:false,error:'CANCELLED'});
    expect(state.install).not.toHaveBeenCalled();
    state.dispose();
  });
  it('serializes concurrent import requests', async () => {
    const state = setup();
    let finish!: (value: { ok: boolean; artifactPath: string; text: string }) => void;
    state.build.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const first = state.invoke({ requestId, kind: 'github', url: 'https://github.com/acme/demo' });
    await vi.waitFor(() => expect(state.build).toHaveBeenCalledTimes(1));
    expect(await state.invoke({ requestId, kind: 'github', url: 'https://github.com/acme/demo' })).toEqual({
      ok: false,
      error: 'BUSY',
    });
    finish({ ok: true, artifactPath: 'MAIN_GENERATED_ARTIFACT', text: 'Signed safely' });
    expect(await first).toMatchObject({ ok: true });
    state.dispose();
  });
});

describe('native RepoStore extension sources (S3)', () => {
  const CWS_ID = 'abcdefghijklmnopabcdefghijklmnop';
  const CWS_DETAIL = 'https://chromewebstore.google.com/detail/demo/' + CWS_ID;
  it('installs a picked .zip or .crx through Main and reports the packaging stages', async () => {
    const state = setup();
    expect(await state.invoke({ requestId, kind: 'extension-file' })).toEqual({
      ok: true,
      packageId: 'user.ext',
      version: '1.0.0',
      report: '',
    });
    expect(state.selectExtensionFile).toHaveBeenCalledTimes(1);
    expect(state.installExtensionFile).toHaveBeenCalledWith('C:/downloads/ext.zip', expect.any(Function));
    state.dispose();
  });
  it('returns CANCELLED when the file dialog is dismissed and never installs', async () => {
    const state = setup();
    state.selectExtensionFile.mockResolvedValueOnce(undefined);
    expect(await state.invoke({ requestId, kind: 'extension-file' })).toEqual({ ok: false, error: 'CANCELLED' });
    expect(state.installExtensionFile).not.toHaveBeenCalled();
    state.dispose();
  });
  it('refuses the Web Store while its switch is off, before any download', async () => {
    const state = setup();
    state.chromeWebStoreEnabled.mockReturnValueOnce(false);
    expect(await state.invoke({ requestId, kind: 'chrome-web-store', url: CWS_ID })).toEqual({
      ok: false,
      error: 'DISABLED',
    });
    expect(state.installChromeWebStore).not.toHaveBeenCalled();
    state.dispose();
  });
  it('accepts only a Web Store id or detail URL and passes the valid input to Main', async () => {
    const state = setup();
    expect(await state.invoke({ requestId, kind: 'chrome-web-store', url: 'https://example.com/x' })).toEqual({
      ok: false,
      error: 'INVALID_REQUEST',
    });
    expect(
      await state.invoke({
        requestId,
        kind: 'chrome-web-store',
        url: CWS_DETAIL,
      })
    ).toMatchObject({ ok: true, packageId: 'user.cws' });
    expect(state.installChromeWebStore).toHaveBeenCalledWith(CWS_DETAIL, expect.any(Function));
    state.dispose();
  });
  it('keeps the schema strict: a URL on file sources and a missing URL on Web Store are refused', async () => {
    const state = setup();
    expect(await state.invoke({ requestId, kind: 'extension-file', url: 'C:/x.zip' })).toEqual({
      ok: false,
      error: 'INVALID_REQUEST',
    });
    expect(await state.invoke({ requestId, kind: 'chrome-web-store' })).toEqual({
      ok: false,
      error: 'INVALID_REQUEST',
    });
    expect(state.installExtensionFile).not.toHaveBeenCalled();
    state.dispose();
  });
});

describe('native RepoStore update check (S1, read-only)', () => {
  it('returns the status for a validated installed package id and never builds or installs', async () => {
    const state = setup();
    expect(await state.invokeCheck({ packageId: 'acme.demo' })).toEqual({
      ok: true,
      status: 'update-available',
      installedCommit: 'a'.repeat(40),
      remoteCommit: 'b'.repeat(40),
    });
    expect(state.checkUpdate).toHaveBeenCalledWith('acme.demo');
    expect(state.build).not.toHaveBeenCalled();
    expect(state.install).not.toHaveBeenCalled();
    state.dispose();
  });
  it('refuses forged senders, extra fields and malformed package ids before asking Main', async () => {
    const state = setup();
    expect(await state.invokeCheck({ packageId: 'acme.demo' }, { sender: state.sender })).toEqual({
      ok: false,
      error: 'DENIED',
    });
    expect(await state.invokeCheck({ packageId: '../../etc' })).toEqual({ ok: false, error: 'INVALID_REQUEST' });
    expect(await state.invokeCheck({ packageId: 'acme.demo', path: 'C:/x' })).toEqual({
      ok: false,
      error: 'INVALID_REQUEST',
    });
    expect(state.checkUpdate).not.toHaveBeenCalled();
    state.dispose();
  });
  it('maps only the stable codes to the renderer and reports anything else as FAILED', async () => {
    const state = setup();
    state.checkUpdate.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'NOT_LOCAL_BUILT' }));
    expect(await state.invokeCheck({ packageId: 'acme.demo' })).toEqual({ ok: false, error: 'NOT_LOCAL_BUILT' });
    state.checkUpdate.mockRejectedValueOnce(new Error('C:/secret/path leaked in message'));
    expect(await state.invokeCheck({ packageId: 'acme.demo' })).toEqual({ ok: false, error: 'FAILED' });
    state.checkUpdate.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'SOMETHING_ELSE' }));
    expect(await state.invokeCheck({ packageId: 'acme.demo' })).toEqual({ ok: false, error: 'FAILED' });
    state.dispose();
  });
});
