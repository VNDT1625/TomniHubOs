import { execFile } from 'node:child_process';
import { app, dialog, shell } from 'electron';
import { appendFile, lstat, realpath, readdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { analyzeStorageFolder } from './storageAnalysis';
import { prepareProjectBuildCleanup } from './projectBuildCleanup';
import { getHostStorageInventory, resolveNativeApp, invalidateHostStorage } from './hostStorageInventory';
import type { StorageActionResult, StorageAppMeasurement, StorageDiskReport } from '@/common/types/platform/storageCenter';

const active = () => true;
const result = (state: StorageActionResult['state'], extra: Partial<StorageActionResult> = {}): StorageActionResult => ({ ...extra, state });
const vi = () => app.getLocale().startsWith('vi');
const confirm = async (title: string, detail: string) => (await dialog.showMessageBox({
  type: 'warning', title, message: title, detail, buttons: [vi()?'Đồng ý':'Confirm',vi()?'Hủy':'Cancel'], defaultId:1,cancelId:1,noLink:true,
})).response === 0;
const audit = (action: string, phase: string, target: string) => appendFile(path.join(app.getPath('userData'),'storage-actions.ndjson'),
  JSON.stringify({at:new Date().toISOString(),action,phase,target})+'\n', {encoding:'utf8',mode:0o600});
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const validMount = (mount: unknown): mount is string => typeof mount === 'string' && /^[A-Z]:$/.test(mount);
const driveInfo = async (mount: string) => (await getHostStorageInventory()).disks?.find(d=>d.mount===mount);
const findApp = async (id: string) => {
  if (!validId(id)) return null;
  const info = await getHostStorageInventory();
  const item = info.apps?.find(a=>a.id===id);
  const native = resolveNativeApp(id);
  return item && native ? { item, native } : null;
};

let busy = false;
async function exclusive<T>(run:()=>Promise<T>):Promise<T> {
  if (busy) throw new Error('STORAGE_ACTION_BUSY');
  busy=true;
  try { return await run(); } finally { busy=false; }
}

export async function requestDiskAnalysis(mount: string, forAgent = false, isActive = active): Promise<StorageDiskReport | null> {
  return exclusive(async () => {
    if (process.platform!=='win32'||!validMount(mount)) return null;
    const disk = await driveInfo(mount);
    if (!disk || !isActive()) return null;
    if (forAgent && !(await confirm(vi()?'Cho Agent phân tích ổ đĩa?':'Allow agent disk analysis?',mount+' · '+(vi()?'Chỉ trả về thống kê tổng hợp.':'Aggregate storage statistics only.')))) return null;
    if (!isActive()) return null;
    const scan = await analyzeStorageFolder(mount+'\\',{maxEntries:100000,timeoutMs:30000,maxHashBytes:0,diskScope:true});
    if (!isActive()) return null;
    const used = disk.totalBytes-disk.freeBytes;
    // Logical file sizes may exceed allocated blocks (compression/sparse files).
    return { ...disk, scannedBytes:scan.bytes, unclassifiedBytes:scan.bytes<=used?used-scan.bytes:null, partial:scan.partial,
      categories:scan.categories, folders:forAgent?[]:scan.folders };
  });
}

export async function requestAppMeasurement(id: string, isActive = active): Promise<StorageAppMeasurement | null> {
  return exclusive(async()=>{
    if(process.platform!=='win32') return null;
    const found=await findApp(id);
    if(!found?.item.canMeasure||!isActive()) return null;
    const location=path.win32.resolve(found.native.location);
    if(!/^[A-Z]:\\/i.test(found.native.location)||location===path.win32.parse(location).root) return null;
    // Avoid scanning a shared parent or the entire user profile as one app.
    const blocked=[process.env.SystemRoot,process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.ProgramData,process.env.LOCALAPPDATA,process.env.APPDATA,os.homedir()].filter(Boolean).map(p=>path.win32.resolve(p!).toLowerCase());
    const lower=location.toLowerCase();
        if(blocked.some(p=>p===lower||p.startsWith(lower+'\\')) || (process.env.SystemRoot && lower.startsWith(path.win32.resolve(process.env.SystemRoot).toLowerCase()+'\\'))) return null;
    if((await realpath(location)).toLowerCase()!==location.toLowerCase()) return null;
        const family=found.native.family;
    const dataRoot=found.native.kind==='store' && family && /^[A-Za-z0-9._-]{1,240}$/.test(family) && process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA,'Packages',family) : null;
    if(!(await confirm(vi()?'Đo dung lượng ứng dụng?':'Measure application files?',found.item.name+' '+found.item.version+'\n'+location+(dataRoot?'\n'+dataRoot:'')+'\n'+(vi()?'Chỉ đo thư mục hiển thị; không sửa tệp.':'Only measure displayed folders; no changes.')))||!isActive()) return null;
    const scan=await analyzeStorageFolder(location,{maxEntries:100000,timeoutMs:30000,maxHashBytes:0});
        let userDataBytes: number | null | undefined;
    let userDataPartial: boolean | undefined;
    if(dataRoot && isActive()){
      userDataBytes=null; userDataPartial=true;
      try{
        if((await realpath(dataRoot)).toLowerCase()===dataRoot.toLowerCase() && !dataRoot.toLowerCase().startsWith(location.toLowerCase()+'\\')){
          const data=await analyzeStorageFolder(dataRoot,{maxEntries:30000,timeoutMs:15000,maxHashBytes:0});
          userDataBytes=data.bytes;userDataPartial=data.partial;
        }
      }catch{}
    }
    return isActive()?{appId:id,name:found.item.name,measuredBytes:scan.bytes,files:scan.files,partial:scan.partial,sampledAt:scan.sampledAt,userDataBytes,userDataPartial}:null;
  });
}

