import React from 'react';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
const cfg=vi.hoisted(()=>({refresh:vi.fn(),set:vi.fn(),whenReady:vi.fn(),setLocal:vi.fn()}));
vi.mock('@/common/config/configService',()=>({configService:cfg}));
vi.mock('react-i18next',()=>({useTranslation:()=>({i18n:{language:'en'}})}));
import LocalInferenceSettings from '@/renderer/pages/settings/components/LocalInferenceSettings';
import {LOCAL_INFERENCE_KEY,DEFAULT_LOCAL_INFERENCE} from '@/common/config/localInference';
describe('direct local inference settings',()=>{
 beforeEach(()=>{vi.resetAllMocks();cfg.whenReady.mockResolvedValue(undefined);cfg.refresh.mockResolvedValue(undefined);cfg.set.mockResolvedValue(undefined);});
 afterEach(cleanup);
 it('validates, saves and reads back all options',async()=>{
  render(<LocalInferenceSettings/>);
  const temp=screen.getByLabelText('Temperature');
  await waitFor(()=>expect(temp).not.toBeDisabled());
  const save=screen.getByRole('button',{name:'Save local inference'});
  fireEvent.change(temp,{target:{value:'3'}});expect(save).toBeDisabled();
  fireEvent.change(temp,{target:{value:'0.4'}});
  fireEvent.change(screen.getByLabelText('Top-P'),{target:{value:'0.8'}});
  fireEvent.change(screen.getByLabelText('Input size limit (bytes)'),{target:{value:'8192'}});
     fireEvent.change(screen.getByLabelText('Context input limit (tokens)'),{target:{value:'2048'}});
   fireEvent.change(screen.getByLabelText('Fallback local model ID'),{target:{value:'qwen-local:7b'}});
  const expected={temperature:.4,topP:.8,maxInputBytes:8192,maxContextTokens:2048,fallbackModel:'qwen-local:7b'};
  cfg.set.mockImplementationOnce(async()=>{cfg.refresh.mockResolvedValue(expected);});
  fireEvent.click(save);
  await waitFor(()=>expect(cfg.set).toHaveBeenCalledWith(LOCAL_INFERENCE_KEY,expected));
  await waitFor(()=>expect(temp).not.toBeDisabled());expect(save).toBeDisabled();
 });
 it('does not claim success when a write fails',async()=>{
  cfg.set.mockRejectedValueOnce(Error('fixture'));
  cfg.refresh.mockResolvedValue(DEFAULT_LOCAL_INFERENCE);
  render(<LocalInferenceSettings/>);
  const temp=screen.getByLabelText('Temperature');await waitFor(()=>expect(temp).not.toBeDisabled());
  fireEvent.change(temp,{target:{value:'0.4'}});
  fireEvent.click(screen.getByRole('button',{name:'Save local inference'}));
  await screen.findByRole('alert');expect(temp).toHaveValue(null);
 });
});
