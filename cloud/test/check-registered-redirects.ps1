# Read-only DPAPI registration snapshot. Output fixed statuses, never secret or raw snapshot.
$ErrorActionPreference='Stop'
try {
 Add-Type -AssemblyName System.Security
 $p=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'TomnyPublisher\connector-clients-v1.dpapi'
 $bytes=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($p),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
 $v=[Text.Encoding]::UTF8.GetString($bytes)|ConvertFrom-Json
 if($v.version -ne 1){throw 'invalid'}
 foreach($id in @('asana-mcp','asana-api','slack','hubspot-mcp')){
  $e=$v.entries.PSObject.Properties[$id]
  $expected=if($id -eq 'hubspot-mcp'){'https://omni-mcp.xyz/oauth/callback/hubspot'}else{'https://omni-mcp.xyz/v1/oauth-mcp/callback'}
  $status='MISSING'
  if($e){
   $status=if($e.Value.redirectPending -eq $true){'PENDING'}elseif($e.Value.redirect -ceq $expected){'SNAPSHOT_MATCH'}elseif($e.Value.redirect -ceq 'urn:ietf:wg:oauth:2.0:oob'){'SNAPSHOT_OOB_MISMATCH'}else{'SNAPSHOT_NOT_VERIFIED'}
  }
  "$($id): $status"
 }
} catch {'Redirect metadata check: FAILED';exit 1}
