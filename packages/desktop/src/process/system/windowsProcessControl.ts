import { execFile } from 'node:child_process';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProcessControlRequest, ProcessControlResult } from './systemInfoTypes';

const actions = new Set(['end', 'endTree', 'high', 'aboveNormal', 'normal', 'belowNormal', 'low']);
type Target = { pid: number; name: string; started: string };
type Reply = { code: ProcessControlResult['code']; affected: number; targets?: Target[] };
type Run = (request: ProcessControlRequest, approved?: Target[]) => Promise<Reply>;
type Deps = {
  platform: string;
  run: Run;
  confirm: (request: ProcessControlRequest, targets: Target[]) => Promise<boolean>;
  audit: (entry: object) => Promise<void>;
};
const result = (code: ProcessControlResult['code'], affected = 0): ProcessControlResult => ({
  ok: code === 'done', code, affected,
});
export function validProcessRequest(value: unknown): value is ProcessControlRequest {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<ProcessControlRequest>;
  return Number.isSafeInteger(r.pid) && (r.pid ?? 0) > 4 && (r.pid ?? 0) <= 2147483647 &&
    typeof r.action === 'string' && actions.has(r.action);
}
function validTargets(value: unknown): value is Target[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 128 &&
    value.every(t => t && Number.isSafeInteger(t.pid) && t.pid > 4 && typeof t.name === 'string' &&
      t.name.length <= 260 && typeof t.started === 'string' && /^\d{1,20}$/.test(t.started)) &&
    new Set(value.map(t => t.pid)).size === value.length;
}

/** Serialize requests and require an independent native confirmation before mutation. */
export function createWindowsProcessController(deps: Deps) {
  let busy = false;
  return async (request: unknown): Promise<ProcessControlResult> => {
    if (deps.platform !== 'win32') return result('unsupported');
    if (!validProcessRequest(request)) return result('protected');
    if (busy) return result('busy');
    busy = true;
    let affected = 0;
    const log = (phase: string, extra: object = {}) =>
      deps.audit({ at: new Date().toISOString(), pid: request.pid, action: request.action, phase, ...extra });
    try {
      await log('requested');
      const preview = await deps.run(request);
      if (preview.code !== 'done' || !validTargets(preview.targets) ||
          !preview.targets.some(t => t.pid === request.pid)) {
        const code = preview.code === 'done' ? 'failed' : preview.code;
        await log(code);
        return result(code);
      }
      if (!(await deps.confirm(request, preview.targets))) {
        await log('cancelled');
        return result('cancelled');
      }
      // Audit must be available before anything can change.
      await log('approved', { targets: preview.targets.map(t => t.pid) });
      const executed = await deps.run(request, preview.targets);
      affected = executed.affected;
      await log(executed.code, { affected });
      return result(executed.code, affected);
    } catch {
      return result('failed', affected);
    } finally {
      busy = false;
    }
  };
}

