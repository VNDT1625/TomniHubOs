import { describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { access, mkdtemp, readFile, rm, statfs } from 'node:fs/promises';
import { buildTomnyPackageFromRepo } from '@process/extensions/package-manager/repoPackaging/packager';
import { createPackageManagerService } from '@process/extensions/package-manager';
import { createLocalSigningKeys } from '@process/integrations/connections/wiring/localKeys';
import { installLocalBuiltArtifact } from '@process/integrations/connections/wiring/localInstall';
import { createConnectionRegistry } from '@process/integrations/connections/core/registry';
import { createJsonConnectionStateStore } from '@process/integrations/connections/core/state';
import { createExtensionHost } from '@process/integrations/connections/hosts/exec/extensionHost';
import { ADAPTER_FILE, readAdapterDocument } from '@/common/packages/adapter';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { checkChromeWebStoreUpdate,createFetchStorePort, installExtensionFromChromeWebStore } from '@process/integrations/repoSources/chromeWebStore';

const run=promisify(execFile);
const cwd=process.cwd();
const require=createRequire(import.meta.url);
const enabled=process.env.TOMNY_LIVE_WEBSTORE_SMOKE==='1';
const cases=[
  {name:'uBlock Origin Lite',id:'ddkjiahejlhfcafbddmgiahcphecmpfh'},
    {name:'Dark Reader',id:'eimadpbcbfnmbkopoojfekhnkhdbieeh'},
  {name:'Wappalyzer',id:'gppongmhjkpfnbhagpmjfkannfbllamg'},
  {name:'ColorZilla',id:'bhlhnicpbhignbdhedgjhgdocnmhomnp'},
    {name:'GoFullPage',id:'fdpohaocaechififmbbbbbknoalclacl'},
  {name:'SingleFile',id:'mpiodijhokgodhhofbcjdecpffjipkle'},
  {name:'JSON Lite',id:'acacmjcicejlmjcheoklfdchempahoag'},
  {name:'React Developer Tools',id:'fmkadmapgofadopljbjfkapdkoienihi'},
  {name:'SponsorBlock',id:'mnjggcdmjocbbbhaepdhchncahnbgone'},
    {name:'Google Translate',id:'aapbdbdomjkkjkaonfhkkikfgjllcleb'},
  {name:'Vue.js devtools',id:'nhdogjmejiglipccpnnnanhbledajbpd'},
  {name:'Redux DevTools',id:'lmhkpmbekcpmknklioeibfkpmmfibljd'},
  {name:'Stylus',id:'clngdbkpkpeebahjckkjfobafhncgmne'},
  {name:'Video Speed Controller',id:'nffaoalbilbmmfgbnbgppjihopabppdk'},
  {name:'JSON Formatter',id:'abajclegnhjlfheolalnedcldemagkmc'},
  {name:'WhatFont',id:'jabopobgcpjmedljpbcaablpmlmfcogm'},
  {name:'Copy as Markdown',id:'fkeaekngjflipcockcnpobkpbbfbhmdn'},
  {name:'LanguageTool',id:'oldceeleldhonbafppcapldpdifcinji'},
  {name:'Linkclump',id:'leophljmgneicoeeclgggbojeajbdbio'},
  {name:'OneTab',id:'chphlpgkkbolifaimnlloiipkdnihall'},
] as const;
// Separate coverage of the catalog definition from execution of third-party code.
describe('Chrome Web Store matrix definition',()=>{
  it('has at least twenty distinct well-formed store identities',()=>{
    expect(cases.length).toBeGreaterThanOrEqual(20);
    expect(new Set(cases.map(row=>row.id)).size).toBe(cases.length);
    for(const row of cases)expect(row.id).toMatch(/^[a-p]{32}$/u);
  });
});
const MIN_SMOKE_FREE_BYTES=3*1024**3;
describe('live Chrome Web Store compatibility (opt-in, isolated)',()=>{
  it.skipIf(!enabled).each(cases)('$name: verified CRX, original popup and disable; page behavior for uBlock/Dark Reader',async({name,id})=>{
        const space=await statfs(tmpdir());
    const free=space.bavail*space.bsize;
    if(free<MIN_SMOKE_FREE_BYTES)throw new Error('MATRIX_BLOCKED_DISK: '+Math.floor(free/1024**2)+' MiB free; require 3072 MiB before downloading. No package was downloaded or executed.');
    let stage='download-verify-package';
    const root=await mkdtemp(path.join(tmpdir(),'tomny-webstore-live-'));
    try{
            const keyDirectory=path.join(root,'keys');
      const keys=createLocalSigningKeys(keyDirectory,()=>({directory:keyDirectory}));
      const packagesRoot=path.join(root,'packages-root');
      const packages=createPackageManagerService({rootDir:packagesRoot,appVersion:'1.0.0',catalog:[],trustedKeys:{},localTrustedKeys:keys.trustedKeys});
      await packages.initialize();
      const stateFile=path.join(root,'connections.json');
      const state=createJsonConnectionStateStore(stateFile);
      await state.initialize();
      const registry=createConnectionRegistry({store:state,hosts:[createExtensionHost({manager:async()=>{throw new Error('Extension must stay off during install');}})],loadPackage:async packageId=>{
        const listing=await packages.status(packageId);
        if(listing.state!=='installed'||!listing.installedVersion)return undefined;
        const directory=path.join(packagesRoot,'packages',packageId,listing.installedVersion);
        const adapter=readAdapterDocument(JSON.parse(await readFile(path.join(directory,ADAPTER_FILE),'utf8')),{trust:listing.installedTrust}).document;
        return {packageId,packageVersion:listing.installedVersion,packageDirectory:directory,adapter,trust:listing.installedTrust};
      },listInstalledPackageIds:async()=>(await packages.list({installedOnly:true})).map(row=>row.manifest.id)});
      const imported=await installExtensionFromChromeWebStore({
        temporaryRoot:root,
        build:async request=>{const built=await buildTomnyPackageFromRepo({...request,outputDirectory:path.join(root,'artifacts'),signing:{keyDirectory},verifyPublishedMcp:false});console.log('PACKAGE_SCREEN',name,JSON.stringify(built.excludedCounts),JSON.stringify(built.excluded.filter(item=>item.path.endsWith('/content.js')).map(item=>({path:item.path,reason:item.reason}))));return built;},
        install:artifactPath=>installLocalBuiltArtifact({keys,packages,registry,temporaryRoot:root},artifactPath),
        discardArtifact:artifactPath=>rm(artifactPath,{force:true}),
      },createFetchStorePort(fetch,{chromiumVersion:'138.0.7204.251',log:event=>console.log('STORE_REFUSED',event.host)}),id);
      const {packageId,version,connections}=imported.install;
            expect(imported.extensionId).toBe(id);
      expect(packageId).toBe('com.community.chrome.'+id);
            expect(await packages.status(packageId)).toMatchObject({state:'installed',installedTrust:'local-built',manifest:{tags:expect.arrayContaining(['extension','ext:browser:chrome-mv3'])}});
      expect(connections).toHaveLength(1);
      expect(connections[0]?.status).toBe('off');
      const directory=path.join(packagesRoot,'packages',packageId,version);
      const adapter=readAdapterDocument(JSON.parse(await readFile(path.join(directory,ADAPTER_FILE),'utf8')),{trust:'local-built'}).document;
      const connection=adapter.connections.find(item=>item.kind==='extension');
      if(!connection||connection.kind!=='extension')throw new Error('Missing extension connection');
      const source=path.join(directory,connection.root);
             console.log('SIGNED_PACKAGE_INSTALLED_OFF',packageId,version);
       stage='electron-load-action';
            console.log('VERIFIED_CRX',name,id);
      if(name==='Dark Reader'){
        const update=await checkChromeWebStoreUpdate(createFetchStorePort(fetch,{chromiumVersion:'138.0.7204.251'}),id,imported.extensionVersion,{timeoutMs:15000});
        console.log('LIVE_UPDATE_CHECK',JSON.stringify(update??{status:'unknown'}));
      }
      const preload=path.join(cwd,'packages/desktop/src/process/integrations/browserExtensions/preload');
      await build({entryPoints:{extensionFrame:path.join(preload,'frame.ts'),extensionWorker:path.join(preload,'serviceWorker.ts'),main:path.join(cwd,'tests/integration/browserExtensions/liveChromeHarness.ts')},outdir:root,bundle:true,platform:'node',format:'cjs',target:'node22',external:['electron'],tsconfig:path.join(cwd,'tsconfig.json'),logLevel:'error'});
      const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
      const result=await run(String(require('electron')),[path.join(root,'main.js'),root,source,id,directory,packageId,version,connections[0]!.key],{cwd:root,env,timeout:45000,windowsHide:true,maxBuffer:1024*1024});
            expect(result.stdout).toContain('CHROME_LIVE_SMOKE_PASS');
      expect(result.stdout).toContain('REGISTRY_APPROVAL_PASS');
             stage='uninstall';
       await packages.uninstall(packageId);
      await expect(access(directory)).rejects.toMatchObject({code:'ENOENT'});
      console.log('SIGNED_PACKAGE_UNINSTALLED',packageId);
                  console.log('LIVE_EXTENSION_PASS',name,result.stdout.split('\n').filter(line=>/AD_BLOCK_CHECK|DARK_READER_CHECK|DNR_STATUS|LIVE_POPUP_CONTROLS|LIVE_MANIFEST_API|LIVE_ACTION_RESULT|LIVE_API_AUDIT|LIVE_WORKER_DIAGNOSTIC|LIVE_CAPTURE_ARGS/.test(line)).join('\n'));
         }catch(error){
       console.log('MATRIX_FAILURE_STAGE',JSON.stringify({name,id,stage}));
       throw error;
     }finally{await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:250});}
    },120000);
});
