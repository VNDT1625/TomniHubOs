import {beforeEach,describe,expect,it,vi} from 'vitest';
const mock=vi.hoisted(()=>({get:vi.fn(),set:vi.fn(),installed:vi.fn(),setup:vi.fn(),start:vi.fn(),running:false,confirm:vi.fn()}));
vi.mock('electron',()=>({app:{getPath:()=>'/app-data'},dialog:{showMessageBox:mock.confirm}}));
vi.mock('@process/utils/initStorage',()=>({ProcessConfig:{get:mock.get,set:mock.set}}));
vi.mock('@process/services/security/layaSidecarClient',()=>({getSharedLayaSidecarClient:()=>({ready:mock.running})}));
vi.mock('@process/system/optionalAiPaths',()=>({optionalAiInstalled:mock.installed}));
vi.mock('@process/system/optionalAiSetup',()=>({optionalAiSetupStatus:mock.setup,startOptionalAiSetup:mock.start}));
import {automaticDecisionModelEnabled,getDecisionModelStatus,handleDecisionModel} from '@process/system/automaticDecisionModel';
beforeEach(()=>{
  vi.resetAllMocks();mock.get.mockResolvedValue(undefined);mock.installed.mockReturnValue(false);mock.setup.mockReturnValue({active:null,failed:null});mock.running=false;
});
describe('automatic decision model',()=>{
  it('defaults to None without an actual installation and never starts on status read',async()=>{
    expect(await getDecisionModelStatus()).toMatchObject({selected:'none',installed:false});
    expect(await automaticDecisionModelEnabled()).toBe(false);
    expect(mock.start).not.toHaveBeenCalled();
    await expect(handleDecisionModel({action:'select',model:'laya'})).rejects.toThrow('LAYA_NOT_INSTALLED');
  });
  it('defaults to Laya when installed and preserves explicit None',async()=>{
    mock.installed.mockReturnValue(true);
    expect(await automaticDecisionModelEnabled()).toBe(true);
    mock.set.mockImplementation(async (_key,value)=>{mock.get.mockResolvedValue(value);});
    expect(await handleDecisionModel({action:'select',model:'none'})).toMatchObject({selected:'none',installed:true});
    expect(await automaticDecisionModelEnabled()).toBe(false);
    expect(await handleDecisionModel({action:'select',model:'laya'})).toMatchObject({selected:'laya'});
  });
  it('never invents a connected JEV or accepts an unknown selection',async()=>{
    mock.installed.mockReturnValue(true);
    mock.get.mockResolvedValue('jev');
    expect(await automaticDecisionModelEnabled()).toBe(false);
    await expect(handleDecisionModel({action:'select',model:'jev' as never})).rejects.toThrow('DECISION_MODEL_INVALID');
  });
  it('starts installation only after explicit approval',async()=>{
    mock.confirm.mockResolvedValue({response:0});
    await handleDecisionModel({action:'install'});
    expect(mock.start).not.toHaveBeenCalled();
    mock.confirm.mockResolvedValue({response:1});
    await handleDecisionModel({action:'install'});
    expect(mock.start).toHaveBeenCalledWith('laya');
  });
});