// Fixed script; only a base64-encoded JSON data envelope is supplied by Main.
// No user-controlled shell fragments or command lines are executed.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$r = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)))
$affected = 0
$opened = @()
function Reply($code, $targets = $null) {
  @{ code = $code; affected = $affected; targets = $targets } | ConvertTo-Json -Compress -Depth 5
}
try {
  $rows = @(Get-CimInstance Win32_Process)
  $byId = @{}
  foreach ($row in $rows) { $byId[[int]$row.ProcessId] = $row }
  $rootId = [int]$r.pid
  if (!$byId.ContainsKey($rootId)) { Reply 'changed'; return }
  $blocked = @{}
  $blocked[[int]$r.mainPid] = $true
  # Protect the desktop, all descendants and its ancestor chain.
  do {
    $added = $false
    foreach ($row in $rows) {
      $id = [int]$row.ProcessId
      if (!$blocked.ContainsKey($id) -and $blocked.ContainsKey([int]$row.ParentProcessId)) {
        $blocked[$id] = $true; $added = $true
      }
    }
  } while ($added)
  $ancestor = [int]$r.mainPid
  while ($byId.ContainsKey($ancestor)) {
    $parentId = [int]$byId[$ancestor].ParentProcessId
    if ($parentId -le 4 -or $blocked.ContainsKey($parentId)) { break }
    $blocked[$parentId] = $true
    $ancestor = $parentId
  }
  $ids = [System.Collections.Generic.List[int]]::new()
  $ids.Add($rootId)
  if ($r.action -eq 'endTree') {
    for ($i = 0; $i -lt $ids.Count; $i++) {
      foreach ($row in $rows) {
        $id = [int]$row.ProcessId
        if ([int]$row.ParentProcessId -eq $ids[$i] -and !$ids.Contains($id)) {
          $ids.Add($id)
          if ($ids.Count -gt 128) { Reply 'protected'; return }
        }
      }
    }
  }
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $session = [Diagnostics.Process]::GetCurrentProcess().SessionId
  $windows = [IO.Path]::GetFullPath($env:windir).TrimEnd('\') + '\'
  $targets = @()
  foreach ($id in $ids) {
    $row = $byId[$id]
    if ($id -le 4 -or $blocked.ContainsKey($id) -or !$row.ExecutablePath -or
        $row.Name -match '^(tomn[yi].*|omniagent.*|msmpeng|securityhealth.*|lsass|csrss|wininit|winlogon|services|smss|svchost|system|registry|dwm|explorer)\.exe$') {
      Reply 'protected'; return
    }
    $exe = [IO.Path]::GetFullPath($row.ExecutablePath)
    if ($exe.StartsWith($windows, [StringComparison]::OrdinalIgnoreCase) -or
        $exe -eq $r.mainExe -or [int]$row.SessionId -ne $session -or $session -eq 0) {
      Reply 'protected'; return
    }
    $owner = Invoke-CimMethod -InputObject $row -MethodName GetOwnerSid
    if ($owner.ReturnValue -ne 0 -or $owner.Sid -ne $sid) { Reply 'protected'; return }
    $p = [Diagnostics.Process]::GetProcessById($id)
    $opened += $p
    # Keep a handle open and record creation identity, not only PID.
    $null = $p.Handle
    if ($p.HasExited -or $p.MainModule.FileName -ne $exe) { Reply 'changed'; return }
    $targets += @{ pid = $id; name = [string]$row.Name; started = [string]$p.StartTime.ToUniversalTime().Ticks }
  }
  if ($null -eq $r.approved) { Reply 'done' $targets; return }
  $approved = @($r.approved)
  if ($approved.Count -ne $targets.Count) { Reply 'changed'; return }
  foreach ($target in $targets) {
    $match = @($approved | Where-Object { $_.pid -eq $target.pid -and $_.started -ceq $target.started -and $_.name -ceq $target.name })
    if ($match.Count -ne 1) { Reply 'changed'; return }
  }
  # All targets have passed ownership, protection and identity checks.
  # Children first; never use taskkill /T on a changing, unvalidated tree.
  for ($i = $opened.Count - 1; $i -ge 0; $i--) {
    $p = $opened[$i]
    if ($p.HasExited) { Reply 'changed'; return }
    switch ($r.action) {
      'end' { $p.Kill() }
      'endTree' { $p.Kill() }
      'high' { $p.PriorityClass = 'High' }
      'aboveNormal' { $p.PriorityClass = 'AboveNormal' }
      'normal' { $p.PriorityClass = 'Normal' }
      'belowNormal' { $p.PriorityClass = 'BelowNormal' }
      'low' { $p.PriorityClass = 'Idle' }
      default { Reply 'protected'; return }
    }
    $affected++
  }
  Reply 'done'
} catch { Reply 'failed' }
finally { foreach ($p in $opened) { $p.Dispose() } }
`;

export const runWindowsProcessAction: Run = (request, approved) => new Promise((resolve, reject) => {
  const envelope = Buffer.from(JSON.stringify({ ...request, approved: approved ?? null,
    mainPid: process.pid, mainExe: process.execPath }), 'utf8').toString('base64');
  const script = "$payload = '" + envelope + "'\n" + SCRIPT;
  execFile('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')], {
    encoding: 'utf8', windowsHide: true, timeout: 20000, maxBuffer: 256 * 1024,
  }, (error, stdout) => {
    if (error) { reject(error); return; }
    try {
      const reply = JSON.parse(stdout) as Reply;
      if (!['done', 'protected', 'changed', 'failed'].includes(reply.code) ||
          !Number.isSafeInteger(reply.affected) || reply.affected < 0 || reply.affected > 128) throw new Error('Invalid response');
      resolve(reply);
    } catch (e) { reject(e); }
  });
});

export const processControlAudit = (dataDir: string) => (entry: object): Promise<void> =>
  appendFile(join(dataDir, 'system-process-actions.jsonl'), JSON.stringify(entry) + '\n', { encoding: 'utf8', mode: 0o600 });
