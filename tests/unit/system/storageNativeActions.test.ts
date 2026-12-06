import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock=vi.hoisted(()=>({confirm:vi.fn(),exec:vi.fn(),audit:vi.fn(),inventory:vi.fn(),resolve:vi.fn(),scan:vi.fn(),invalidate:vi.fn(),trash:vi.fn()}));
vi.mock('electron',()=>({app:{getLocale:()=> 'en',getPath:()=> 'mock'},dialog:{showMessageBox:mock.confirm},shell:{trashItem:mock.trash}}));
vi.mock('node:child_process',()=>({execFile:mock.exec}));
vi.mock('node:fs/promises',()=>({appendFile:mock.audit,lstat:vi.fn(),realpath:vi.fn(),readdir:vi.fn()}));
vi.mock('@process/system/hostStorageInventory',()=>({getHostStorageInventory:mock.inventory,resolveNativeApp:mock.resolve,invalidateHostStorage:mock.invalidate}));
vi.mock('@process/system/storageAnalysis',()=>({analyzeStorageFolder:mock.scan}));
import { requestAppUninstall, requestDiskAnalysis, requestEmptyRecycleBin } from '@process/system/storageNativeActions';
const id='a'.repeat(64);
const entry={name:'Example editor',version:'1',identity:'registry-key',productCode:'{12345678-1234-1234-1234-123456789ABC}',location:'C:\\Apps\\Example',kind:'desktop'};
describe.skipIf(process.platform!=='win32')('native storage safeguards',()=>{
  beforeEach(()=>{
    vi.resetAllMocks();
    mock.inventory.mockResolvedValue({disks:[{mount:'C:',totalBytes:1000,freeBytes:400}],apps:[{id,name:entry.name,canUninstall:true}]});
    mock.resolve.mockReturnValue(entry);
    mock.confirm.mockResolvedValue({response:1});
    mock.audit.mockResolvedValue(undefined);
    mock.scan.mockResolvedValue({bytes:100,partial:true,categories:[],folders:[{name:'private',bytes:100}]});
  });
  it('rejects arbitrary paths and non-inventory app IDs',async()=>{
    expect(await requestEmptyRecycleBin('C:\\Users')).toEqual({state:'unsupported'});
    expect(await requestAppUninstall('anything')).toEqual({state:'unsupported'});
    expect(mock.confirm).not.toHaveBeenCalled(); expect(mock.exec).not.toHaveBeenCalled();
  });
  it('never runs uninstall or recycle-bin deletion after cancellation',async()=>{
    expect(await requestAppUninstall(id)).toEqual({state:'cancelled'});
    expect(await requestEmptyRecycleBin('C:')).toEqual({state:'cancelled'});
    expect(mock.exec).not.toHaveBeenCalled(); expect(mock.audit).not.toHaveBeenCalled();
  });
  it('revalidates identity before uninstall',async()=>{
    mock.confirm.mockResolvedValue({response:0});
    mock.resolve.mockReturnValueOnce(entry).mockReturnValueOnce({...entry,version:'2'});
    expect(await requestAppUninstall(id)).toEqual({state:'changed'});
    expect(mock.exec).not.toHaveBeenCalled();
  });
  it('requires native consent for agent disk scans and returns aggregate data only',async()=>{
    expect(await requestDiskAnalysis('C:',true)).toBeNull();
    expect(mock.scan).not.toHaveBeenCalled();
    mock.confirm.mockResolvedValue({response:0});
    expect(await requestDiskAnalysis('C:',true)).toMatchObject({scannedBytes:100,unclassifiedBytes:500,partial:true,folders:[]});
  });
  it('fails closed when audit fails before irreversible action',async()=>{
    mock.confirm.mockResolvedValue({response:0});
    mock.audit.mockRejectedValue(new Error('audit unavailable'));
    await expect(requestEmptyRecycleBin('C:')).rejects.toThrow();
    expect(mock.exec).not.toHaveBeenCalled();
  });
});
