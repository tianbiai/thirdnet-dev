$ErrorActionPreference = 'Stop'

# Windows adapters (IIS site and Windows service): deploy, failed retry, failure unwinding,
# rollback, lock exclusivity, integrity checks and staging hygiene.
# IIS and service actions are recorded instead of executed (DEPLOY_TEST_MODE=1); the health
# command runs in a child PowerShell exactly as in production.

$frameworkDir = Split-Path -Parent $PSScriptRoot
$scripts = Join-Path $frameworkDir 'scripts'
$deployPs1 = Join-Path $scripts 'deploy.ps1'
$rollbackPs1 = Join-Path $scripts 'rollback.ps1'
$psExe = if ($PSVersionTable.PSVersion.Major -ge 6) { (Get-Process -Id $PID).Path } else { Join-Path $PSHOME 'powershell.exe' }

$rootBase = Join-Path $env:TEMP ("deploy win test " + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $rootBase | Out-Null
$env:DEPLOY_TEST_MODE = '1'
$cmdLog = Join-Path $rootBase 'commands.log'
$env:DEPLOY_TEST_COMMAND_LOG = $cmdLog

function Assert-Equal($actual, $expected, $message) {
  if ([string]$actual -ne [string]$expected) { throw "FAIL: $message expected [$expected] got [$actual]" }
}
function Assert-True($cond, $message) { if (-not $cond) { throw "FAIL: $message" } }
function Get-State($root, $component, $name) {
  $f = Join-Path (Join-Path $root 'state') ($component + '-' + $name + '.build')
  if (Test-Path -LiteralPath $f) { return ([System.IO.File]::ReadAllText($f)).Trim() }
  return ''
}
function Get-History($root, $component) {
  $f = Join-Path (Join-Path $root 'state') ($component + '-history.jsonl')
  if (Test-Path -LiteralPath $f) { return [System.IO.File]::ReadAllText($f) }
  return ''
}
function Get-Sha($file) { return (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant() }

function New-Zip($zip, $entryName, $content) {
  $src = Join-Path $rootBase ("zipsrc-" + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $src | Out-Null
  $file = Join-Path $src $entryName
  [System.IO.File]::WriteAllText($file, $content, (New-Object System.Text.UTF8Encoding($false)))
  if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
  Compress-Archive -LiteralPath $file -DestinationPath $zip
}

function New-Bundle($dir, $component, $appType, $cmd, $name) {
  if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
  New-Item -ItemType Directory -Path $dir | Out-Null
  $windows = if ($appType -eq 'windows-iis') { @{ appPool = $name } } else { @{ serviceName = $name } }
  $cfg = [ordered]@{
    project = 'demo'; component = $component; appType = $appType
    frameworkVersion = '2026.12.1'; keepReleases = 10
    healthcheck = @{ url = ''; command = $cmd; timeoutSeconds = 0; intervalSeconds = 0 }
    windows = $windows
  }
  [System.IO.File]::WriteAllText((Join-Path $dir 'project.json'), ($cfg | ConvertTo-Json -Depth 8), (New-Object System.Text.UTF8Encoding($false)))
  return $dir
}

function New-ReleaseJson($file, $component, $build, $appType, $artifact, $bundleArchive) {
  $rel = [ordered]@{
    project = 'demo'; component = $component; build = [int]$build; appType = $appType
    branch = '/trunk'; svnRevision = '100'; frameworkVersion = '2026.12.1'
    sha256 = (Get-Sha $artifact)
  }
  if ($bundleArchive) { $rel['deployBundleSha256'] = (Get-Sha $bundleArchive) }
  [System.IO.File]::WriteAllText($file, ($rel | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding($false)))
  return $file
}

function Invoke-Native($exe, $arguments) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $out = & $exe @arguments 2>&1
    $code = $LASTEXITCODE
  } finally { $ErrorActionPreference = $old }
  return @{ Code = $code; Output = ($out -join "`n") }
}

function Invoke-Deploy($root, $component, $build, $artifact, $releaseJson, $bundle) {
  return Invoke-Native $psExe @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $deployPs1, '-Project', 'demo', '-Component', $component, '-Env', 'prod', '-Build', "$build",
    '-Artifact', $artifact, '-ReleaseJson', $releaseJson, '-DeployBundle', $bundle, '-Root', $root)
}

