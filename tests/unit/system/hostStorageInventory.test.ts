import { describe, expect, it } from 'vitest';
import { parseHostStorageInventory, getHostStorageInventory } from '@process/system/hostStorageInventory';

describe('Host storage inventory', () => {
  it('validates capacities, removes duplicates and preserves unknown app size', () => {
    const known = { name: 'Example', version: '1', publisher: 'Test', estimatedBytes: 1024 };
    const inventory = parseHostStorageInventory({ disks: [
      { mount: 'C:', totalBytes: 4096, freeBytes: 1024 },
      { mount: 'D:', totalBytes: 1024, freeBytes: 2048 },
    ], apps: [known, known, { name: 'Unknown size', estimatedBytes: null }, { name: '' }],
      registryReadable: 1, registryFailures: 1 }, 10);
    expect(inventory.disks).toEqual([{ mount: 'C:', totalBytes: 4096, freeBytes: 1024 }]);
    expect(inventory.apps).toHaveLength(2);
    expect(inventory.apps?.[0].estimatedBytes).toBe(1024);
    expect(inventory.apps?.[1].estimatedBytes).toBeNull();
    expect(inventory.appsPartial).toBe(true);
  });
    it('preserves Store apps and distinguishes unknown recycle bin size from empty', () => {
    const result = parseHostStorageInventory({ disks: [], apps: [{ name: 'Store app', kind: 'store', estimatedBytes: null }],
      registryReadable: 0, storeReadable: true, recycle: { items: 2, bytes: null } }, 10);
    expect(result.apps?.[0]).toMatchObject({ name: 'Store app', kind: 'store', estimatedBytes: null });
    expect(result.recycleBin).toEqual({ items: 2, bytes: null });
    expect(result.storeAppsAvailable).toBe(true);
    expect(parseHostStorageInventory(null, 1).recycleBin).toBeNull();
  });
    it('exposes opaque ids and capabilities without leaking installation paths', () => {
    const raw={registryReadable:1,apps:[
      {name:'Example editor',identity:'reg1',installLocation:'C:\\Apps\\Example',productCode:'{12345678-1234-1234-1234-123456789ABC}'},
      {name:'Tomny',identity:'reg2',productCode:'{12345678-1234-1234-1234-123456789ABD}'},
      {name:'Other app',identity:'reg3',installLocation:'C:\\Apps\\Other',productCode:'bad'},
    ]};
    const apps=parseHostStorageInventory(raw,1).apps!;
    expect(apps.find(a=>a.name==='Example editor')).toMatchObject({id:expect.stringMatching(/^[a-f0-9]{64}$/),canMeasure:true,canUninstall:true});
    expect(apps.find(a=>a.name==='Tomny')?.canUninstall).toBe(false);
    expect(apps.find(a=>a.name==='Other app')?.canUninstall).toBe(false);
    expect(JSON.stringify(apps)).not.toContain('installLocation');
    expect(JSON.stringify(apps)).not.toContain('productCode');
  });
  it('does not report zero apps or disks on unavailable data', () => {
    expect(parseHostStorageInventory(null, 1)).toMatchObject({ disks: null, apps: null, appsPartial: true });
  });
  it.runIf(process.platform === 'win32')('reads actual fixed-drive capacity from Windows', async () => {
    const result = await getHostStorageInventory();
    expect(result.disks?.length).toBeGreaterThan(0);
        expect(result.disks?.every(d => d.totalBytes >= d.freeBytes)).toBe(true);
    expect(Array.isArray(result.apps)).toBe(true);
    expect(result.apps?.length).toBeGreaterThan(0);
  }, 20000);
});
