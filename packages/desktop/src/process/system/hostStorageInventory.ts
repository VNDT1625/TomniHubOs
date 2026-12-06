import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { HostStorageInventory } from '@/common/types/platform/storageCenter';

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$disks = $null
try {
  $disks = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
    @{ mount = [string]$_.DeviceID; totalBytes = $_.Size; freeBytes = $_.FreeSpace }
  })
} catch {}
$apps = @()
$registryReadable = 0
$registryFailures = 0
foreach ($hive in @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall','HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall')) {
  try {
    if (!(Test-Path -LiteralPath $hive)) { continue }
    $items = @(Get-ChildItem -LiteralPath $hive -ErrorAction Stop)
    $registryReadable++
    foreach ($item in $items) {
      try {
        $p = Get-ItemProperty -LiteralPath $item.PSPath -ErrorAction Stop
        if (!$p.DisplayName -or $p.SystemComponent -eq 1) { continue }
        $size = $null
        if ($null -ne $p.EstimatedSize -and $p.EstimatedSize -gt 0) {
          $size = [double]$p.EstimatedSize * 1024
        }
        $apps += @{ name = ([string]$p.DisplayName).Substring(0,[Math]::Min(240,([string]$p.DisplayName).Length)); version = [string]$p.DisplayVersion; publisher = [string]$p.Publisher; estimatedBytes = $size; installLocation = [string]$p.InstallLocation; identity = [string]$item.PSPath; productCode = $(if ($p.WindowsInstaller -eq 1) { [string]$item.PSChildName } else { '' }) }
      } catch { $registryFailures++ }
    }
  } catch { $registryFailures++ }
}
$storeReadable = $false
try {
  $packages = @(Get-AppxPackage -ErrorAction Stop | Where-Object { !$_.IsFramework -and !$_.IsResourcePackage -and !$_.NonRemovable })
  $storeReadable = $true
  foreach ($pkg in $packages) {
    if ($pkg.Name) { $apps += @{ name = [string]$pkg.Name; version = [string]$pkg.Version; publisher = ''; estimatedBytes = $null; kind = 'store'; installLocation = [string]$pkg.InstallLocation; identity = [string]$pkg.PackageFullName; family = [string]$pkg.PackageFamilyName } }
  }
} catch {}
$recycle = $null
try {
  $namespace = (New-Object -ComObject Shell.Application).NameSpace(10)
  if ($null -ne $namespace) {
    $items = $namespace.Items()
    $count = [int]$items.Count
    $size = [double]0
    $complete = $count -le 2000
    if ($complete) {
      foreach ($item in $items) {
        $n = $item.ExtendedProperty('System.Size')
        if ($null -eq $n -or $item.IsFolder) { $complete = $false; break }
        $size += [double]$n
      }
    }
    $recycle = @{ items = $count; bytes = $(if ($complete) { $size } else { $null }) }
  }
} catch {}
@{ disks = $disks; apps = $apps; registryReadable = $registryReadable; registryFailures = $registryFailures; storeReadable = $storeReadable; recycle = $recycle } | ConvertTo-Json -Compress -Depth 4
`;

const MAX_APPS = 2048;
const record = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
const safeBytes = (v: unknown): number | null =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
const safeText = (v: unknown, max = 240): string => typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max) : '';
export type NativeAppRecord = { name: string; version: string; location: string; identity: string; productCode: string; kind: 'store' | 'desktop'; family?: string };
const nativeApps = new Map<string, NativeAppRecord>();
const GUID = /^\{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}$/i;
const PACKAGE = /^[A-Za-z0-9._-]{1,240}$/;
export const resolveNativeApp = (id: string) => nativeApps.get(id);
export const invalidateHostStorage = () => { cached = null; };
export function parseHostStorageInventory(raw: unknown, sampledAt: number, captureNative = false): HostStorageInventory {
  if (captureNative) nativeApps.clear();
  const body = record(raw);
  const disks = Array.isArray(body?.disks) ? body.disks.flatMap(row => {
    const r = record(row);
    const totalBytes = safeBytes(r?.totalBytes);
    const freeBytes = safeBytes(r?.freeBytes);
    const mount = safeText(r?.mount);
    return /^[A-Z]:$/i.test(mount) && totalBytes !== null && totalBytes > 0 && freeBytes !== null && freeBytes <= totalBytes
      ? [{ mount, totalBytes, freeBytes }] : [];
  }).slice(0, 26) : null;
  const apps = Array.isArray(body?.apps) && ((typeof body.registryReadable === 'number' && body.registryReadable > 0) || body.storeReadable === true)
    ? body.apps.flatMap(row => {
      const r = record(row);
      const name = safeText(r?.name);
      if (!name) return [];
            const version = safeText(r?.version, 80);
      const kind = r?.kind === 'store' ? 'store' as const : 'desktop' as const;
      const identity = safeText(r?.identity, 1024);
      const productCode = safeText(r?.productCode);
      const location = safeText(r?.installLocation, 1024);
      const id = identity ? createHash('sha256').update(kind + ':' + identity + ':' + name + ':' + version).digest('hex') : undefined;
      const canUninstall = Boolean(id && !/tomn[yi]|omniagent|defender|security|antivirus|windows update/i.test(name) &&
        (kind === 'store' ? PACKAGE.test(identity) && !/^Microsoft\./i.test(name) : GUID.test(productCode) && !/^Microsoft\b/i.test(name) && !/^Microsoft\b/i.test(safeText(r?.publisher))));
      if (captureNative && id) nativeApps.set(id, { name, version, identity, productCode, location, kind, ...(kind === 'store' && PACKAGE.test(safeText(r?.family)) ? { family: safeText(r?.family) } : {}) });
      return [{ name, version, publisher: safeText(r?.publisher), estimatedBytes: safeBytes(r?.estimatedBytes), ...(kind === 'store' ? { kind } : {}),
        ...(id ? { id, canMeasure: /^[A-Z]:\\/i.test(location), canUninstall } : {}) }];
    }) : null;
  const unique = apps ? [...new Map(apps.map(a => [a.id ?? JSON.stringify([a.name, a.version, a.publisher, a.estimatedBytes]), a])).values()] : null;
  unique?.sort((a, b) => (b.estimatedBytes ?? -1) - (a.estimatedBytes ?? -1) || a.name.localeCompare(b.name));
    const recycle = record(body?.recycle);
  const items = safeBytes(recycle?.items);
  return { sampledAt, disks, apps: unique?.slice(0, MAX_APPS) ?? null,
    recycleBin: items !== null ? { items, bytes: safeBytes(recycle?.bytes) } : null,
    storeAppsAvailable: body?.storeReadable === true,
    appsPartial: unique === null || unique.length > MAX_APPS || Number(body?.registryFailures ?? 0) > 0 || body?.storeReadable === false,
    source: 'windows-registry-cim' };
}
let cached: HostStorageInventory | null = null;
let pending: Promise<HostStorageInventory> | null = null;
export async function getHostStorageInventory(): Promise<HostStorageInventory> {
  if (process.platform !== 'win32') return parseHostStorageInventory(null, Date.now());
  if (cached && Date.now() - cached.sampledAt < 15000) return cached;
  if (pending) return pending;
  pending = new Promise<HostStorageInventory>(resolve => {
    execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')],
      { encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 2 * 1024 * 1024 }, (error, stdout) => {
        try { resolve(parseHostStorageInventory(error ? null : JSON.parse(stdout), Date.now(), true)); }
        catch { resolve(parseHostStorageInventory(null, Date.now())); }
      });
  });
  try { cached = await pending; return cached; }
  finally { pending = null; }
}
