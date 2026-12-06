import React from 'react';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
const config=vi.hoisted(()=>({refresh:vi.fn(),set:vi.fn(),whenReady:vi.fn(),setLocal:vi.fn()}));
vi.mock('@/common/config/configService',()=>({configService:config}));
vi.mock('react-i18next',()=>({useTranslation:()=>({i18n:{language:'en'}})}));
import TomnyIdleTimeoutSetting from '@/renderer/pages/settings/components/TomnyIdleTimeoutSetting';
import {TOMNY_IDLE_TIMEOUT_KEY,readTomnyIdleTimeoutMs} from '@/common/config/tomnyIdleTimeout';
describe('Tomny runtime inactivity setting',()=>{
 beforeEach(()=>{vi.clearAllMocks();config.whenReady.mockResolvedValue(undefined);config.refresh.mockResolvedValue(90);config.set.mockResolvedValue(undefined);});
 afterEach(cleanup);
 it('persists the same key the runtime reads, verifies readback and rejects invalid limits',async()=>{
   render(<TomnyIdleTimeoutSetting/>);
   const input=screen.getByRole('spinbutton');
   await waitFor(()=>expect(input).not.toBeDisabled());
   expect(input).toHaveValue(90);
   fireEvent.change(input,{target:{value:'601'}});
   expect(screen.getByText('Save')).toBeDisabled();
   fireEvent.change(input,{target:{value:'240'}});
   config.set.mockImplementationOnce(async()=>{config.refresh.mockResolvedValue(240);});
   fireEvent.click(screen.getByText('Save'));
   await waitFor(()=>expect(input).toHaveValue(240));
   expect(config.set).toHaveBeenCalledWith(TOMNY_IDLE_TIMEOUT_KEY,240);
   await waitFor(()=>expect(input).not.toBeDisabled());
   expect(await readTomnyIdleTimeoutMs(()=>config.refresh(TOMNY_IDLE_TIMEOUT_KEY))).toBe(240000);
 });
 it('retains acknowledged state and reports a failed write',async()=>{
   config.set.mockRejectedValueOnce(Error('fixture'));
   render(<TomnyIdleTimeoutSetting/>);
   const input=screen.getByRole('spinbutton');
   await waitFor(()=>expect(input).not.toBeDisabled());
   fireEvent.change(input,{target:{value:'150'}});
   fireEvent.click(screen.getByText('Save'));
   await screen.findByRole('alert');
   expect(input).toHaveValue(90);
 });
 it('uses existing runtime default for absent, malformed or inaccessible data',async()=>{
   for(const v of [undefined,0,29,601,NaN,'90',30.5])expect(await readTomnyIdleTimeoutMs(async()=>v)).toBe(90000);
   expect(await readTomnyIdleTimeoutMs(async()=>{throw Error('fixture');})).toBe(90000);
   expect(await readTomnyIdleTimeoutMs(async()=>30)).toBe(30000);
   expect(await readTomnyIdleTimeoutMs(async()=>600)).toBe(600000);
 });
});