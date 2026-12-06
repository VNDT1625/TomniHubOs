import React from 'react';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {SystemSnapshotBlock,projectSystemMetrics} from '@/renderer/components/Markdown/richUi/SystemSnapshotBlock';
import type {SystemSnapshot} from '@process/system/systemInfoTypes';
const mocks=vi.hoisted(()=>({invoke:vi.fn(),desktop:vi.fn(()=>true)}));
vi.mock('@/common',()=>({ipcBridge:{systemInfo:{getSnapshot:{invoke:mocks.invoke}}}}));
vi.mock('@/renderer/utils/platform',()=>({isElectronDesktop:mocks.desktop}));
vi.mock('react-i18next',()=>({useTranslation:()=>({t:(key:string,options?:{defaultValue?:string})=>options?.defaultValue??key})}));
const sample={static:{os:{hostname:'PRIVATE HOST'}},live:{sampledAt:1700000000000,cpu:{overallPercent:37.5},memory:{usedPercent:50,totalMB:16384,usedMB:8192},processes:[{name:'PRIVATE PROCESS'}]}} as unknown as SystemSnapshot;
afterEach(()=>{cleanup();vi.clearAllMocks();mocks.desktop.mockReturnValue(true);});
describe('local read action',()=>{
 it('does not read until the user clicks and only presents aggregate values',async()=>{
  mocks.invoke.mockResolvedValue(sample);
  render(<SystemSnapshotBlock/>);
  expect(mocks.invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Đọc thông số máy'}));
  expect(await screen.findByText('37.5%')).toBeInTheDocument();
  expect(screen.getByText('8.00 / 16.00 GiB')).toBeInTheDocument();
  expect(screen.queryByText('PRIVATE HOST')).toBeNull();
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
 });
 it('shows unavailable rather than a fake zero; unsupported surfaces never call the host',async()=>{
  mocks.invoke.mockResolvedValue(null);
  const first=render(<SystemSnapshotBlock/>);
  fireEvent.click(screen.getByRole('button',{name:'Đọc thông số máy'}));
  expect(await screen.findByText('Chưa đọc được thông số máy.')).toBeInTheDocument();
  first.unmount();mocks.invoke.mockClear();mocks.desktop.mockReturnValue(false);
  render(<SystemSnapshotBlock/>);
  expect(screen.getByRole('button',{name:'Đọc thông số máy'})).toBeDisabled();
  expect(mocks.invoke).not.toHaveBeenCalled();
 });
 it('rejects inconsistent and invalid measurements',()=>{
  expect(projectSystemMetrics(null)).toBeNull();
  expect(projectSystemMetrics({...sample,live:{...sample.live,cpu:{overallPercent:999,perCorePercent:[]}}})).toBeNull();
  expect(Object.keys(projectSystemMetrics(sample)!)).toEqual(['sampledAt','cpu','memoryPercent','totalMB','usedMB']);
 });
});
