# Run locally in Windows PowerShell under the same Windows user as the broker.
# No provider calls; no credentials in arguments, environment, output or plaintext files.
[CmdletBinding(DefaultParameterSetName='Register')]
param(
 [Parameter(Mandatory=$true,ParameterSetName='Register')]
 [ValidateSet('outlook','dropbox','notion','discord','trello','telegram')][string]$Provider,
 [Parameter(ParameterSetName='Register')][switch]$Replace,
 [Parameter(Mandatory=$true,ParameterSetName='SelfTest')][switch]$SelfTest
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$utf8=New-Object System.Text.UTF8Encoding($false,$true)
$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser
function Read-Vault([string]$Path){
 if(!(Test-Path -LiteralPath $Path)){return [pscustomobject]@{version=1;entries=[pscustomobject]@{}}}
 $raw=[IO.File]::ReadAllBytes($Path)
 if($raw.Length -gt 1048576){throw 'Invalid vault size'}
 $plain=$null
 try{
  $plain=[Security.Cryptography.ProtectedData]::Unprotect($raw,$null,$scope)
  $v=$utf8.GetString($plain)|ConvertFrom-Json
  if($null -eq $v -or $v.version -ne 1 -or $v.entries -isnot [pscustomobject]){throw 'Invalid vault schema'}
  return $v
 }finally{if($null -ne $plain){[Array]::Clear($plain,0,$plain.Length)}}
}
function Save-Entry([string]$Path,[string]$Id,[string]$ClientId,[string]$ClientSecret,[bool]$AllowReplace){
  if($Id -cnotin @('outlook','dropbox','notion','discord','trello','telegram')){throw 'Invalid provider'}
 if($Id -eq 'telegram'){
  if($ClientId -ne '' -or $ClientSecret.Length -gt 256 -or $ClientSecret -cnotmatch '^[0-9]{5,16}:[A-Za-z0-9_-]{30,}$'){throw 'Invalid bot credential'}
 }elseif([string]::IsNullOrWhiteSpace($ClientId) -or $ClientId.Length -gt 512 -or $ClientId -match '\s' -or $ClientSecret.Length -lt 12 -or $ClientSecret.Length -gt 1024 -or $ClientSecret -match '\s'){throw 'Invalid credentials'}
 $dir=[IO.Path]::GetDirectoryName($Path)
 [IO.Directory]::CreateDirectory($dir)|Out-Null
 $lock=$null;$plain=$null;$tmp=$null;$backup=$null
 try{
  $lock=[IO.File]::Open($Path+'.write-lock',[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
  $existed=[IO.File]::Exists($Path)
  $before=if($existed){[Convert]::ToBase64String([IO.File]::ReadAllBytes($Path))}else{$null}
  $v=Read-Vault $Path
  $old=$v.entries.PSObject.Properties[$Id]
  if($null -ne $old -and !$AllowReplace){throw 'Entry already exists'}
    $entry=if($Id -eq 'telegram'){[pscustomobject]@{botToken=$ClientSecret}}else{[pscustomobject]@{clientId=$ClientId;clientSecret=$ClientSecret}}
  if($null -eq $old){$v.entries|Add-Member -NotePropertyName $Id -NotePropertyValue $entry}else{$old.Value=$entry}
  $plain=$utf8.GetBytes(($v|ConvertTo-Json -Compress -Depth 32))
  $encrypted=[Security.Cryptography.ProtectedData]::Protect($plain,$null,$scope)
  if($encrypted.Length -gt 1048576){throw 'Invalid vault size'}
  $tmp=$Path+'.'+[Guid]::NewGuid().ToString('N')+'.tmp'
  [IO.File]::WriteAllBytes($tmp,$encrypted)
  $verified=Read-Vault $tmp
    $saved=$verified.entries.PSObject.Properties[$Id].Value
  if($Id -eq 'telegram'){if($saved.botToken -cne $ClientSecret -or $saved.PSObject.Properties.Count -ne 1){throw 'Verification failed'}}
  elseif($saved.clientId -cne $ClientId -or $saved.clientSecret -cne $ClientSecret){throw 'Verification failed'}
  if($existed){
   if(![IO.File]::Exists($Path) -or [Convert]::ToBase64String([IO.File]::ReadAllBytes($Path)) -cne $before){throw 'Vault changed; stop'}
   $backup=$Path+'.'+[Guid]::NewGuid().ToString('N')+'.encrypted-backup'
   [IO.File]::Replace($tmp,$Path,$backup)
   [IO.File]::Delete($backup)
  }else{[IO.File]::Move($tmp,$Path)}
 }finally{
  if($null -ne $plain){[Array]::Clear($plain,0,$plain.Length)}
  if($null -ne $tmp -and [IO.File]::Exists($tmp)){[IO.File]::Delete($tmp)}
  if($null -ne $lock){$lock.Dispose()}
 }
}
function Reveal-Masked([Security.SecureString]$Value){
 $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
 try{return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}
 finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
}
function Assert-True([bool]$Condition){if(!$Condition){throw 'Self-test assertion'}}
if($SelfTest){
 # Only temporary, random fixture credentials. Never opens the operator vault.
 $dir=Join-Path ([IO.Path]::GetTempPath()) ('tomny-d067-test-'+[Guid]::NewGuid().ToString('N'))
 $p=Join-Path $dir 'fixture.dpapi'
 try{
  $id=[Guid]::NewGuid().ToString();$first=[Guid]::NewGuid().ToString();$second=[Guid]::NewGuid().ToString()
    [IO.Directory]::CreateDirectory($dir)|Out-Null
  # Simulate an existing unrelated provider, preserving its extra metadata.
  $legacy=[pscustomobject]@{version=1;entries=[pscustomobject]@{fixture_other=[pscustomobject]@{clientId=$id;clientSecret=$first;extra='keep'}}}
  $legacyBytes=$utf8.GetBytes(($legacy|ConvertTo-Json -Compress -Depth 8))
  try{[IO.File]::WriteAllBytes($p,[Security.Cryptography.ProtectedData]::Protect($legacyBytes,$null,$scope))}finally{[Array]::Clear($legacyBytes,0,$legacyBytes.Length)}
  Save-Entry $p 'outlook' $id $first $false

  Assert-True ((Read-Vault $p).entries.outlook.clientSecret -ceq $first)
  Save-Entry $p 'dropbox' $id $second $false
  Assert-True ((Read-Vault $p).entries.outlook.clientSecret -ceq $first)
  $blocked=$false;try{Save-Entry $p 'outlook' $id $second $false}catch{$blocked=$true};Assert-True $blocked
  Save-Entry $p 'outlook' $id $second $true
  Save-Entry $p 'notion' $id $first $false
  $v=Read-Vault $p
  Assert-True ($v.entries.outlook.clientSecret -ceq $second -and $v.entries.dropbox.clientSecret -ceq $second -and $v.entries.notion.clientSecret -ceq $first)
  $blob=[IO.File]::ReadAllBytes($p)
    Assert-True ($v.entries.fixture_other.clientSecret -ceq $first -and $v.entries.fixture_other.extra -ceq 'keep')
  Assert-True (![Text.Encoding]::ASCII.GetString($blob).Contains($first))
    Save-Entry $p 'discord' $id $first $false
  Save-Entry $p 'trello' $id $second $false
  $bot=('12345'+':'+[Guid]::NewGuid().ToString('N'))
  Save-Entry $p 'telegram' '' $bot $false
  $v=Read-Vault $p
  Assert-True ($v.entries.discord.clientSecret -ceq $first -and $v.entries.trello.clientSecret -ceq $second -and $v.entries.telegram.botToken -ceq $bot)
  Assert-True ($null -eq $v.entries.telegram.PSObject.Properties['clientId'] -and $null -eq $v.entries.telegram.PSObject.Properties['clientSecret'])
  $blocked=$false;try{Save-Entry $p 'telegram' $id $first $true}catch{$blocked=$true};Assert-True $blocked
  $blocked=$false;try{Save-Entry $p 'telegram' '' 'invalid' $true}catch{$blocked=$true};Assert-True $blocked
  $blocked=$false;try{Save-Entry $p 'telegram' '' $bot $false}catch{$blocked=$true};Assert-True $blocked
  Assert-True (![Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($p)).Contains($bot))
  $blocked=$false;try{Save-Entry $p 'notion' $id 'short' $true}catch{$blocked=$true};Assert-True $blocked
  $bad=Join-Path $dir 'corrupt.dpapi';[IO.File]::WriteAllBytes($bad,[byte[]]@(1,2,3))
  $blocked=$false;try{Save-Entry $bad 'notion' $id $first $false}catch{$blocked=$true};Assert-True $blocked
  Assert-True ([Convert]::ToBase64String([IO.File]::ReadAllBytes($bad)) -eq 'AQID')
  Write-Output 'PASS isolated DPAPI registration self-test (preserve, replace, reject, corrupt vault, encrypted bytes)'
 }catch{Write-Output 'FAIL isolated DPAPI registration self-test';exit 1}
 finally{if([IO.Directory]::Exists($dir)){[IO.Directory]::Delete($dir,$true)}}
 exit 0
}
$maskedId=$null;$maskedSecret=$null;$clientId=$null;$clientSecret=$null
try{
 $path=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'TomnyPublisher\connector-clients-v1.dpapi'
  if($Provider -eq 'telegram'){
  $clientId='';$maskedSecret=Read-Host 'Bot token (masked)' -AsSecureString
 }else{
  $maskedId=Read-Host 'Client ID / App key (masked)' -AsSecureString
  $maskedSecret=Read-Host 'Client secret / App secret (masked)' -AsSecureString
  $clientId=Reveal-Masked $maskedId
 }
 $clientSecret=Reveal-Masked $maskedSecret
 Save-Entry $path $Provider.ToLowerInvariant() $clientId $clientSecret ([bool]$Replace)
 Write-Output ('PASS '+$Provider+' saved to CurrentUser DPAPI; broker reload required separately')
}catch{Write-Output 'Registration not confirmed. Check input, existing entry, vault health and concurrent writer locally; never print credentials.';exit 1}
finally{
 if($null -ne $maskedId){$maskedId.Dispose()}
 if($null -ne $maskedSecret){$maskedSecret.Dispose()}
 $clientId=$null;$clientSecret=$null
}
