$ErrorActionPreference = 'Stop'
$env:NODE_OPTIONS = '--max-old-space-size=12288'
$out = Join-Path $env:TEMP 'social-s4f-root-tsc.stdout.log'
$err = Join-Path $env:TEMP 'social-s4f-root-tsc.stderr.log'
$code = Join-Path $env:TEMP 'social-s4f-root-tsc.exit'
$config = if ($args.Count -gt 0) { $args[0] } else { 'tsconfig.json' }
$p = Start-Process -FilePath 'C:\Program Files\nodejs\node.exe' -ArgumentList @('node_modules/typescript/bin/tsc','--noEmit','--pretty','false','-p',$config) -NoNewWindow -RedirectStandardOutput $out -RedirectStandardError $err -Wait -PassThru
[System.IO.File]::WriteAllText($code, [string]$p.ExitCode)
Write-Output ('TSC_EXIT=' + $p.ExitCode)
exit $p.ExitCode
