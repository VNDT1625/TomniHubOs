import React from 'react';
import { render,screen,fireEvent,waitFor,cleanup,within } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { describe,it,expect,beforeEach,afterEach,vi } from 'vitest';
import type { IMcpServer } from '@/common/config/storage';
const m=vi.hoisted(()=>({rows:[] as IMcpServer[],list:vi.fn(),create:vi.fn(),test:vi.fn(),login:vi.fn(),toggle:vi.fn(),logout:vi.fn(),cache:vi.fn(),cancel:vi.fn()}));
vi.mock('react-i18next',()=>({useTranslation:()=>({t:(key:string)=>key,i18n:{language:'en-US'}})}));
vi.mock('@/common/config/configService',()=>({configService:{setLocal:m.cache}}));
vi.mock('@/common/adapter/ipcBridge',()=>({mcpService:{listServers:{invoke:m.list},createServer:{invoke:m.create},testMcpConnection:{invoke:m.test},loginMcpOAuth:{invoke:m.login},toggleServer:{invoke:m.toggle},logoutMcpOAuth:{invoke:m.logout},cancelMcpOAuth:{invoke:m.cancel}}}));
import { RemoteConnectorCatalog } from '@/renderer/pages/settings/ToolsSettings/RemoteConnectorCatalog';
const show=(onConnected?: (server:IMcpServer)=>void)=>render(<SWRConfig value={{provider:()=>new Map(),shouldRetryOnError:false}}><RemoteConnectorCatalog onConnected={onConnected}/></SWRConfig>);
const pick=async()=>{const search=await screen.findByPlaceholderText('settings.capabilitiesTab.connectorSearch');fireEvent.change(search,{target:{value:'GitHub'}});const row=await screen.findByTestId('connector-preset-github');const button=within(row).getByRole('button',{name:'settings.capabilitiesTab.connectorsConnect'});await waitFor(()=>expect(button).not.toBeDisabled());fireEvent.click(button);return row;};
beforeEach(()=>{
  vi.clearAllMocks();m.rows=[];
  m.list.mockImplementation(async()=>[...m.rows]);
  m.create.mockImplementation(async(server)=>{const row={...server,id:'github-1',last_test_status:'failed'};m.rows=[row];return row;});
  m.test.mockImplementation(async(server)=>{m.rows=m.rows.map(row=>({...row,last_test_status:'connected'}));return {success:true};});
  m.login.mockResolvedValue({success:true});
  m.toggle.mockImplementation(async()=>{m.rows=m.rows.map(row=>({...row,enabled:!row.enabled}));return m.rows[0];});
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe('remote connector discovery',()=>{
  it('loads metadata only and limits initial rendering without probing providers',async()=>{
    show();await waitFor(()=>expect(m.list).toHaveBeenCalledTimes(1));
    expect(screen.getAllByTestId(/^connector-preset-/).length).toBeLessThanOrEqual(12);
    expect(m.test).not.toHaveBeenCalled();expect(m.login).not.toHaveBeenCalled();expect(m.create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:/Full directory/}));
    expect(screen.getAllByTestId(/^connector-preset-/).length).toBeLessThanOrEqual(12);
    expect(m.test).not.toHaveBeenCalled();
  });
  it('connects using a single click, with login only if necessary and enable only after verification',async()=>{
    m.test.mockImplementationOnce(async()=>({success:false,needsAuth:true,authMethod:'oauth'}));
    show();const row=await pick();
    await waitFor(()=>expect(row).toHaveTextContent('Connected'));
    expect(m.create).toHaveBeenCalledOnce();expect(m.login).toHaveBeenCalledOnce();expect(m.test).toHaveBeenCalledTimes(2);expect(m.toggle).toHaveBeenCalledOnce();
    expect(m.test.mock.invocationCallOrder[1]).toBeLessThan(m.toggle.mock.invocationCallOrder[0]);
  });
    it('cancels login without enabling and allows a new attempt',async()=>{
    let finishLogin:(result:{success:boolean})=>void=()=>{};
    m.test.mockImplementationOnce(async()=>({success:false,needsAuth:true,authMethod:'oauth'}));
    m.login.mockImplementationOnce(()=>new Promise(resolve=>{finishLogin=resolve;}));
    m.cancel.mockImplementationOnce(async()=>{finishLogin({success:false});return {cancelled:true};});
    const connected=vi.fn();
    show(connected);await pick();
    fireEvent.click(await screen.findByRole('button',{name:'Cancel sign-in'}));
    await screen.findByText('Sign-in cancelled. You can retry.');
    expect(m.toggle).not.toHaveBeenCalled();
    expect(connected).not.toHaveBeenCalled();
    await pick();
    await waitFor(()=>expect(connected).toHaveBeenCalledWith(expect.objectContaining({id:'github-1',enabled:true})));
    expect(m.create).toHaveBeenCalledOnce();
  });
    it('starts registered OAuth before any MCP probe and verifies tools only after login',async()=>{
    show();
    fireEvent.change(await screen.findByPlaceholderText('settings.capabilitiesTab.connectorSearch'),{target:{value:'Gmail'}});
    const row=await screen.findByTestId('connector-preset-gmail');
    const button=within(row).getByRole('button',{name:'settings.capabilitiesTab.connectorsConnect'});
    await waitFor(()=>expect(button).not.toBeDisabled());
        fireEvent.click(button);
    const dialog=await screen.findByRole('dialog');
    expect(m.login).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button',{name:'Open browser and sign in'}));
    await waitFor(()=>expect(row).toHaveTextContent('Connected'));
        expect(m.login).toHaveBeenCalledWith({server_url:'https://gmailmcp.googleapis.com/mcp/v1',googleAccess:'read'});
    expect(m.login.mock.invocationCallOrder[0]).toBeLessThan(m.test.mock.invocationCallOrder[0]);
    expect(m.test).toHaveBeenCalledOnce();
  });
     it('shows broker-managed providers in the broker section without a duplicate direct connection',async()=>{
     vi.stubGlobal('electronAPI',{accountSession:{brokerConnectors:vi.fn()}});
     show();
     fireEvent.change(await screen.findByPlaceholderText('settings.capabilitiesTab.connectorSearch'),{target:{value:'Asana'}});
     await waitFor(()=>expect(m.list).toHaveBeenCalled());
     expect(screen.getByTestId('broker-asana')).toBeInTheDocument();
     expect(screen.queryByTestId('connector-preset-asana')).toBeNull();
     expect(m.create).not.toHaveBeenCalled();expect(m.login).not.toHaveBeenCalled();
   });
   it('leaves failed connections disabled and does not claim connected',async()=>{
    m.test.mockImplementationOnce(async()=>({success:false,needsAuth:false}));
    show();const row=await pick();
    await waitFor(()=>expect(screen.getByText(/service did not respond successfully/i)).toBeInTheDocument());
    expect(m.toggle).not.toHaveBeenCalled();expect(m.login).not.toHaveBeenCalled();expect(row).not.toHaveTextContent(/^Connected$/);
  });
});
