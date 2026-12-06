import {beforeEach,describe,expect,it,vi} from 'vitest';
const h=vi.hoisted(()=>({quit:vi.fn(),exit:vi.fn(),relaunch:vi.fn(),prompt:vi.fn(),error:vi.fn(),directory:vi.fn(),mark:vi.fn()}));
vi.mock('electron',()=>({app:{isPackaged:false,getLocale:()=> 'en-US',quit:h.quit,exit:h.exit,relaunch:h.relaunch},dialog:{showMessageBox:h.prompt,showErrorBox:h.error}}));
vi.mock('@process/startup/devSupervisorSignal',()=>({devSupervisorDirectory:h.directory,markDevSupervisorStop:h.mark}));
import {requestUserQuit,requestAppRestart,requestAppExit,completeAppTermination,__resetAppTerminationForTests} from '@process/startup/appTermination';
describe('supervised termination',()=>{
 beforeEach(()=>{vi.resetAllMocks();__resetAppTerminationForTests();h.directory.mockReturnValue('fixture');h.mark.mockReturnValue(true);});
 it('requires explicit local confirmation, deduplicates dialog, and preserves intentional stop',async()=>{
  h.prompt.mockResolvedValueOnce({response:0}).mockResolvedValueOnce({response:1});
  const a=requestUserQuit();expect(requestUserQuit()).toBe(a);await a;
  expect(h.mark).not.toHaveBeenCalled();expect(h.quit).not.toHaveBeenCalled();
  await requestUserQuit();expect(h.mark).toHaveBeenCalledTimes(1);expect(h.quit).toHaveBeenCalledTimes(1);
  completeAppTermination();expect(h.exit).toHaveBeenCalledWith(0);expect(h.relaunch).not.toHaveBeenCalled();
 });
 it('refuses to stop when the supervisor cannot record confirmation',async()=>{
  h.prompt.mockResolvedValue({response:1});h.mark.mockReturnValue(false);
  await requestUserQuit();expect(h.error).toHaveBeenCalledOnce();expect(h.quit).not.toHaveBeenCalled();
 });
 it('leaves an ordinary exit unmarked and gives supervised restart to the parent',()=>{
  requestAppExit(1);completeAppTermination();expect(h.mark).not.toHaveBeenCalled();expect(h.exit).toHaveBeenCalledWith(1);
  __resetAppTerminationForTests();h.exit.mockClear();
  requestAppRestart();completeAppTermination();expect(h.exit).toHaveBeenCalledWith(0);expect(h.relaunch).not.toHaveBeenCalled();
 });
 it('keeps native relaunch when not supervised',()=>{
  h.directory.mockReturnValue(undefined);
  requestAppRestart();completeAppTermination();expect(h.relaunch).toHaveBeenCalledTimes(1);
 });
});