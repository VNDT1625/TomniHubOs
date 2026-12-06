# Restart only the repository's Electron development app, not arbitrary Electron apps.
[CmdletBinding()]
param(
        [switch]$Inspect,
    [switch]$BrokerDev,
    [switch]$Worker,
    [int]$TargetPid = 0,
    [long]$TargetCreated = 0
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..')).TrimEnd('\')
$modules = Join-Path $root 'node_modules'
$viteExe = Join-Path $modules '.bin\electron-vite.exe'
$log = Join-Path $root '.tomni\dev-services\desktop-restart.log'

function Get-TomnyTargets {
    $all = @(Get-CimInstance Win32_Process)
    $byId = @{}
    foreach ($p in $all) { $byId[[int]$p.ProcessId] = $p }
    foreach ($p in $all) {
        if ($p.Name -ne 'electron.exe' -or !$p.ExecutablePath -or
            !$p.ExecutablePath.StartsWith($modules + '\', [StringComparison]::OrdinalIgnoreCase) -or
            $p.CommandLine -match '--type=') { continue }
        # Accept only the dev supervisor and config of this repository.
        $parent = $byId[[int]$p.ParentProcessId]
        $supervisor = if ($parent) { $byId[[int]$parent.ParentProcessId] }
        if (!$supervisor -or $supervisor.ExecutablePath -ne $viteExe -or
            $supervisor.CommandLine -notmatch '\sdev(?:\s|$)' -or
            $supervisor.CommandLine -notmatch 'packages[\\/]desktop[\\/]electron\.vite\.config\.ts') { continue }
        [pscustomobject]@{
            Id = [int]$p.ProcessId
            Created = $p.CreationDate.Ticks
            SupervisorId = [int]$supervisor.ProcessId
            SupervisorCreated = $supervisor.CreationDate.Ticks
        }
    }
}

function Write-Receipt([string]$message) {
    $line = ('{0} {1}' -f [DateTime]::UtcNow.ToString('o'), $message)
    Write-Output $line
    if ($Worker) {
        [void][IO.Directory]::CreateDirectory((Split-Path -Parent $log))
        Add-Content -LiteralPath $log -Value $line -Encoding UTF8
    }
}

function Invoke-Restart {
    $targets = @(Get-TomnyTargets)
    if ($targets.Count -ne 1) { throw 'Expected exactly one repository-owned Tomny dev app; nothing changed.' }
    $target = $targets[0]
    if ($target.Id -ne $TargetPid -or $target.Created -ne $TargetCreated) {
        throw 'Tomny process changed after scheduling; nothing changed.'
    }
    if (!(Test-Path -LiteralPath $viteExe -PathType Leaf)) { throw 'Dev launcher not found; nothing changed.' }
    $appProcess = Get-Process -Id $target.Id
    if (!$appProcess.CloseMainWindow()) { throw 'Tomny has no closable window; no forced termination performed.' }
    Write-Receipt 'Graceful close requested.'
    if (!$appProcess.WaitForExit(30000)) { throw 'Tomny did not exit; no forced termination performed.' }

    # Some dev supervisors restart on child exit. Never launch a duplicate.
    Start-Sleep -Seconds 3
    $replacement = @(Get-TomnyTargets)
    if ($replacement.Count -eq 1 -and $replacement[0].Id -ne $target.Id) {
        Write-Receipt ('Tomny restarted by existing supervisor (PID {0}).' -f $replacement[0].Id)
        return
    }
    if ($replacement.Count -ne 0) { throw 'Unexpected app count; refusing duplicate launch.' }
    $oldSupervisor = Get-CimInstance Win32_Process -Filter ('ProcessId={0}' -f $target.SupervisorId)
    if ($oldSupervisor -and $oldSupervisor.CreationDate.Ticks -eq $target.SupervisorCreated) {
        # App already exited cleanly; only retire its verified development supervisor.
        Stop-Process -Id $target.SupervisorId -ErrorAction Stop
        Wait-Process -Id $target.SupervisorId -Timeout 10 -ErrorAction SilentlyContinue
    }
    if (@(Get-TomnyTargets).Count -ne 0) { throw 'Another Tomny instance appeared; refusing duplicate launch.' }
        if ($BrokerDev) {
        # Explicit opt-in for this new Dev process only; no user/system env changes.
        $env:TOMNY_LOCAL_BROKER_DEV = 'true'
        Write-Receipt 'Launching Desktop with local Dev broker opt-in.'
    }
    Start-Process -FilePath $viteExe -ArgumentList @('dev', '--config', 'packages/desktop/electron.vite.config.ts') -WorkingDirectory $root -WindowStyle Minimized
    $deadline = [DateTime]::UtcNow.AddSeconds(120)
    do {
        Start-Sleep -Seconds 2
        $replacement = @(Get-TomnyTargets)
        if ($replacement.Count -eq 1) {
            Write-Receipt ('Tomny process started (PID {0}); MCP readiness must be verified separately.' -f $replacement[0].Id)
            return
        }
    } while ([DateTime]::UtcNow -lt $deadline)
    throw 'Tomny restart launched but app process readiness could not be verified.'
}

if ($Worker) {
    $mutex = New-Object System.Threading.Mutex($false, 'Local\TomnyDevDesktopRestart')
    $locked = $false
    try {
        $locked = $mutex.WaitOne(0)
        if (!$locked) { throw 'Another Tomny restart is already running.' }
        Write-Receipt 'Restart worker started.'
        Invoke-Restart
    } catch {
        Write-Receipt ('FAILED: ' + $_.Exception.Message)
        exit 1
    } finally {
        if ($locked) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
    exit 0
}

$targets = @(Get-TomnyTargets)
if ($targets.Count -ne 1) { throw 'Expected exactly one repository-owned Tomny dev app; nothing changed.' }
$target = $targets[0]
if ($Inspect) {
    Write-Output ('INSPECT: Tomny PID {0}; dev supervisor PID {1}. No process stopped.' -f $target.Id, $target.SupervisorId)
    exit 0
}
# The restart worker must not depend on an open MCP request or the app being restarted.
$ps = Join-Path $PSHOME 'powershell.exe'
if (!(Test-Path -LiteralPath $ps)) { $ps = (Get-Process -Id $PID).Path }
$arguments = @('-NoProfile', '-File', ('"' + $PSCommandPath + '"'), '-Worker', '-TargetPid', $target.Id, '-TargetCreated', $target.Created)
if ($BrokerDev) { $arguments += '-BrokerDev' }
Start-Process -FilePath $ps -ArgumentList $arguments -WorkingDirectory $root -WindowStyle Hidden
Write-Output 'Restart worker started. MCP may disconnect; check .tomni/dev-services/desktop-restart.log after reconnecting.'
