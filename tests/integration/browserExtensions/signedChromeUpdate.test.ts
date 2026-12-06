import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildTomnyPackageFromRepo } from '@process/extensions/package-manager/repoPackaging/packager';
import { createPackageManagerService } from '@process/extensions/package-manager';
import { createLocalSigningKeys } from '@process/integrations/connections/wiring/localKeys';
import { installLocalBuiltArtifact } from '@process/integrations/connections/wiring/localInstall';
import { createConnectionRegistry } from '@process/integrations/connections/core/registry';
import { createJsonConnectionStateStore } from '@process/integrations/connections/core/state';
import { createExtensionHost } from '@process/integrations/connections/hosts/exec/extensionHost';
import { createExtensionHostManager } from '@process/integrations/browserExtensions/host';
import { createExtensionStore } from '@process/integrations/browserExtensions/store';
import { installExtensionFromCrx } from '@process/integrations/repoSources/crx';
import { ADAPTER_FILE, readAdapterDocument } from '@/common/packages/adapter';
import { buildCrx, rsaKey, idOfKey, zipOf } from '../../unit/integrations/repoSources/extensionFixtures';
import { createFakeLoader } from '../../unit/integrations/browserExtensions/extensionFixture';

describe('signed CRX update lifecycle',()=>{
  it('installs two different publishers independently, then updates one without reusing old code approval',async()=>{
    const root=await mkdtemp(path.join(tmpdir(),'tomny-signed-update-'));
    const keyDirectory=path.join(root,'keys');
    const keys=createLocalSigningKeys(keyDirectory,()=>({directory:keyDirectory}));
    const packagesRoot=path.join(root,'packages-root');
    const packages=createPackageManagerService({rootDir:packagesRoot,appVersion:'1.0.0',catalog:[],trustedKeys:{},localTrustedKeys:keys.trustedKeys});
    const fake=createFakeLoader();
    const store=createExtensionStore(path.join(root,'extensions.json'));
    const manager=createExtensionHostManager({store,workingRoot:path.join(root,'working'),loader:fake.loader,log:()=>undefined});
    try{
      await packages.initialize();await store.initialize();
      const state=createJsonConnectionStateStore(path.join(root,'connections.json'));await state.initialize();
      const registry=createConnectionRegistry({store:state,hosts:[createExtensionHost({manager:async()=>manager})],loadPackage:async packageId=>{
        const listing=await packages.status(packageId);
        if(listing.state!=='installed'||!listing.installedVersion)return undefined;
        const directory=path.join(packagesRoot,'packages',packageId,listing.installedVersion);
        const adapter=readAdapterDocument(JSON.parse(await readFile(path.join(directory,ADAPTER_FILE),'utf8')),{trust:listing.installedTrust}).document;
        return {packageId,packageVersion:listing.installedVersion,packageDirectory:directory,adapter,trust:listing.installedTrust};
      },listInstalledPackageIds:async()=>(await packages.list({installedOnly:true})).map(row=>row.manifest.id)});
      const deps={temporaryRoot:root,build:async (request:import('@process/integrations/repoSources/folder').ExtensionBuildRequest)=>buildTomnyPackageFromRepo({...request,outputDirectory:path.join(root,'artifacts'),signing:{keyDirectory},verifyPublishedMcp:false}),install:(artifactPath:string)=>installLocalBuiltArtifact({keys,packages,registry,temporaryRoot:root},artifactPath),discardArtifact:(artifactPath:string)=>rm(artifactPath,{force:true})};
      const a=rsaKey(),b=rsaKey();
      const importVersion=async(key:typeof a,version:string,code:string)=>{
        const zip=await zipOf({'manifest.json':JSON.stringify({manifest_version:3,name:'Same display name',version,background:{service_worker:'sw.js'},permissions:['storage']}),'sw.js':code});
        const file=path.join(root,idOfKey(key)+'.crx');
        await writeFile(file,buildCrx({zip,proofs:[{key}],idKey:key}));
        return installExtensionFromCrx(deps,file,{expectedId:idOfKey(key)});
      };
      const first=await importVersion(a,'1.2.3','self.version=1;');
      const second=await importVersion(b,'1.2.3','self.version=1;');
      const id=first.install.packageId,otherId=second.install.packageId,key=first.install.connections[0]!.key;
      expect(id).not.toBe(otherId);
      expect(fake.loaded.size).toBe(0);
      const oldApproval=await registry.describe(id,key);
      await registry.enable(id,key,oldApproval.approvalHash);
      const otherKey=second.install.connections[0]!.key;
      await registry.enable(otherId,otherKey,(await registry.describe(otherId,otherKey)).approvalHash);
      expect(fake.loaded.size).toBe(2);
      fake.storage.get(idOfKey(a))!.setting='persisted';
      const updated=await importVersion(a,'1.2.3.1','self.version=2;');
      expect(updated.install.packageId).toBe(id);
      expect(updated.install.version).toBe('1.2.196609');
      expect((await registry.view(id))[0]?.state).toMatchObject({enabled:false,status:'needs-input'});
      expect(fake.loaded.has(idOfKey(a))).toBe(false);
      expect(fake.loaded.has(idOfKey(b))).toBe(true);
      await expect(registry.enable(id,key,oldApproval.approvalHash)).rejects.toThrow();
      const approval=await registry.describe(id,key);
      expect(approval.approvalHash).not.toBe(oldApproval.approvalHash);
      await registry.enable(id,key,approval.approvalHash);
      expect(fake.storage.get(idOfKey(a))).toEqual({setting:'persisted'});
      expect(fake.loaded.size).toBe(2);
      await registry.removePackage(id);await packages.uninstall(id);
      expect(fake.loaded.has(idOfKey(a))).toBe(false);
      expect(fake.loaded.has(idOfKey(b))).toBe(true);
      await registry.removePackage(otherId);await packages.uninstall(otherId);
    }finally{await manager.dispose();await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
  },60000);
});
