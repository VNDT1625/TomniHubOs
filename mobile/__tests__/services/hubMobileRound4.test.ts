import axios from 'axios';
import * as SecureStore from 'expo-secure-store';
import {prepareAction,submitPreparedAction,readPendingAction,acknowledgeScheduleReview,ScheduleReviewRequired,saveHeadlessDraft,readHeadlessDraft,clearHeadlessDraft} from '../../src/services/hubOutbox';
import {createDraftAutosave} from '../../src/services/hubDraftAutosave';
import {uploadHubFile,readPendingUpload,downloadPersistentHubFile,readPendingDownload,discardPendingDownload,cleanupOrphanUpload} from '../../src/services/hubFiles';
import {createHubTapQueue,hubPushTap,isHubNotice} from '../../src/services/hubPush';
const id='11111111-1111-4111-8111-111111111111',objectId='22222222-2222-4222-8222-222222222222';
const scope='test_owner_a',other='test_owner_b',sha='a'.repeat(64);
const values=new Map<string,string>(),write=jest.spyOn(SecureStore,'setItemAsync'),read=jest.spyOn(SecureStore,'getItemAsync'),del=jest.spyOn(SecureStore,'deleteItemAsync');
const post=jest.spyOn(axios,'post'),get=jest.spyOn(axios,'get');
const prior=process.env.EXPO_PUBLIC_TOMNY_HUB_URL;
beforeEach(()=>{
  values.clear();process.env.EXPO_PUBLIC_TOMNY_HUB_URL='https://cloud.example.com';
  write.mockReset().mockImplementation(async(k,v)=>{values.set(k,v);});
  read.mockReset().mockImplementation(async k=>values.get(k)??null);
  del.mockReset().mockImplementation(async k=>{values.delete(k);});
  post.mockReset();get.mockReset();
});
afterAll(()=>{for(const m of [write,read,del,post,get])m.mockRestore();if(prior===undefined)delete process.env.EXPO_PUBLIC_TOMNY_HUB_URL;else process.env.EXPO_PUBLIC_TOMNY_HUB_URL=prior;});
describe('recurring schedule retry safety',()=>{
  const schedule={kind:'schedule' as const,message:'daily',intervalMinutes:1440,nextAt:'2026-12-08T00:00:00Z'};
  it('persists the original ID and sends it in body and header',async()=>{
    await prepareAction(scope,schedule,id);post.mockResolvedValueOnce({data:{id:objectId}});
    await submitPreparedAction(scope,'fake',id);
    expect(post.mock.calls[0]).toEqual(['https://cloud.example.com/v1/schedules',{requestId:id,message:'daily',intervalMinutes:1440,nextAt:schedule.nextAt},{headers:{Authorization:'Bearer fake','Idempotency-Key':id},timeout:15000}]);
    expect(await readPendingAction(scope)).toBeNull();
  });
    it('preserves an uncertain schedule across retries and isolates owners',async()=>{
    await prepareAction(scope,schedule,id);post.mockRejectedValueOnce(Error('lost')).mockRejectedValueOnce(Error('lost again'));
    await expect(submitPreparedAction(scope,'fake',id)).rejects.toThrow();
    expect((await readPendingAction(scope))?.attempted).toBe(true);
    await expect(submitPreparedAction(scope,'fake',id)).rejects.toThrow();
    expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);expect(await readPendingAction(other)).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });
  it('reuses the exact request under the current keyed Cloud contract',async()=>{
    await prepareAction(scope,schedule,id);post.mockRejectedValueOnce(Error('lost')).mockResolvedValueOnce({data:{id:objectId}});
        await expect(submitPreparedAction(scope,'fake',id)).rejects.toThrow();

    await submitPreparedAction(scope,'fake',id);
    expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
  });
  it('does not send when persisting attempt marker fails',async()=>{
    await prepareAction(scope,schedule,id);write.mockRejectedValueOnce(Error('storage'));
    await expect(submitPreparedAction(scope,'fake',id)).rejects.toThrow();expect(post).not.toHaveBeenCalled();
  });
});
describe('automatic secure drafts',()=>{
  it('coalesces fast edits and flushes the newest value',async()=>{
    let release:()=>void=()=>{};
    const persist=jest.fn().mockImplementationOnce(()=>new Promise<void>(resolve=>{release=resolve;})).mockResolvedValue(undefined);
    const saver=createDraftAutosave(persist);
    const a=saver.save(scope,'a'),b=saver.save(scope,'ab'),c=saver.save(scope,'abc');
    release();await Promise.all([a,b,c,saver.flush(scope)]);
    expect(persist.mock.calls).toEqual([[scope,'a'],[scope,'abc']]);
  });
  it('stores Unicode drafts in bounded chunks and isolates owners',async()=>{
    const prompt='😀漢'.repeat(1300);
    await saveHeadlessDraft(scope,prompt);
    expect(await readHeadlessDraft(scope)).toBe(prompt);expect(await readHeadlessDraft(other)).toBeNull();
    expect(write.mock.calls.every(([,v])=>v.length<=480)).toBe(true);
    await saveHeadlessDraft(scope,'');expect(await readHeadlessDraft(scope)).toBeNull();
  });
  it('keeps last committed draft when a new write fails',async()=>{
    await saveHeadlessDraft(scope,'old');
    write.mockRejectedValueOnce(Error('failed'));
    await expect(saveHeadlessDraft(scope,'new')).rejects.toThrow();
    expect(await readHeadlessDraft(scope)).toBe('old');
    await clearHeadlessDraft(scope);expect(await readHeadlessDraft(scope)).toBeNull();
  });
});
describe('transfer recovery after app close',()=>{
  const file={name:'test.txt',bytes:new Uint8Array([1,2,3])};
  const pending={id:objectId,name:file.name,size:3,sha256:sha,state:'pending' as const};
  const ready={...pending,state:'ready' as const};
  const files=new Map<string,Uint8Array>();
  const port={id:()=>id,hash:jest.fn(),reserve:jest.fn(),put:jest.fn(),stage:jest.fn(),readStage:jest.fn(),removeStage:jest.fn()};
  beforeEach(()=>{
    files.clear();port.hash.mockReset().mockResolvedValue(sha);port.reserve.mockReset().mockResolvedValue(pending);
    port.put.mockReset().mockResolvedValue(ready);
    port.stage.mockReset().mockImplementation(async(k,v)=>{files.set(k,v);});
    port.readStage.mockReset().mockImplementation(async k=>files.get(k)??null);
    port.removeStage.mockReset().mockImplementation(async k=>{files.delete(k);});
  });
  it('resumes without selecting file again after interrupted upload',async()=>{
    port.put.mockRejectedValueOnce(Error('lost'));
    await expect(uploadHubFile(scope,'fake',file,port)).rejects.toThrow();
    expect(files.has(scope)).toBe(true);expect(await readPendingUpload(scope)).not.toBeNull();
    expect(await readPendingUpload(other)).toBeNull();
    expect(await uploadHubFile(scope,'fake',undefined,port)).toEqual(ready);
    expect(port.reserve.mock.calls[0]).toEqual(port.reserve.mock.calls[1]);
    expect(port.put.mock.calls[1]).toEqual([objectId,file.bytes]);expect(files.has(scope)).toBe(false);
  });
    it('cleans only orphan staged data, never a pending upload',async()=>{
    await cleanupOrphanUpload(scope,port.removeStage);
    expect(port.removeStage).toHaveBeenCalledWith(scope);
    port.removeStage.mockClear();
    port.put.mockRejectedValueOnce(Error('lost'));
    await expect(uploadHubFile(scope,'fake',file,port)).rejects.toThrow();
    await cleanupOrphanUpload(scope,port.removeStage);
    expect(port.removeStage).not.toHaveBeenCalled();
  });
  it('rejects corrupted staged bytes before any retry',async()=>{
    port.put.mockRejectedValueOnce(Error('lost'));
    await expect(uploadHubFile(scope,'fake',file,port)).rejects.toThrow();
    port.hash.mockResolvedValueOnce('b'.repeat(64));
    await expect(uploadHubFile(scope,'fake',undefined,port)).rejects.toThrow('same file');
    expect(port.reserve).toHaveBeenCalledTimes(1);
  });
  it('refuses to send when durable byte verification fails',async()=>{
    port.readStage.mockResolvedValueOnce(null);
    await expect(uploadHubFile(scope,'fake',file,port)).rejects.toThrow('not saved');
    expect(port.reserve).not.toHaveBeenCalled();
  });
  it('persists pending download on network failure and retries whole file',async()=>{
    const io={get:jest.fn().mockRejectedValueOnce(Error('lost')).mockResolvedValue(file.bytes.buffer),hash:jest.fn().mockResolvedValue(sha),save:jest.fn().mockResolvedValue(undefined)};
    await expect(downloadPersistentHubFile(scope,'fake',ready,io)).rejects.toThrow();
    expect(await readPendingDownload(scope)).toEqual(ready);expect(await readPendingDownload(other)).toBeNull();
    await downloadPersistentHubFile(scope,'fake',(await readPendingDownload(scope))!,io);
    expect(io.get.mock.calls[0]).toEqual(io.get.mock.calls[1]);expect(io.save).toHaveBeenCalledTimes(1);
    expect(await readPendingDownload(scope)).toBeNull();
  });
    it('rejects invalid persisted file metadata before network',async()=>{
    const io={get:jest.fn(),hash:jest.fn(),save:jest.fn()};
    await expect(downloadPersistentHubFile(scope,'fake',{...ready,name:null as never},io)).rejects.toThrow('Invalid file metadata');
    expect(io.get).not.toHaveBeenCalled();
  });
    it('resumes a staged partial through the persistent download entry point',async()=>{
    let partial:Uint8Array|null=null;
    const range={read:jest.fn(async()=>partial),write:jest.fn(async b=>{partial=b;}),clear:jest.fn(async()=>{partial=null;}),hash:jest.fn().mockResolvedValue(sha),get:jest.fn().mockRejectedValueOnce(Error('lost')).mockResolvedValueOnce({status:206,etag:'"'+sha+'"',range:'bytes 1-2/3',bytes:new Uint8Array([2,3])})};
    const io={get:jest.fn(),hash:jest.fn(),save:jest.fn().mockResolvedValue(undefined),range:jest.fn().mockResolvedValue(range)};
    await expect(downloadPersistentHubFile(scope,'fake',ready,io)).rejects.toThrow('lost');
    expect(await readPendingDownload(scope)).toEqual(ready);
    partial=new Uint8Array([1]);
    await downloadPersistentHubFile(scope,'fake',ready,io);
    expect(range.get.mock.calls[1]).toEqual([1,2,'"'+sha+'"']);
    expect(io.get).not.toHaveBeenCalled();expect(io.save.mock.calls[0][1]).toEqual(file.bytes);
    expect(range.clear).toHaveBeenCalled();expect(await readPendingDownload(scope)).toBeNull();
  });
  it('keeps pending metadata when staged-byte cleanup fails',async()=>{
    const io={get:jest.fn().mockRejectedValueOnce(Error('lost')),hash:jest.fn(),save:jest.fn()};
    await expect(downloadPersistentHubFile(scope,'fake',ready,io)).rejects.toThrow();
    await expect(discardPendingDownload(scope,async()=>{throw Error('cleanup failed');})).rejects.toThrow('cleanup failed');
    expect(await readPendingDownload(scope)).toEqual(ready);
  });
  it('can cancel a saved download without sending a request',async()=>{
    const io={get:jest.fn().mockRejectedValueOnce(Error('lost')),hash:jest.fn(),save:jest.fn()};
    await expect(downloadPersistentHubFile(scope,'fake',ready,io)).rejects.toThrow();
    const cleanup=jest.fn().mockResolvedValue(undefined);
    await discardPendingDownload(scope,cleanup);expect(cleanup).toHaveBeenCalledWith(scope,ready);expect(await readPendingDownload(scope)).toBeNull();
  });
});
describe('notification lifecycle',()=>{
  const response=(identifier:string)=>({actionIdentifier:'default',notification:{request:{identifier,content:{title:'Tomny Cloud',body:'You have a new Cloud notification.'}}}});
  it('queues cold and foreground events and deduplicates repeated native responses',()=>{
    const q=createHubTapQueue();
    expect(q.receive(response('cold'),'default')).toBe(true);
    expect(q.receive(response('cold'),'default')).toBe(false);
    expect(q.receive(response('warm'),'default')).toBe(true);
    expect(q.peek()).toBe('cold');expect(q.acknowledge('warm')).toBe('cold');
    expect(q.acknowledge('cold')).toBe('warm');expect(q.acknowledge('warm')).toBeNull();
  });
  it('rejects malformed and non-Cloud notification payloads',()=>{
    expect(hubPushTap({actionIdentifier:'default'} as never,'default')).toBeNull();
    expect(isHubNotice({title:'Tomny Cloud',body:'arbitrary link'})).toBe(false);
    expect(isHubNotice(response('ok').notification.request.content)).toBe(true);
  });
});
