import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IProvider } from '@/common/config/storage';
import ModelTelemetryCenter from '@/renderer/pages/settings/ModelTelemetryCenter';

const mocks = vi.hoisted(() => ({
  history: vi.fn(async () => ({ok:true,data:[{requestId:'r1',providerId:'account-a',model:'model-a',consumerId:'cli-a',startedAt:Date.now(),status:'completed',usage:{source:'reported',totalCount:12,promptCount:8,completionCount:4}}]})),
  list: vi.fn(async () => ({ok:true,data:[{consumerId:'cli-a',label:'Example CLI'}]})),
  quota: vi.fn(async ({providerId}:{providerId:string}) => ({ok:true,data:{status:'reported',observedAt:Date.now(),windows:[{id:'session',label:'Session',remaining:providerId==='account-a'?25:80,limit:100,unit:'percent'}]}})),
}));
vi.mock('@/common', () => ({ipcBridge:{modelConsumers:{history:{invoke:mocks.history},list:{invoke:mocks.list}},providerOAuth:{quota:{invoke:mocks.quota}}}}));
vi.mock('react-i18next', () => ({useTranslation:() => ({t:(key:string,opts?:{defaultValue:string})=>opts?.defaultValue??key})}));
vi.mock('@arco-design/web-react', () => {
  const Box = ({children,title,extra}:{children?:React.ReactNode;title?:React.ReactNode;extra?:React.ReactNode}) => <section>{title}<div>{children}</div>{extra}</section>;
  const Collapse = ({children}:{children:React.ReactNode}) => <div>{children}</div>;
  Collapse.Item = ({children,header}:{children:React.ReactNode;header:string}) => <section>{header}{children}</section>;
  return {
    Card:Box, Collapse,
    Button:({children,onClick}:{children:React.ReactNode;onClick?:()=>void})=><button onClick={onClick}>{children}</button>,
    Modal:({visible,title,children,onCancel}:{visible:boolean;title:string;children:React.ReactNode;onCancel:()=>void})=>visible?<div role='dialog' aria-label={title}>{children}<button onClick={onCancel}>Close</button></div>:null,
    Input:({value,onChange,placeholder}:{value:string;onChange:(v:string)=>void;placeholder:string})=><input value={value} placeholder={placeholder} onChange={e=>onChange(e.target.value)} />,
    Select:()=>null,Table:()=>null,Tag:({children}:{children:React.ReactNode})=><span>{children}</span>,
    Progress:({percent}:{percent:number})=><progress value={percent} max={100}/>,
  };
});
const providers = [
  {id:'account-a',platform:'codex',name:'OpenAI A',auth_type:'oauth'},
  {id:'account-b',platform:'codex',name:'OpenAI B',auth_type:'oauth'},
  {id:'account-c',platform:'claude',name:'Claude C',auth_type:'oauth'},
] as IProvider[];
afterEach(()=>{cleanup();vi.clearAllMocks();});
describe('compact model telemetry',()=>{
  it('shows details only on demand, and requests quota independently for every account',async()=>{
    render(<ModelTelemetryCenter providers={providers}/>);
    expect(screen.queryByRole('dialog')).toBeNull();
    const buttons=screen.getAllByRole('button',{name:'View details'});
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    const quota=screen.getByRole('dialog',{name:'Quota Center'});
    await waitFor(()=>expect(mocks.quota).toHaveBeenCalledTimes(3));
    expect(mocks.quota.mock.calls.map(call=>call[0].providerId)).toEqual(['account-a','account-b','account-c']);
    expect(within(quota).getByText('OpenAI A')).toBeTruthy();
    expect(within(quota).getByText('OpenAI B')).toBeTruthy();
    expect(within(quota).getByText('Claude C')).toBeTruthy();
    fireEvent.change(within(quota).getByPlaceholderText('Search provider or account'),{target:{value:'Claude'}});
    expect(within(quota).queryByText('OpenAI A')).toBeNull();
    fireEvent.click(within(quota).getByRole('button',{name:'Close'}));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(buttons[0]);
    expect(screen.getByRole('dialog',{name:'Usage Center'})).toBeTruthy();
    expect(mocks.quota).toHaveBeenCalledTimes(3);
  });
});
