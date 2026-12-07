import { describe, expect, it } from 'vitest';
import type { IMcpServer } from '@/common/config/storage';
import type { PackageListing } from '@/common/packages';
import { liveExternalPackageEntries,projectExternalPackageCatalog } from '@/process/omni-gateway/omniPackageCatalog';
import { packageCatalogPermission } from '@/common/types/platform/packageToolExposure';

const entry = (id: string, enabled = true): IMcpServer => ({
  id, name: 'Docs', enabled, transport: { type: 'stdio', command: 'never-start-this' },
  original_json: '{}', created_at: 1, updated_at: 1,
  tools: [{ name: 'search', description: 'Search documentation' }, { name: 'write', description: 'Write document' }],
});

describe('package catalog external projection', () => {
    it('filters stale signed third-party connector metadata by live installed version',async()=>{
    const candidate={...entry('pkgconn:docs:main'),extension:{name:'package:docs',version:'1.0.0'}};
    let row:PackageListing|undefined;
    const load=()=>liveExternalPackageEntries([candidate],async()=>row);
    expect(await load()).toEqual([]);
    row={manifest:{id:'docs'},installedManifest:{id:'docs'},installedVersion:'1.0.0',installedTrust:'signed-store',state:'installed',enabled:true,compatible:true} as PackageListing;
    expect(await load()).toEqual([candidate]);
    row.installedVersion='2.0.0';
    expect(await load()).toEqual([]);
    row=undefined;
    expect(await load()).toEqual([]);
  });
  it('exposes no package by default; only opted-in enabled package metadata, never launch details', () => {
    const entries = [entry('pkgconn:docs:main'), entry('package:disabled:main', false), entry('ordinary-server')];
    expect(projectExternalPackageCatalog(entries, () => undefined)).toEqual([]);
    const permissions: Record<string, boolean> = {
      [packageCatalogPermission('pkgconn:docs:main')]: true,
      [packageCatalogPermission('package:disabled:main')]: true,
      [packageCatalogPermission('ordinary-server')]: true,
      mcp__Docs__write: false,
    };
    expect(projectExternalPackageCatalog(entries, name => permissions[name])).toEqual([{
      registryId: 'pkgconn:docs:main', name: 'Docs', executable: false,
      tools: [{ name: 'mcp__Docs__search', bareTool: 'search', description: 'Search documentation' }],
    }]);
    permissions['capability:packages'] = false;
    expect(projectExternalPackageCatalog(entries, name => permissions[name])).toEqual([]);
  });
});
