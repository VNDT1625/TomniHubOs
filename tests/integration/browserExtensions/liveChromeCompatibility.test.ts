import { describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run=promisify(execFile);
const cwd=process.cwd();
const require=createRequire(import.meta.url);
const enabled=process.env.TOMNY_LIVE_CHROME_SMOKE==='1';
describe('isolated real Electron Chrome MV3 compatibility',()=>{
  it.skipIf(!enabled)('loads the original fixture, calls shim APIs in a real popup and unloads',async()=>{
    const electron:unknown=require('electron');
    expect(typeof electron).toBe('string');
    const root=await mkdtemp(path.join(tmpdir(),'tomny-chrome-live-'));
    try {
      const preload=path.join(cwd,'packages/desktop/src/process/integrations/browserExtensions/preload');
      await build({
        entryPoints:{extensionFrame:path.join(preload,'frame.ts'),extensionWorker:path.join(preload,'serviceWorker.ts'),main:path.join(cwd,'tests/integration/browserExtensions/liveChromeHarness.ts')},
        outdir:root,bundle:true,platform:'node',format:'cjs',outExtension:{'.js':'.js'},target:'node22',external:['electron'],tsconfig:path.join(cwd,'tsconfig.json'),logLevel:'warning',
      });
      const env={...process.env};
      delete env.ELECTRON_RUN_AS_NODE;
      const result=await run(String(electron),[path.join(root,'main.js'),root,path.join(cwd,'tests/fixtures/repotopackage/chrome-mv3')],{cwd:root,env,timeout:45000,windowsHide:true,maxBuffer:1024*1024});
            expect(result.stdout).toContain('CHROME_LIVE_SMOKE_PASS');
            expect(result.stdout).toContain('LIVE_UPDATE_PASS');
            expect(result.stdout).toContain('LIVE_CAPTURE_PASS');
            expect(result.stdout).toContain('LIVE_ACTIVE_TAB_PASS');
            expect(result.stdout).toContain('LIVE_STORAGE_AREAS_PASS');
      expect(result.stdout).toContain('LIVE_CONTEXT_MENU_PASS');
            expect(result.stdout).toContain('LIVE_TAB_RELOAD_PASS');
      expect(result.stdout).toContain('LIVE_NATIVE_PROBE');
      expect(result.stdout).toContain('LIVE_OFFSCREEN_PASS');
      expect(result.stdout).toContain('LIVE_WEB_REQUEST_PASS');
      expect(result.stdout).toContain('LIVE_DEBUGGER_PASS');
    }finally{
      await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:250});
    }
  },60000);
});
