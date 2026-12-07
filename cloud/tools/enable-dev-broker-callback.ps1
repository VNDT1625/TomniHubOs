# Operator-only local Dev broker switch. Never modifies production, tunnel, TLS or vault.
param([Parameter(Mandatory=$true)][switch]$RedirectsVerified,[switch]$ReloadVerified)
$ErrorActionPreference='Stop'
if(!$RedirectsVerified){throw 'Provider redirects must be verified first.'}
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
Set-Location -LiteralPath $root
$brokerPath=Join-Path $root 'cloud\src\dev-broker.mjs'
$node=(Get-Command node.exe -ErrorAction Stop).Source
function Read-Broker {
  $lines=@(& $node --no-warnings cloud/test/check-running-dev-broker.mjs)
  if($LASTEXITCODE -ne 0){throw 'Existing local HTTPS broker check failed.'}
  $lines | Write-Host
  return ($lines -match 'public callback ready=true').Count -gt 0
}
function Check-Callbacks {
  & $node cloud/test/check-public-broker-callbacks.mjs
  if($LASTEXITCODE -ne 0){throw 'Public callback check failed.'}
}
function Get-VerifiedBroker {
  $listeners=@(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 18443 -State Listen -ErrorAction SilentlyContinue)
  if($listeners.Count -ne 1){throw 'Expected exactly one Dev broker listener.'}
  $proc=Get-CimInstance Win32_Process -Filter ('ProcessId='+$listeners[0].OwningProcess)
  if(!$proc -or $proc.Name -ne 'node.exe' -or !$proc.CommandLine -or
     $proc.CommandLine.IndexOf($brokerPath,[StringComparison]::OrdinalIgnoreCase) -lt 0){
    throw 'Listener identity is not the repository Dev broker; nothing stopped.'
  }
  return $proc
}
function Stop-VerifiedBroker {
  $proc=Get-VerifiedBroker
    $deadline=[DateTime]::UtcNow.AddSeconds(15)
  do {
    $connections=@(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 18443 -State Established -ErrorAction SilentlyContinue)
    if($connections.Count -eq 0){break}
    Start-Sleep -Milliseconds 750
  } while([DateTime]::UtcNow -lt $deadline)
  if($connections.Count -ne 0){throw 'Broker has active sockets; refuse restart.'}
    if($ReloadVerified){
    & $node --no-warnings cloud/tools/inspect-dev-oauth-diagnostics.mjs --require-idle
    if($LASTEXITCODE -ne 0){throw 'Pending OAuth or unavailable database; refuse reload.'}
    if(@(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 18443 -State Established -ErrorAction SilentlyContinue).Count -ne 0){throw 'Broker active sockets changed; refuse reload.'}
  }
  $verified=Get-VerifiedBroker
  if($verified.ProcessId -ne $proc.ProcessId -or $verified.CreationDate -ne $proc.CreationDate){throw 'Broker identity changed; nothing stopped.'}
  # Windows does not provide a graceful Unix SIGTERM for a detached Node process.
  # Only this verified local listener is stopped; SQLite transactional data is retained.
  Write-Host ('Stopping verified Dev broker PID '+$proc.ProcessId)
  Stop-Process -Id $proc.ProcessId -ErrorAction Stop
  Wait-Process -Id $proc.ProcessId -Timeout 15 -ErrorAction SilentlyContinue
}
function Start-Broker([string]$ready) {
  $env:TOMNY_DEV_BROKER_PUBLIC_CALLBACK_READY=$ready
  & $node cloud/src/start-dev-broker.mjs
  if($LASTEXITCODE -ne 0){throw 'Dev broker launcher failed.'}
}
Check-Callbacks
$wasReady=Read-Broker
if($wasReady -and !$ReloadVerified){Write-Host 'Dev broker already enabled.';exit 0}
# Explicit reload is only safe with the OAuth operator paused and no pending grants or sockets.
if($ReloadVerified){Write-Host 'Operator-confirmed Dev reload requested; checking pending OAuth and sockets.'}
$before=Get-VerifiedBroker
Stop-VerifiedBroker
try {
  Start-Broker 'true'
  if(!(Read-Broker)){throw 'Dev gate did not enable.'}
  Check-Callbacks
  $after=Get-VerifiedBroker
  Write-Host ('DEV_CALLBACK_READY_TRUE PID '+$after.ProcessId+' (previous '+$before.ProcessId+')')
} catch {
  Write-Host 'Enable failed; attempt to restore local Dev broker with gate false.'
  try {
    $listener=@(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 18443 -State Listen -ErrorAction SilentlyContinue)
    if($listener.Count -gt 0){Stop-VerifiedBroker}
    Start-Broker 'false'
    if(Read-Broker){throw 'Rollback gate not false.'}
    Write-Host 'DEV_CALLBACK_READY_FALSE restored.'
  } catch {Write-Host 'Rollback could not be verified; operator intervention required.'}
  exit 1
} finally {Remove-Item Env:TOMNY_DEV_BROKER_PUBLIC_CALLBACK_READY -ErrorAction SilentlyContinue}
