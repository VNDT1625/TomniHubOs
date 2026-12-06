# Explicit owner allowlist only. No reparse traversal, no process stop, no user data.
param([switch]$MeasureOnly)
$ErrorActionPreference='Stop'
$cacheNames=@('Cache','Code Cache','GPUCache','DawnCache','DawnGraphiteCache','DawnWebGPUCache','ShaderCache','GrShaderCache')
$groups=[ordered]@{
 'Electron cache'=@((Join-Path $env:LOCALAPPDATA 'electron\Cache'))+@($cacheNames|ForEach-Object {Join-Path $env:APPDATA ('Electron\'+$_)})
 'Tomny Dev Cache'=@(foreach($profile in @('Tomny-Dev','Tomny-Dev-2')){foreach($name in $cacheNames){Join-Path $env:APPDATA ($profile+'\'+$name)}})
 'Electron Builder cache'=@((Join-Path $env:LOCALAPPDATA 'electron-builder\Cache'))
 'npm cache'=@((Join-Path $env:LOCALAPPDATA 'npm-cache\_cacache'),(Join-Path $env:APPDATA 'npm-cache\_cacache'))
}
function IsSafe([string]$p){
 if(![IO.Path]::IsPathRooted($p) -or [IO.Path]::GetPathRoot($p) -ine 'C:\'){return $false}
 $current=$p
 while($current){
  $item=Get-Item -LiteralPath $current -Force -ErrorAction SilentlyContinue
  if(!$item -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){return $false}
  $parent=Split-Path -Parent $current
  if(!$parent -or $parent -eq $current){break}
  $current=$parent
 }
 return $true
}
function Visit([string]$dir,[hashtable]$t){
 foreach($entry in @(Get-ChildItem -LiteralPath $dir -Force -ErrorAction SilentlyContinue)){
  if($entry.Attributes -band [IO.FileAttributes]::ReparsePoint){$t.skipped++;continue}
  if($entry.PSIsContainer){Visit $entry.FullName $t;continue}
     $t.totalBytes += [long]$entry.Length
   if($MeasureOnly){$t.measured++;continue}
   # Recent and locked caches remain in place; no force-unlock or process shutdown.
  if($entry.LastWriteTimeUtc -gt [DateTime]::UtcNow.AddHours(-1)){$t.skipped++;continue}
  try{
   $current=Get-Item -LiteralPath $entry.FullName -Force -ErrorAction Stop
   if($current.PSIsContainer -or ($current.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $current.LastWriteTimeUtc -gt [DateTime]::UtcNow.AddHours(-1)){$t.skipped++;continue}
   $bytes=[long]$current.Length
   Remove-Item -LiteralPath $current.FullName -ErrorAction Stop
   $t.removed++;$t.bytes+=$bytes
  }catch{$t.skipped++}
 }
}
foreach($group in $groups.Keys){
 $t=@{removed=0;bytes=[long]0;skipped=0;totalBytes=[long]0;measured=0}
 $before=(Get-PSDrive C).Free
 foreach($dir in $groups[$group]){
  if((Test-Path -LiteralPath $dir -PathType Container) -and (IsSafe $dir)){Visit $dir $t}
 }
 $after=(Get-PSDrive C).Free
 [pscustomobject]@{Group=$group;DeletedFiles=$t.removed;LogicalBytes=$t.bytes;TotalCacheBytes=$t.totalBytes;MeasuredFiles=$t.measured;MeasureOnly=[bool]$MeasureOnly;Skipped=$t.skipped;DiskFreeDelta=$after-$before;FreeBytes=$after}|ConvertTo-Json -Compress
}