function Invoke-Rollback($root, $component, $build) {
  return Invoke-Native $psExe @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $rollbackPs1, '-Project', 'demo', '-Component', $component, '-Env', 'prod', '-Build', "$build", '-Reason', 'test', '-Root', $root)
}

try {
  # ------------------------------------------------------------------ windows-iis
  $root = Join-Path $rootBase 'iis root'
  $zip1 = Join-Path $rootBase 'web-1.zip'; $zip2 = Join-Path $rootBase 'web-2.zip'
  $zip2b = Join-Path $rootBase 'web-2b.zip'; $zip3 = Join-Path $rootBase 'web-3.zip'
  $zip4 = Join-Path $rootBase 'web-4.zip'; $zip5 = Join-Path $rootBase 'web-5.zip'; $zip6 = Join-Path $rootBase 'web-6.zip'
  New-Zip $zip1 'index.html' 'v1'
  New-Zip $zip2 'index.html' 'v2'
  New-Zip $zip2b 'index.html' 'CHANGED'
  New-Zip $zip3 'index.html' 'v3'
  New-Zip $zip4 'index.html' 'v4'
  New-Zip $zip5 'index.html' 'v5'
  New-Zip $zip6 'index.html' 'v6'
  $bOk = New-Bundle (Join-Path $rootBase 'iis-b-ok') 'web' 'windows-iis' 'exit 0' 'DemoPool'
  $bFail = New-Bundle (Join-Path $rootBase 'iis-b-fail') 'web' 'windows-iis' 'exit 1' 'DemoPool'
  $bNative = New-Bundle (Join-Path $rootBase 'iis-b-native') 'web' 'windows-iis' 'cmd /c exit 3' 'DemoPool'
  $bQuote = New-Bundle (Join-Path $rootBase 'iis-b-quote') 'web' 'windows-iis' 'Write-Output "hello world"; exit 0' 'DemoPool'
  $r1 = New-ReleaseJson (Join-Path $rootBase 'r1.json') 'web' 1 'windows-iis' $zip1
  $r2 = New-ReleaseJson (Join-Path $rootBase 'r2.json') 'web' 2 'windows-iis' $zip2
  $r2b = New-ReleaseJson (Join-Path $rootBase 'r2b.json') 'web' 2 'windows-iis' $zip2b
  $r3 = New-ReleaseJson (Join-Path $rootBase 'r3.json') 'web' 3 'windows-iis' $zip3
  $r4 = New-ReleaseJson (Join-Path $rootBase 'r4.json') 'web' 4 'windows-iis' $zip4
  $r5 = New-ReleaseJson (Join-Path $rootBase 'r5.json') 'web' 5 'windows-iis' $zip5
  $r6 = New-ReleaseJson (Join-Path $rootBase 'r6.json') 'web' 6 'windows-iis' $zip6

  # staging leftovers of an interrupted run live under work/, never under releases/
  New-Item -ItemType Directory -Force -Path (Join-Path $root 'work\web\.stage-9.999') | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $root 'releases\web\7.tmp.1') | Out-Null

  $res = Invoke-Deploy $root 'web' 1 $zip1 $r1 $bOk
  Assert-Equal $res.Code 0 "iis deploy 1 should succeed: $($res.Output)"
  Assert-True (-not (Test-Path -LiteralPath (Join-Path $root 'work\web\.stage-9.999'))) 'stale stage dir under work must be cleaned'
  Assert-True (-not (Test-Path -LiteralPath (Join-Path $root 'releases\web\7.tmp.1'))) 'stale temp dir under releases must be cleaned'
  Assert-Equal (Get-State $root 'web' 'current') '1' 'iis current build after 1'
  Assert-Equal ([System.IO.File]::ReadAllText((Join-Path $root 'releases\web\current\index.html'))) 'v1' 'iis current content after 1'
  Assert-True (Test-Path -LiteralPath (Join-Path $root 'releases\web\1\release.json')) 'release metadata is kept with the release'
  Assert-True ((Get-Content $cmdLog -Raw) -match 'apppool stop DemoPool') 'iis stop command logged'
  Assert-True ((Get-Content $cmdLog -Raw) -match 'apppool start DemoPool') 'iis start command logged'
  Assert-True ((Get-History $root 'web') -match '"result":"success"') 'iis history success'
  $leftover = @(Get-ChildItem -LiteralPath (Join-Path $root 'releases\web') -Force | Where-Object { $_.Name -notin @('1', 'current', '.current-build') })
  Assert-Equal $leftover.Count 0 "nothing transient may remain under releases: $($leftover.Name -join ',')"

  $res = Invoke-Deploy $root 'web' 2 $zip2 $r2 $bOk
  Assert-Equal $res.Code 0 "iis deploy 2 should succeed: $($res.Output)"
  Assert-Equal (Get-State $root 'web' 'current') '2' 'iis current build after 2'
  Assert-Equal (Get-State $root 'web' 'prev') '1' 'iis prev build after 2'

  $res = Invoke-Deploy $root 'web' 2 $zip2 $r2 $bOk
  Assert-Equal $res.Code 0 "repeat deploy of the active build should succeed: $($res.Output)"
  Assert-Equal (Get-State $root 'web' 'prev') '1' 'repeat deploy keeps the rollback target'

  $res = Invoke-Deploy $root 'web' 2 $zip2b $r2b $bFail
  Assert-True ($res.Code -ne 0) 'failed retry of the active build must fail'
  Assert-Equal ([System.IO.File]::ReadAllText((Join-Path $root 'releases\web\current\index.html'))) 'v2' 'failed retry must not replace the live files'
  Assert-Equal (Get-State $root 'web' 'current') '2' 'failed retry keeps current'
  Assert-Equal (Get-State $root 'web' 'prev') '1' 'failed retry keeps the rollback target'
  Assert-True ((Get-History $root 'web') -match '"build":"2".*"reason":"health check failed".*"result":"failed"') 'failed retry is recorded with its reason'

  $res = Invoke-Deploy $root 'web' 3 $zip3 $r3 $bFail
  Assert-True ($res.Code -ne 0) 'failing health deploy must fail'
  Assert-Equal (Get-State $root 'web' 'current') '2' 'failing deploy keeps current at 2'
  Assert-Equal ([System.IO.File]::ReadAllText((Join-Path $root 'releases\web\current\index.html'))) 'v2' 'failing deploy keeps serving v2'

  $res = Invoke-Deploy $root 'web' 3 $zip3 $r3 $bNative
  Assert-True ($res.Code -ne 0) 'a failing native health command must fail the deploy'
  Assert-Equal (Get-State $root 'web' 'current') '2' 'failing native health command keeps current at 2'

  $res = Invoke-Deploy $root 'web' 4 $zip4 $r4 $bQuote
  Assert-Equal $res.Code 0 "a health command with spaces and quotes should succeed: $($res.Output)"
  Assert-Equal (Get-State $root 'web' 'current') '4' 'current after quoted health command'

  $res = Invoke-Rollback $root 'web' 1
  Assert-Equal $res.Code 0 "iis rollback 1 should succeed: $($res.Output)"
  Assert-Equal (Get-State $root 'web' 'current') '1' 'iis current after rollback'
  Assert-Equal (Get-State $root 'web' 'prev') '4' 'iis prev after rollback'
  Assert-True (Test-Path -LiteralPath (Join-Path $root 'releases\web\4\index.html')) 'switching away from a build must not delete its files'
  Assert-True ((Get-History $root 'web') -match '"action":"rollback".*"svnRevision":"100"') 'rollback history carries the revision of the release'

  $res = Invoke-Rollback $root 'web' 1
  Assert-Equal $res.Code 0 "no-op rollback should succeed: $($res.Output)"
  Assert-Equal (Get-State $root 'web' 'prev') '4' 'no-op rollback keeps the rollback target'

  $res = Invoke-Rollback $root 'web' 99
  Assert-True ($res.Code -ne 0) 'rollback to a missing build must fail'
  Assert-Equal (Get-State $root 'web' 'current') '1' 'current unchanged after failed rollback'

  New-Item -ItemType Directory -Force -Path (Join-Path $root 'releases\web\8\deploy') | Out-Null
  Copy-Item -LiteralPath (Join-Path $bOk 'project.json') -Destination (Join-Path $root 'releases\web\8\deploy\project.json')
  $res = Invoke-Rollback $root 'web' 8
  Assert-True ($res.Code -ne 0) 'rollback to an incomplete release must fail'
  Assert-Equal (Get-State $root 'web' 'current') '1' 'current unchanged after refused rollback'

  # the component lock is exclusive while held, and a lock file left by a crashed process is taken over
  $lockPath = Join-Path (Join-Path $root 'state') '.lock-web'
  $held = [System.IO.File]::Open($lockPath, [System.IO.FileMode]::OpenOrCreate, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
  try {
    $res = Invoke-Deploy $root 'web' 5 $zip5 $r5 $bOk
    Assert-True ($res.Code -ne 0) 'a deploy must be refused while another one holds the lock'
    Assert-True ($res.Output -match 'already in progress') "refusal should name the lock: $($res.Output)"
    Assert-Equal (Get-State $root 'web' 'current') '1' 'refused deploy changes nothing'
  } finally { $held.Dispose() }
  $res = Invoke-Deploy $root 'web' 5 $zip5 $r5 $bOk
  Assert-Equal $res.Code 0 "a lock file that is not held must be taken over: $($res.Output)"

  # a deploy bundle supplied as an archive is verified and extracted by the dispatcher
  $bundleZip = Join-Path $rootBase 'bundle.zip'
  if (Test-Path -LiteralPath $bundleZip) { Remove-Item -LiteralPath $bundleZip -Force }
  Compress-Archive -Path (Join-Path $bOk '*') -DestinationPath $bundleZip
  $r6 = New-ReleaseJson (Join-Path $rootBase 'r6.json') 'web' 6 'windows-iis' $zip6 $bundleZip
  $res = Invoke-Deploy $root 'web' 6 $zip6 $r6 $bundleZip
  Assert-Equal $res.Code 0 "bundle archive deploy should succeed: $($res.Output)"
  Assert-True (Test-Path -LiteralPath (Join-Path $root 'work\web\deploy-6\project.json')) 'bundle archive is extracted under work'
  $r6bad = New-ReleaseJson (Join-Path $rootBase 'r6bad.json') 'web' 6 'windows-iis' $zip6 $zip6
  $res = Invoke-Deploy $root 'web' 6 $zip6 $r6bad $bundleZip
  Assert-True ($res.Code -ne 0) 'a deploy bundle whose sha256 does not match must be refused'
  Assert-Equal (Get-State $root 'web' 'current') '6' 'refused bundle leaves current unchanged'

  $res = Invoke-Native $psExe @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $deployPs1, '-Project', 'Demo', '-Component', 'web', '-Env', 'prod', '-Build', '1',
    '-Artifact', $zip1, '-ReleaseJson', $r1, '-DeployBundle', $bOk, '-Root', $root)
  Assert-True ($res.Code -ne 0) 'an uppercase project name must be refused'

  # ------------------------------------------------------------------ windows-service
  $rootSvc = Join-Path $rootBase 'svc root'
  $svc1 = Join-Path $rootBase 'svc-1.zip'; $svc2 = Join-Path $rootBase 'svc-2.zip'; $svc2b = Join-Path $rootBase 'svc-2b.zip'
  New-Zip $svc1 'app.dll' 's1'
  New-Zip $svc2 'app.dll' 's2'
  New-Zip $svc2b 'app.dll' 'CHANGED'
  $sbOk = New-Bundle (Join-Path $rootBase 'svc-b-ok') 'svc' 'windows-service' 'exit 0' 'DemoService'
  $sbFail = New-Bundle (Join-Path $rootBase 'svc-b-fail') 'svc' 'windows-service' 'exit 1' 'DemoService'
  $sr1 = New-ReleaseJson (Join-Path $rootBase 'sr1.json') 'svc' 1 'windows-service' $svc1
  $sr2 = New-ReleaseJson (Join-Path $rootBase 'sr2.json') 'svc' 2 'windows-service' $svc2
  $sr2b = New-ReleaseJson (Join-Path $rootBase 'sr2b.json') 'svc' 2 'windows-service' $svc2b

  $res = Invoke-Deploy $rootSvc 'svc' 1 $svc1 $sr1 $sbOk
  Assert-Equal $res.Code 0 "svc deploy 1 should succeed: $($res.Output)"
  Assert-True ((Get-Content $cmdLog -Raw) -match 'service stop DemoService') 'svc stop command logged'
  Assert-True ((Get-Content $cmdLog -Raw) -match 'service start DemoService') 'svc start command logged'
  Assert-Equal (Get-State $rootSvc 'svc' 'current') '1' 'svc current build after 1'

  $res = Invoke-Deploy $rootSvc 'svc' 2 $svc2 $sr2 $sbOk
  Assert-Equal $res.Code 0 "svc deploy 2 should succeed: $($res.Output)"
  Assert-Equal (Get-State $rootSvc 'svc' 'prev') '1' 'svc prev build after 2'

  $res = Invoke-Deploy $rootSvc 'svc' 2 $svc2b $sr2b $sbFail
  Assert-True ($res.Code -ne 0) 'svc failed retry of the active build must fail'
  Assert-Equal ([System.IO.File]::ReadAllText((Join-Path $rootSvc 'releases\svc\current\app.dll'))) 's2' 'svc failed retry must not replace the live files'
  Assert-Equal (Get-State $rootSvc 'svc' 'prev') '1' 'svc failed retry keeps the rollback target'

  $res = Invoke-Rollback $rootSvc 'svc' 1
  Assert-Equal $res.Code 0 "svc rollback 1 should succeed: $($res.Output)"
  Assert-Equal (Get-State $rootSvc 'svc' 'current') '1' 'svc current after rollback'

  $rootFirst = Join-Path $rootBase 'svc first'
  $res = Invoke-Deploy $rootFirst 'svc' 1 $svc1 $sr1 $sbFail
  Assert-True ($res.Code -ne 0) 'svc failing first deploy must fail'
  Assert-Equal (Get-State $rootFirst 'svc' 'current') '' 'failed first deploy records no current version'
  Assert-True (-not (Test-Path -LiteralPath (Join-Path $rootFirst 'releases\svc\current'))) 'failed first deploy leaves no current link'
  $lastLine = (Get-Content $cmdLog | Where-Object { $_ } | Select-Object -Last 1)
  Assert-Equal $lastLine 'service stop DemoService' "failed first deploy must stop the service (last command was [$lastLine])"
  Assert-True ((Get-History $rootFirst 'svc') -match '"result":"failed"') 'failed first deploy is recorded'

  Write-Host 'test-windows-adapters OK'
} finally {
  if (Test-Path -LiteralPath $rootBase) {
    try { Remove-Item -LiteralPath $rootBase -Recurse -Force -ErrorAction SilentlyContinue } catch { }
  }
}
