import axios from 'axios';
import * as SecureStore from 'expo-secure-store';
import {prepareAction,readPendingAction,submitPreparedAction,actionPayload,saveHeadlessDraft,readHeadlessDraft,clearHeadlessDraft,type OfflineAction} from '../../src/services/hubOutbox';
import {uploadHubFile,readPendingUpload} from '../../src/services/hubFiles';

const id='11111111-1111-4111-8111-111111111111',objectId='22222222-2222-4222-8222-222222222222';
const scope='test_owner_a',other='test_owner_b';
const store=new Map<string,string>();
const write=jest.spyOn(SecureStore,'setItemAsync'),read=jest.spyOn(SecureStore,'getItemAsync'),remove=jest.spyOn(SecureStore,'deleteItemAsync');
const post=jest.spyOn(axios,'post');
const prior=process.env.EXPO_PUBLIC_TOMNY_HUB_URL;
beforeEach(()=>{
  process.env.EXPO_PUBLIC_TOMNY_HUB_URL='https://cloud.example.com';store.clear();post.mockReset();
  write.mockReset().mockImplementation(async(k,v)=>{store.set(k,v);});
  read.mockReset().mockImplementation(async k=>store.get(k)??null);
  remove.mockReset().mockImplementation(async k=>{store.delete(k);});
});
afterAll(()=>{
  for(const m of [write,read,remove,post])m.mockRestore();
  if(prior===undefined)delete process.env.EXPO_PUBLIC_TOMNY_HUB_URL;else process.env.EXPO_PUBLIC_TOMNY_HUB_URL=prior;
});
describe('owner-scoped durable action outbox',()=>{
  const actions:OfflineAction[]=[
    {kind:'text',prompt:'draft',context:[]},
    {kind:'reminder',prompt:'reminder',dueAt:'2026-12-08T00:00:00Z'},
    {kind:'workflow',title:'test',prompts:['a','b','c']},
    {kind:'assignment',deviceId:objectId,title:'work'}
  ];
  it.each(actions)('preserves $kind payload and request ID after lost response',async action=>{
    const p=await prepareAction(scope,action,id);
    expect(post).not.toHaveBeenCalled();
    post.mockRejectedValueOnce(Error('network')).mockResolvedValueOnce({data:{id:objectId}});
    await expect(submitPreparedAction(scope,'fake',id)).rejects.toThrow();
    expect(await readPendingAction(scope)).toEqual({...p,attempted:true});
    expect(await readPendingAction(other)).toBeNull();
    await submitPreparedAction(scope,'fake',id);
    expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
    expect(post.mock.calls[0][0]).toBe('https://cloud.example.com'+actionPayload(p).path);
    expect(await readPendingAction(scope)).toBeNull();
  });
    it('blocks duplicate request IDs and unknown retries',async()=>{
    await prepareAction(scope,actions[0],id);
    await expect(prepareAction(scope,actions[1],id)).rejects.toThrow('already queued');
    await expect(submitPreparedAction(scope,'fake',objectId)).rejects.toThrow('does not match');
    expect(post).not.toHaveBeenCalled();
  });
  it('coalesces simultaneous retries',async()=>{
    await prepareAction(scope,actions[2],id);
    post.mockResolvedValueOnce({data:{id:objectId}});
    await Promise.all([submitPreparedAction(scope,'fake',id),submitPreparedAction(scope,'fake',id)]);
    expect(post).toHaveBeenCalledTimes(1);
  });
  it('fails closed if secure persistence fails or receipt is invalid',async()=>{
    write.mockRejectedValueOnce(Error('storage failed'));
    await expect(prepareAction(scope,actions[0],id)).rejects.toThrow();
    expect(post).not.toHaveBeenCalled();
    await prepareAction(scope,actions[0],id);
    post.mockResolvedValueOnce({data:{id:'bad'}});
    await expect(submitPreparedAction(scope,'fake',id)).rejects.toThrow('receipt');
    expect(await readPendingAction(scope)).not.toBeNull();
  });
  it('keeps offline drafts separate across accounts and clears on demand',async()=>{
    await saveHeadlessDraft(scope,'offline draft');
    expect(await readHeadlessDraft(scope)).toBe('offline draft');
    expect(await readHeadlessDraft(other)).toBeNull();
    expect(post).not.toHaveBeenCalled();
    await clearHeadlessDraft(scope);expect(await readHeadlessDraft(scope)).toBeNull();
  });
});
describe('durable native upload',()=>{
  const file={name:'notes.txt',bytes:new Uint8Array([1,2,3])},sha256='a'.repeat(64);
  const pending={id:objectId,name:file.name,size:3,sha256,state:'pending' as const};
  const ready={...pending,state:'ready' as const};
  const hash=jest.fn(),reserve=jest.fn(),put=jest.fn(),nextId=jest.fn();
  const port={hash,reserve,put,id:nextId};
  beforeEach(()=>{hash.mockReset().mockResolvedValue(sha256);reserve.mockReset().mockResolvedValue(pending);put.mockReset().mockResolvedValue(ready);nextId.mockReset().mockReturnValue(id);});
  it('reserves before sending and clears only after ready receipt',async()=>{
    expect(await uploadHubFile(scope,'fake',file,port)).toEqual(ready);
    expect(reserve).toHaveBeenCalledWith({requestId:id,name:'notes.txt',size:3,sha256});
    expect(put).toHaveBeenCalledWith(objectId,file.bytes);
    expect(await readPendingUpload(scope)).toBeNull();
  });
  it('retains metadata on lost reserve response and reuses original ID',async()=>{
    reserve.mockRejectedValueOnce(Error('lost'));
    await expect(uploadHubFile(scope,'fake',file,port)).rejects.toThrow();
    expect((await readPendingUpload(scope))?.requestId).toBe(id);
    expect(await readPendingUpload(other)).toBeNull();
    nextId.mockReturnValue(objectId);
    await uploadHubFile(scope,'fake',file,port);
    expect(reserve.mock.calls[0]).toEqual(reserve.mock.calls[1]);
  });
  it('rejects different content while pending and skips PUT if already ready',async()=>{
    put.mockRejectedValueOnce(Error('lost'));
    await expect(uploadHubFile(scope,'fake',file,port)).rejects.toThrow();
    hash.mockResolvedValueOnce('b'.repeat(64));
    await expect(uploadHubFile(scope,'fake',file,port)).rejects.toThrow('same file');
    reserve.mockResolvedValueOnce(ready);
    await uploadHubFile(scope,'fake',file,port);
    expect(put).toHaveBeenCalledTimes(1);
  });
  it('rejects invalid size or mismatched receipt',async()=>{
    await expect(uploadHubFile(scope,'fake',{...file,bytes:new Uint8Array()},port)).rejects.toThrow('16 MiB');
    expect(reserve).not.toHaveBeenCalled();
    reserve.mockResolvedValueOnce({...pending,size:4});
    await expect(uploadHubFile(scope,'fake',file,port)).rejects.toThrow('receipt');
    expect(put).not.toHaveBeenCalled();
    expect(await readPendingUpload(scope)).not.toBeNull();
  });
  it('does not reserve or send if secure persistence fails',async()=>{
    write.mockRejectedValueOnce(Error('storage failed'));
    await expect(uploadHubFile(scope,'fake',file,port)).rejects.toThrow();
    expect(reserve).not.toHaveBeenCalled();expect(put).not.toHaveBeenCalled();
  });
});
