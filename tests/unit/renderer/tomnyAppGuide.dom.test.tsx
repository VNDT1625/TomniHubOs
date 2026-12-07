import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe,it,expect,vi } from 'vitest';
const h=vi.hoisted(()=>({listen:undefined as ((v:unknown)=>void)|undefined,report:vi.fn(),write:vi.fn(),read:vi.fn()}));
vi.mock('@/renderer/utils/platform',()=>({isElectronDesktop:()=>true}));
vi.mock('@/common',()=>({ipcBridge:{systemSettings:{
 appGuideChanged:{on:(fn:(v:unknown)=>void)=>{h.listen=fn;return()=>{h.listen=undefined;};}},
 appGuideReport:{invoke:h.report},setCloseToTray:{invoke:h.write},getCloseToTray:{invoke:h.read},
}}}));
import TomnyAppGuide, { inspectGuideTargets } from '@/renderer/components/layout/TomnyAppGuide';
import { SETTINGS_TABS, settingsRoute, tabGuideTarget } from '@/common/config/settingsGuideRegistry';
describe('Tomny app Guide UI',()=>{
 it('counts exact, missing and duplicate DOM targets without reading their contents',()=>{
  const root=document.createElement('div');
  root.innerHTML='<button data-tomny-guide="settings.system.tab">System</button><input data-tomny-guide="settings.system.closeToTray" value="fixture-secret"><span data-tomny-guide="settings.system.closeToTray"></span>';
  const targetIds=['settings.system.closeToTray','settings.system.missing'].map(targetId=>({targetId,fallbackTarget:'settings.system.tab'}));
  const guide={id:'validate',flow:'settings_validate' as const,route:'/settings/system',expiresAt:Date.now()+5000,targetIds};
  expect(inspectGuideTargets(guide,'/settings/system',root)).toEqual({routeMatches:true,targets:[
    {targetId:'settings.system.closeToTray',count:2,fallbackCount:1},
    {targetId:'settings.system.missing',count:0,fallbackCount:1}
  ]});
  expect(inspectGuideTargets(guide,'/settings/model',root).routeMatches).toBe(false);
  expect(JSON.stringify(inspectGuideTargets(guide,'/settings/system',root))).not.toContain('fixture-secret');
  expect(SETTINGS_TABS).toHaveLength(14);
  expect(new Set(SETTINGS_TABS.map(settingsRoute)).size).toBe(14);
  expect(new Set(SETTINGS_TABS.map(tabGuideTarget)).size).toBe(14);
 });
  it('guides to a specific control without writing',async()=>{
  h.report.mockResolvedValue(undefined);
  const target=document.createElement('button');target.dataset.tomnyGuide='settings.system.keepAwake';
  target.getBoundingClientRect=()=>({left:100,top:150,right:150,bottom:180,width:50,height:30,x:100,y:150,toJSON:()=>({})});
  target.scrollIntoView=vi.fn();document.body.append(target);
  const view=render(<MemoryRouter><TomnyAppGuide/></MemoryRouter>);
  const before=h.write.mock.calls.length;
  try{
    act(()=>h.listen?.({id:'guide-target',flow:'settings_target',route:'/settings/system',targetId:'settings.system.keepAwake',expiresAt:Date.now()+60000}));
    await waitFor(()=>expect(h.report).toHaveBeenCalledWith({id:'guide-target',state:'displayed'}));
    expect(screen.getByText('Làm giúp tôi')).toHaveProperty('disabled',true);
    fireEvent.click(screen.getByText('Đóng hướng dẫn'));
    expect(h.write).toHaveBeenCalledTimes(before);
  }finally{view.unmount();target.remove();}
 });
 it('finds the declared element ID, draws a visible instruction and writes only on local click',async()=>{
  h.report.mockResolvedValue(undefined);h.write.mockResolvedValue(undefined);h.read.mockResolvedValue(true);
  const target=document.createElement('button');target.dataset.tomnyGuide='settings.close_to_tray';
  target.getBoundingClientRect=()=>({left:100,top:150,right:150,bottom:180,width:50,height:30,x:100,y:150,toJSON:()=>({})});
  target.scrollIntoView=vi.fn();document.body.append(target);
  const view=render(<MemoryRouter><TomnyAppGuide/></MemoryRouter>);
  try{
    act(()=>h.listen?.({id:'g1',flow:'close_to_tray',expiresAt:Date.now()+60000}));
    expect(await screen.findByRole('dialog',{name:'Tomny Guide'})).toBeTruthy();
    await waitFor(()=>expect(h.report).toHaveBeenCalledWith({id:'g1',state:'displayed'}));
    expect(target.scrollIntoView).toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Làm giúp tôi'));
    await waitFor(()=>expect(h.write).toHaveBeenCalledWith({enabled:true}));
    await waitFor(()=>expect(h.report).toHaveBeenCalledWith({id:'g1',state:'completed'}));
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally {view.unmount();target.remove();}
 });
 it('does not automate login or sign-out and does not read field values',async()=>{
  const target=document.createElement('input');target.dataset.tomnyGuide='account.sign_in_identity';
  target.getBoundingClientRect=()=>({left:20,top:50,right:200,bottom:80,width:180,height:30,x:20,y:50,toJSON:()=>({})});
  target.scrollIntoView=vi.fn();document.body.append(target);
  const view=render(<MemoryRouter><TomnyAppGuide/></MemoryRouter>);
  const before=h.write.mock.calls.length;
  try{
    act(()=>h.listen?.({id:'g2',flow:'sign_in',expiresAt:Date.now()+60000}));
    expect(await screen.findByText('Làm giúp tôi')).toHaveProperty('disabled',true);
    expect(h.write).toHaveBeenCalledTimes(before);
    fireEvent.click(screen.getByText('Bỏ qua'));
    await waitFor(()=>expect(h.report).toHaveBeenCalledWith({id:'g2',state:'skipped'}));
  }finally{view.unmount();target.remove();}
 });
});
