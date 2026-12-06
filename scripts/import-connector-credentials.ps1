# Local operator only. Never emit raw source, credential values, or exception text.
param([switch]$RemovePlaintext)
$ErrorActionPreference='Stop'
try {
  Add-Type -AssemblyName System.Security
  $downloads=Join-Path $env:USERPROFILE 'Downloads'
  $files=@(Get-ChildItem -LiteralPath $downloads -File | Where-Object {$_.Name -match '^tomny-connector-secrets-0412(?: \(\d+\))?\.txt$'} | Sort-Object LastWriteTime -Descending)
  if(!$files.Count){throw 'missing'}
  $latest=$files[0]
  if($latest.Length -lt 3000 -or $latest.Length -ne (($files | Measure-Object Length -Maximum).Maximum)){throw 'snapshot mismatch'}
  $raw=[IO.File]::ReadAllText($latest.FullName)
  $ids=[ordered]@{'asana-api'='1221165974347555';'asana-mcp'='1221165974347556';'slack'='12798360949078.12798390430918';'hubspot-mcp'='4cff42c3-44bf-457d-b036-f2ed219079c3'}
  $entries=[ordered]@{}
  foreach($id in $ids.Keys){
    $pattern='(?im)^\s*Client ID\s*:\s*'+[regex]::Escape($ids[$id])+'\s*\r?\n\s*Client Secret\s*:\s*(\S+)'
    $matchesFound=[regex]::Matches($raw,$pattern)
    if($matchesFound.Count -ne 1 -or $matchesFound[0].Groups[1].Value.Length -lt 12){throw 'invalid entry'}
    $entries[$id]=[ordered]@{clientId=$ids[$id];clientSecret=$matchesFound[0].Groups[1].Value}
  }
  $sign=[regex]::Matches($raw,'(?im)^\s*Signing Secret\s*:\s*(\S+)')
  if($sign.Count -ne 1 -or $sign[0].Groups[1].Value.Length -lt 12){throw 'missing signing secret'}
  $entries.slack.signingSecret=$sign[0].Groups[1].Value
  $entries.'asana-api'.redirect='urn:ietf:wg:oauth:2.0:oob'
  $entries.'asana-api'.scopes=@('tasks:read','tasks:write','projects:read','workspaces:read','users:read')
  $entries.'asana-mcp'.redirect='urn:ietf:wg:oauth:2.0:oob'
  $entries.'asana-mcp'.resource='https://mcp.asana.com/v2/mcp'
  $entries.slack.scopes=@('channels:read','channels:history','groups:read','groups:history','im:read','im:history','mpim:read','mpim:history','users:read','search:read','chat:write','files:read')
  $entries.slack.redirectPending=$true
  $entries.'hubspot-mcp'.redirectPending=$true
  $folder=Join-Path $env:LOCALAPPDATA 'TomnyPublisher'
  [IO.Directory]::CreateDirectory($folder)|Out-Null
  $target=Join-Path $folder 'connector-clients-v1.dpapi'
  if(Test-Path -LiteralPath $target){throw 'vault already exists; manual merge required'}
  $payload=[ordered]@{version=1;entries=$entries;sourceSnapshot=$raw}
  $json=$payload|ConvertTo-Json -Depth 10 -Compress
  $bytes=[Text.Encoding]::UTF8.GetBytes($json)
  $encrypted=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
  $tmp=$target+'.'+[Guid]::NewGuid().ToString('N')+'.tmp'
  try{
    [IO.File]::WriteAllBytes($tmp,$encrypted)
    $check=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($tmp),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    if([Text.Encoding]::UTF8.GetString($check) -cne $json){throw 'roundtrip'}
    [IO.File]::Move($tmp,$target)
    $check=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($target),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    if([Text.Encoding]::UTF8.GetString($check) -cne $json){throw 'durable roundtrip'}
  }finally{if(Test-Path -LiteralPath $tmp){Remove-Item -LiteralPath $tmp -Force}}
  Write-Output 'Verified: 4 app credentials + Slack signing secret; DPAPI CurrentUser durable roundtrip; encrypted original snapshot retained.'
  if($RemovePlaintext){
    foreach($file in $files){Remove-Item -LiteralPath $file.FullName -Force}
    $remaining=@(Get-ChildItem -LiteralPath $downloads -File | Where-Object {$_.Name -match '^tomny-connector-secrets-0412(?: \(\d+\))?\.txt$'})
    if($remaining.Count){throw 'remaining plaintext'}
    Write-Output ('Plaintext files removed: '+$files.Count+'; remaining: 0')
  }
  Write-Output 'Local encrypted provisioning vault only; provider runtime/Cloud import still required.'
}catch{Write-Output 'IMPORT_FAILED: stopped safely; inspect local vault/source presence without displaying credentials.';exit 1}
