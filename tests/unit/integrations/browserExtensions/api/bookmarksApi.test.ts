import {describe,it,expect} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createBookmarksPort} from '@process/integrations/browserExtensions/wiring/bookmarksPort';
import {call,ID_A,ID_B,manifestOf,shimWith,workerOf} from './shimFixture';
import {eventsOf} from './portsFixture';
describe('profile bookmarks',()=>{
  it('persists shared approved bookmarks, preserves hierarchy, and denies unauthorized reads',async()=>{
    const root=await mkdtemp(path.join(tmpdir(),'tomny-bookmarks-'));
    try{
      const file=path.join(root,'bookmarks.json');
      const port=createBookmarksPort(file);
      const shim=shimWith({[ID_A]:manifestOf({permissions:['bookmarks']}),[ID_B]:manifestOf({permissions:['storage']})},{ports:{bookmarks:port}});
      const run=(method:string,...args:unknown[])=>call(shim,workerOf(ID_A),'bookmarks.'+method,...args);
      const events=eventsOf(shim);
      expect(await call(shim,workerOf(ID_B),'bookmarks.getTree')).toMatchObject({code:'PERMISSION_DENIED'});
      const folder=await run('create',{title:'Folder'});
      expect(folder.ok).toBe(true);
      if(!folder.ok)throw new Error('folder failed');
      const parentId=(folder.value as {id:string}).id;
      const result=await run('create',{parentId,title:'Example',url:'https://example.com/'});
      expect(result.ok).toBe(true);
      if(!result.ok)throw new Error('bookmark failed');
      const id=(result.value as {id:string}).id;
      expect(await run('create',{title:'bad',url:'javascript:alert(1)'})).toMatchObject({code:'INVALID_ARGUMENTS'});
      expect(await run('remove',parentId)).toMatchObject({code:'REJECTED'});
      expect(await run('update',id,{title:'Changed'})).toMatchObject({ok:true,value:{title:'Changed'}});
      expect(await createBookmarksPort(file).read()).toMatchObject([{id:parentId},{id,parentId,title:'Changed'}]);
      expect(await run('search','changed')).toMatchObject({ok:true,value:[{id}]});
      expect(events.filter(event=>event.name==='bookmarks.onCreated')).toHaveLength(2);
      expect(await run('remove',id)).toMatchObject({ok:true});
      expect(await run('remove',parentId)).toMatchObject({ok:true});
      expect(await port.read()).toEqual([]);
      expect(await run('remove','1')).toMatchObject({code:'REJECTED'});
    }finally{await rm(root,{recursive:true,force:true});}
  });
});
