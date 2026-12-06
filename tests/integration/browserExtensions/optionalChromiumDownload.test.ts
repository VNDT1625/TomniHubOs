import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {describe,it,expect,vi} from 'vitest';
const appState=vi.hoisted(()=>({dir:'',packaged:false}));
vi.mock('electron',()=>({app:{get isPackaged(){return appState.packaged;},getPath:()=>appState.dir},dialog:{showMessageBox:async()=>({response:0})}}));
import {chromium} from 'playwright';
import {acquireOptionalChromium,changeOptionalChromium,optionalChromiumStatus} from '@process/browser/engine/optionalChromiumService';
import {CHROMIUM_EXECUTABLE} from '@process/browser/engine/optionalChromium';
import {stat} from 'node:fs/promises';

describe.skipIf(process.env.TOMNY_LIVE_OPTIONAL_CHROMIUM!=='1'||process.platform!=='win32'||process.arch!=='x64')('optional Chromium download (development only)',()=>{
  it('downloads the pinned runtime on explicit confirmation and removes only its binaries',async()=>{
    const root=await mkdtemp(path.join(tmpdir(),'tomny-optional-chromium-live-'));
    appState.dir=root;
    try{
      const profile=path.join(root,'browser-profile');
      await mkdir(profile);await writeFile(path.join(profile,'fixture.txt'),'preserve');
      expect(await optionalChromiumStatus()).toMatchObject({state:'missing',canInstall:true});
      await changeOptionalChromium('install');
      expect(await optionalChromiumStatus()).toMatchObject({state:'present',canRemove:true});
      expect((await stat(path.join(root,'optional-runtimes','chromium',CHROMIUM_EXECUTABLE))).size).toBeGreaterThan(1024**2);
            const lease=await acquireOptionalChromium();
      try{
        expect(await optionalChromiumStatus()).toMatchObject({canRemove:false});
        await expect(changeOptionalChromium('remove')).rejects.toThrow('CHROMIUM_RUNTIME_ACTION_UNAVAILABLE');
        const browser=await chromium.launchPersistentContext(path.join(root,'runtime-fixture-profile'),{executablePath:lease.executablePath,channel:'chromium',headless:true,chromiumSandbox:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
        try{const page=await browser.newPage();await page.setContent('<title>Managed runtime</title>');expect(await page.title()).toBe('Managed runtime');}
        finally{await browser.close();}
      }finally{lease.release();}
      await changeOptionalChromium('remove');
      expect(await optionalChromiumStatus()).toMatchObject({state:'missing',canInstall:true});
      expect(await readFile(path.join(profile,'fixture.txt'),'utf8')).toBe('preserve');
            await changeOptionalChromium('install');
      expect(await optionalChromiumStatus()).toMatchObject({state:'present',canRemove:true});
      await changeOptionalChromium('remove');
      expect(await optionalChromiumStatus()).toMatchObject({state:'missing'});
      expect(await readFile(path.join(profile,'fixture.txt'),'utf8')).toBe('preserve');
      appState.packaged=true;
      expect(await optionalChromiumStatus()).toMatchObject({state:'missing',canInstall:false});
      await expect(changeOptionalChromium('install')).rejects.toThrow('CHROMIUM_RUNTIME_ACTION_UNAVAILABLE');
    }finally{await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:200});}
  },210000);
});
