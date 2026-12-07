import React from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import LocalModelLibrarySettings from '@/renderer/pages/settings/components/LocalModelLibrarySettings';
import DecisionModelSettings from '@/renderer/pages/settings/components/DecisionModelSettings';

const mock=vi.hoisted(()=>({invoke:vi.fn()}));
vi.mock('@/common',()=>({ipcBridge:{systemSettings:{localModelLibrary:{invoke:mock.invoke}}}}));
vi.mock('react-i18next',()=>({useTranslation:()=>({i18n:{language:'en'}})}));
afterEach(()=>{cleanup();mock.invoke.mockReset();});
const decision={selected:'none',installed:false,running:false,installing:false,installFailed:false};
const base={enabled:false,folder:'',models:[],decision};
describe('Local AI settings',()=>{
  it('does not expose download operations until explicitly enabled',async()=>{
    mock.invoke.mockResolvedValueOnce(base).mockResolvedValueOnce({...base,enabled:true});
    render(<LocalModelLibrarySettings/>);
    await waitFor(()=>expect(screen.getByRole('switch')).not.toBeDisabled());
    expect(screen.queryByRole('button',{name:'Review and download'})).toBeNull();
    fireEvent.click(screen.getByRole('switch'));
    await screen.findByRole('button',{name:'Review and download'});
    expect(mock.invoke).toHaveBeenCalledWith({action:'enable',enabled:true});
    expect(mock.invoke).toHaveBeenCalledTimes(2);
  });
  it('resolves HF metadata and submits the exact selected file',async()=>{
    const file={repo:'owner/model',revision:'a'.repeat(40),filename:'model.gguf',sha256:'b'.repeat(64),bytes:1024};
    const enabled={...base,enabled:true,folder:'C:/models'};
    mock.invoke.mockResolvedValueOnce(enabled).mockResolvedValueOnce({...enabled,huggingFace:{repo:file.repo,license:'apache-2.0',files:[file]}}).mockResolvedValueOnce(enabled);
    render(<LocalModelLibrarySettings/>);
    await screen.findByRole('button',{name:'Find compatible files'});
    fireEvent.change(screen.getByPlaceholderText('owner/model'),{target:{value:file.repo}});
    fireEvent.click(screen.getByRole('button',{name:'Find compatible files'}));
    const choice=await screen.findByLabelText('Verified Hugging Face file');
    fireEvent.change(choice,{target:{value:file.filename}});
    fireEvent.click(screen.getByRole('button',{name:'Review and download'}));
    await waitFor(()=>expect(mock.invoke).toHaveBeenCalledWith({action:'download',request:file}));
  });
  it('shows no fabricated decision model and selects Laya only when available',async()=>{
    mock.invoke.mockResolvedValueOnce(base);
    render(<DecisionModelSettings/>);
    await screen.findByRole('button',{name:'Install Laya'});
    expect(screen.queryByRole('option',{name:'Laya (Local)'})).toBeNull();
    expect(screen.queryByRole('option',{name:/JEV/})).toBeNull();
    cleanup();
    mock.invoke.mockResolvedValueOnce({...base,decision:{...decision,installed:true,selected:'laya'}})
      .mockResolvedValueOnce({...base,decision:{...decision,installed:true}});
    render(<DecisionModelSettings/>);
    const select=await screen.findByRole('combobox');
    await waitFor(()=>expect(select).toHaveValue('laya'));
    fireEvent.change(select,{target:{value:'none'}});
    await waitFor(()=>expect(mock.invoke).toHaveBeenCalledWith({action:'decisionSelect',model:'none'}));
  });
});