const runPowerShell = (script:string, payload:unknown) => new Promise<void>((resolve,reject)=>{
  const envelope=Buffer.from(JSON.stringify(payload),'utf8').toString('base64');
  const fixed="$r=ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('"+envelope+"')))\n$ErrorActionPreference='Stop'\n"+script;
  execFile('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(fixed,'utf16le').toString('base64')],
    {windowsHide:true,timeout:120000,maxBuffer:256*1024},error=>error?reject(error):resolve());
});
const MSI = /^\{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}$/i;
const STORE = /^[A-Za-z0-9._-]{1,240}$/;
const protectedName = /tomn[yi]|omniagent|defender|security|antivirus|windows update/i;
export async function requestAppUninstall(id:string,isActive=active):Promise<StorageActionResult>{
  return exclusive(async()=>{
    if(process.platform!=='win32')return result('unsupported');
    const found=await findApp(id);
    if(!found?.item.canUninstall||protectedName.test(found.item.name)||!isActive())return result('unsupported');
    const target=found.native;
    if(!(await confirm(vi()?'Gỡ ứng dụng đã chọn?':'Uninstall selected application?',target.name+' '+target.version+'\n'+(vi()?'Có thể mất dữ liệu của ứng dụng.':'Application data may be lost.')))||!isActive())return result('cancelled');
    invalidateHostStorage();
    const fresh=await findApp(id);
    if(!fresh?.item.canUninstall||JSON.stringify(fresh.native)!==JSON.stringify(target)||!isActive())return result('changed');
        await audit('uninstall','approved',id);
    if (!isActive()) return result('cancelled');
    try {
      if(target.kind==='store'&&STORE.test(target.identity)&&!/^Microsoft\./i.test(target.name)){
        await runPowerShell(String.raw`
$p=@(Get-AppxPackage | Where-Object { $_.PackageFullName -ceq $r.identity -and $_.Name -ceq $r.name -and !$_.NonRemovable -and !$_.IsFramework -and !$_.IsResourcePackage })
if($p.Count -ne 1){throw 'PACKAGE_CHANGED'}
Remove-AppxPackage -Package $p[0].PackageFullName -ErrorAction Stop
`,{identity:target.identity,name:target.name});
      } else if(target.kind==='desktop'&&MSI.test(target.productCode)){
        // Official interactive MSI uninstall. No registry uninstall command, shell, /quiet or reboot.
        await new Promise<void>((resolve,reject)=>execFile('msiexec.exe',['/x',target.productCode,'/norestart'],{timeout:300000,windowsHide:false},e=>e?reject(e):resolve()));
      } else return result('unsupported');
      invalidateHostStorage();
      await audit('uninstall','completed',id);
      return result('completed',{affected:1});
    } catch {invalidateHostStorage();await audit('uninstall','failed',id).catch((): undefined=>undefined);return result('failed');}
  });
}
export async function requestEmptyRecycleBin(mount:string,isActive=active):Promise<StorageActionResult>{
  return exclusive(async()=>{
    if(process.platform!=='win32'||!validMount(mount)||!(await driveInfo(mount)))return result('unsupported');
    if(!isActive()||!(await confirm(vi()?'Dọn sạch thùng rác?':'Empty Recycle Bin?',mount+'\n'+(vi()?'Xóa vĩnh viễn TẤT CẢ mục trong thùng rác của ổ này tại thời điểm thực hiện. Không thể hoàn tác.':'Permanently delete ALL items in this drive’s Recycle Bin at execution time. Cannot be undone.')))||!isActive())return result('cancelled');
        await audit('empty_recycle_bin','approved',mount);
    if (!isActive()) return result('cancelled');
    try {
      await runPowerShell("Clear-RecycleBin -DriveLetter $r.drive -Force -ErrorAction Stop",{drive:mount[0]});
      invalidateHostStorage();await audit('empty_recycle_bin','completed',mount);return result('completed');
    } catch {invalidateHostStorage();await audit('empty_recycle_bin','failed',mount).catch((): undefined=>undefined);return result('failed');}
  });
}

