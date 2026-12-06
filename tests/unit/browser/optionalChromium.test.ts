import {mkdtemp,mkdir,writeFile,readFile,rm,statfs} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {describe,it,expect,vi} from 'vitest';
import {createOptionalChromiumManager,CHROMIUM_EXECUTABLE} from '@process/browser/engine/optionalChromium';

describe('optional Chromium runtime',()=>{
  it('never installs on inspection; explicit install/remove/reinstall preserves profiles',async()=>{
    const root=await mkdtemp(path.join(tmpdir(),'tomny-runtime-test-'));
    try{
      const disk=await statfs(root);
      if(disk.bavail*disk.bsize<3*1024**3)throw new Error('Fixture needs 3 GiB free');
      const profile=path.join(root,'browser-profile');
      await mkdir(profile);await writeFile(path.join(profile,'bookmarks'),'keep');
      const installer=vi.fn(async(stage:string)=>{
        const target=path.join(stage,CHROMIUM_EXECUTABLE);
        await mkdir(path.dirname(target),{recursive:true});await writeFile(target,'fixture only; never launched');
      });
      const manager=createOptionalChromiumManager({dataDir:root,canInstall:()=>true,install:installer});
      expect(await manager.status()).toMatchObject({state:'missing',canInstall:true,canRemove:false});
      expect(installer).not.toHaveBeenCalled();
      await manager.install();
      expect(await manager.status()).toMatchObject({state:'present',canInstall:false,canRemove:true});
      await expect(manager.install()).rejects.toThrow('CHROMIUM_RUNTIME_ALREADY_EXISTS');
            const lease=await manager.acquire();
      expect(lease.executablePath).toBe(path.join(root,'optional-runtimes','chromium',CHROMIUM_EXECUTABLE));
      expect(await manager.status()).toMatchObject({canRemove:false});
      await expect(manager.remove()).rejects.toThrow('CHROMIUM_RUNTIME_BUSY');
      lease.release();lease.release();
      await manager.remove();
      expect(await manager.status()).toMatchObject({state:'missing',canInstall:true,canRemove:false});
      expect(await readFile(path.join(profile,'bookmarks'),'utf8')).toBe('keep');
      await manager.install();
      expect(installer).toHaveBeenCalledTimes(2);
      expect(await manager.status()).toMatchObject({state:'present'});
    }finally{await rm(root,{recursive:true,force:true});}
  });
  it('blocks release downloads and does not remove an unowned directory',async()=>{
    const root=await mkdtemp(path.join(tmpdir(),'tomny-runtime-denied-'));
    try{
      const dir=path.join(root,'optional-runtimes','chromium');
      await mkdir(dir,{recursive:true});await writeFile(path.join(dir,'personal'),'keep');
      const installer=vi.fn(async():Promise<void>=>{});
      const manager=createOptionalChromiumManager({dataDir:root,canInstall:()=>false,install:installer});
      expect(await manager.status()).toMatchObject({state:'error',canInstall:false,canRemove:false});
      await expect(manager.install()).rejects.toThrow('CHROMIUM_RUNTIME_RELEASE_UNAVAILABLE');
      await expect(manager.remove()).rejects.toThrow('CHROMIUM_RUNTIME_NOT_OWNED');
      expect(installer).not.toHaveBeenCalled();
      expect(await readFile(path.join(dir,'personal'),'utf8')).toBe('keep');
    }finally{await rm(root,{recursive:true,force:true});}
  });
});
