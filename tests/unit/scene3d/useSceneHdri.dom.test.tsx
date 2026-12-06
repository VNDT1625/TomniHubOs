/** @vitest-environment jsdom */
import {act,renderHook,waitFor,cleanup} from '@testing-library/react';
import {afterEach,describe,it,expect,vi} from 'vitest';
import {useSceneHdri} from '@/renderer/components/Markdown/richUi/scene3d/useSceneHdri';
import type {HdriProfile,HdriResolution,HdriResult} from '@/common/scene3d/hdriCatalog';
const {resolve,release,progress}=vi.hoisted(()=>({resolve:vi.fn(),release:vi.fn().mockResolvedValue(undefined),progress:vi.fn().mockResolvedValue(null)}));
vi.mock('@/common',()=>({ipcBridge:{sceneAsset:{hdriResolve:{invoke:resolve},hdriRelease:{invoke:release},hdriProgress:{invoke:progress}}}}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
const resultFor=(url:string):HdriResult=>({url,bytes:1701440,title:'Studio',credit:'Powered by Poly Haven',sourceUrl:'https://polyhaven.com/a/studio_small_01'});
describe('HDRI renderer lease',()=>{
 it('reuses the active lease until the profile, resolution or retry changes',async()=>{
  resolve.mockResolvedValue(resultFor('http://127.0.0.1:9000/texture'));
  const initial={profile:'studio' as HdriProfile,resolution:'1k' as HdriResolution,enabled:true,retry:0};
  const {result,rerender,unmount}=renderHook(p=>useSceneHdri(p.profile,p.resolution,p.enabled,p.retry),{initialProps:initial});
  await waitFor(()=>expect(result.current.phase).toBe('ready'));
  const first=resolve.mock.calls[0][0].requestId;
  rerender({...initial});expect(resolve).toHaveBeenCalledTimes(1);
  rerender({...initial,resolution:'2k'});
  await waitFor(()=>expect(result.current.phase).toBe('ready'));
  expect(resolve).toHaveBeenCalledTimes(2);expect(release).toHaveBeenCalledWith({requestId:first});
  const second=resolve.mock.calls[1][0].requestId;
  rerender({...initial,enabled:false});expect(result.current.phase).toBe('off');
  expect(release).toHaveBeenCalledWith({requestId:second});
  rerender({...initial,retry:1});await waitFor(()=>expect(result.current.phase).toBe('ready'));
  const third=resolve.mock.calls[2][0].requestId;
  unmount();expect(release).toHaveBeenCalledWith({requestId:third});
 });
 it('ignores completion of a released request',async()=>{
  let finish:(result:HdriResult)=>void=()=>{};
  resolve.mockImplementationOnce(()=>new Promise< HdriResult>(r=>{finish=r;})).mockResolvedValueOnce(resultFor('new-url'));
  const {result,rerender}=renderHook(({profile}:{profile:HdriProfile})=>useSceneHdri(profile,'1k',true,0),{initialProps:{profile:'studio'}});
  expect(result.current.phase).toBe('loading');const first=resolve.mock.calls[0][0].requestId;
  rerender({profile:'forest'});await waitFor(()=>expect(result.current.result?.url).toBe('new-url'));
  await act(async()=>finish(resultFor('old-url')));
  expect(result.current.result?.url).toBe('new-url');expect(release).toHaveBeenCalledWith({requestId:first});
 });
});