/** Explicit, locally approved cleanup of ignored old Tomny release artifacts. */
export async function requestProjectBuildCleanup(isActive = active) {
  return exclusive(async () => {
    if (!isActive()) return { state: 'cancelled' };
    const selected = await dialog.showOpenDialog({
      title: vi() ? 'Chọn repo Tomny cần dọn bản build cũ' : 'Select Tomny repository for old build cleanup',
      properties: ['openDirectory'],
    });
    if (selected.canceled || selected.filePaths.length !== 1 || !isActive()) return { state: 'cancelled' };
    const plan = await prepareProjectBuildCleanup(selected.filePaths[0], isActive);
    if (!plan.candidateCount) return { state: 'nothing-to-clean' };
    const detail = [
      plan.output,
      ...plan.groups.map(g => g.name + ': ' + (g.bytes / 1024 ** 3).toFixed(2) + ' GiB (' + g.files + ' files)'),
      vi() ? 'Xóa vĩnh viễn các tệp build đã quá 24 giờ. Hãy dừng mọi build và bản chạy thử trong thư mục out trước khi đồng ý.' : 'Permanently remove build files older than 24 hours. Stop all builds and test app instances in out before approving.',
    ].join('\n');
    if (!isActive() || !(await confirm(vi() ? 'Xóa bản build cũ đã kiểm tra?' : 'Remove previewed old build files?', detail)) || !isActive()) return { state: 'cancelled' };
    await audit('project_build_cleanup', 'approved', plan.output);
    if (!isActive()) return { state: 'cancelled' };
    const cleaned = await plan.execute();
    invalidateHostStorage();
    await audit('project_build_cleanup', 'completed', plan.output).catch((): undefined => undefined);
    return { state: 'completed', ...cleaned };
  });
}

// Only old regular .tmp files directly inside the current user's local temp folder.
// Move to Recycle Bin rather than permanently deleting; no system temp or recursive traversal.
export async function requestTempCleanup(isActive=active):Promise<StorageActionResult>{
  return exclusive(async()=>{
    if(process.platform!=='win32'||!process.env.LOCALAPPDATA||!isActive())return result('unsupported');
    const root=path.join(process.env.LOCALAPPDATA,'Temp');
    if((await realpath(root)).toLowerCase()!==root.toLowerCase())return result('unsupported');
    const candidates: {name:string;bytes:number;mtime:number;ino:number;dev:number}[]=[];
    for(const entry of (await readdir(root,{withFileTypes:true})).slice(0,10000)){
      if(!entry.isFile()||!/\.tmp$/i.test(entry.name))continue;
      try{const st=await lstat(path.join(root,entry.name));
        if(st.isFile()&&st.nlink===1&&Date.now()-st.mtimeMs>7*86400000)candidates.push({name:entry.name,bytes:st.size,mtime:st.mtimeMs,ino:st.ino,dev:st.dev});
      }catch{}
      if(candidates.length>=200)break;
    }
    if(!candidates.length)return result('completed',{affected:0,bytes:0});
    const bytes=candidates.reduce((n,c)=>n+c.bytes,0);
    if(!(await confirm(vi()?'Chuyển tệp tạm cũ vào thùng rác?':'Move old temporary files to Recycle Bin?',candidates.length+' .tmp files · '+bytes+' bytes\n'+root))||!isActive())return result('cancelled');
    await audit('temp_cleanup','approved',String(candidates.length));
    let affected=0,recycledBytes=0;
    for(const c of candidates){
      if(!isActive())break;
      const full=path.join(root,c.name);
      try{
        if((await realpath(full)).toLowerCase()!==full.toLowerCase())continue;
        const st=await lstat(full);
        if(!st.isFile()||st.nlink!==1||st.size!==c.bytes||st.mtimeMs!==c.mtime||st.ino!==c.ino||st.dev!==c.dev)continue;
        await shell.trashItem(full);affected++;recycledBytes+=c.bytes;
      }catch{}
    }
        invalidateHostStorage();await audit('temp_cleanup','completed',String(affected));return result(!isActive()?'cancelled':affected===candidates.length?'completed':'failed',{affected,bytes:recycledBytes});
  });
}
