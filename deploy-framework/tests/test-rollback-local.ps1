$ErrorActionPreference = 'Stop'

# Local emergency rollback on Windows: no Jenkins, no agent. Uses the runtime that init-target
# installed under <root>\tools, which also has to keep the rollback target across a no-op.

$frameworkDir = Split-Path -Parent $PSScriptRoot
$scripts = Join-Path $frameworkDir 'scripts'
$deployPs1 = Join-Path $scripts 'deploy.ps1'
$initPs1 = Join-Path $scripts 'init-target.ps1'
$psExe = if ($PSVersionTable.PSVersion.Major -ge 6) { (Get-Process -Id $PID).Path } else { Join-Path $PSHOME 'powershell.exe' }

$rootBase = Join-Path $env:TEMP ("deploy rollback test " + [guid]::NewGuid().ToString('N'))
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

function New-Zip($zip, $entryName, $content) {
  $src = Join-Path $rootBase ("zipsrc-" + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $src | Out-Null
  $file = Join-Path $src $entryName
  [System.IO.File]::WriteAllText($file, $content, (New-Object System.Text.UTF8Encoding($false)))
  if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
  Compress-Archive -LiteralPath $file -DestinationPath $zip
}

function New-Bundle($dir, $component, $cmd, $pool) {
  if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
  New-Item -ItemType Directory -Path $dir | Out-Null
  $cfg = [ordered]@{
    project = 'demo'; component = $component; appType = 'windows-iis'
    frameworkVersion = '2026.12.1'; keepReleases = 10
    healthcheck = @{ url = ''; command = $cmd; timeoutSeconds = 0; intervalSeconds = 0 }
    windows = @{ appPool = $pool }
  }
  [System.IO.File]::WriteAllText((Join-Path $dir 'project.json'), ($cfg | ConvertTo-Json -Depth 8), (New-Object System.Text.UTF8Encoding($false)))
  return $dir
}

function New-ReleaseJson($file, $component, $build, $artifact) {
  $sha = (Get-FileHash -Algorithm SHA256 -LiteralPath $artifact).Hash.ToLowerInvariant()
  $rel = [ordered]@{ project = 'demo'; component = $component; build = [int]$build; appType = 'windows-iis'; branch = '/trunk'; svnRevision = '100'; frameworkVersion = '2026.12.1'; sha256 = $sha }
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

function Invoke-Deploy($root, $build, $zip, $rel, $bundle) {
  return Invoke-Native $psExe @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $deployPs1, '-Project', 'demo', '-Component', 'web', '-Env', 'prod', '-Build', "$build",
    '-Artifact', $zip, '-ReleaseJson', $rel, '-DeployBundle', $bundle, '-Root', $root)
}

function Invoke-Init($root) {
  return Invoke-Native $psExe @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $initPs1, '-Project', 'demo', '-Env', 'prod', '-Root', $root)
}

function Invoke-LocalRollback($root, $build) {
  $script = Join-Path $root 'tools\rollback-local.ps1'
  $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $script, '-Project', 'demo', '-Component', 'web', '-Env', 'prod', '-Root', $root)
  if ($build) { $arguments += @('-Build', "$build") }
  return Invoke-Native $psExe $arguments
}

try {
  $root = Join-Path $rootBase 'rb root'
  $zip1 = Join-Path $rootBase 'web-1.zip'; $zip2 = Join-Path $rootBase 'web-2.zip'
  New-Zip $zip1 'index.html' 'v1'
  New-Zip $zip2 'index.html' 'v2'
  $bundle = New-Bundle (Join-Path $rootBase 'b1') 'web' 'exit 0' 'DemoPool'
  $r1 = New-ReleaseJson (Join-Path $rootBase 'r1.json') 'web' 1 $zip1
  $r2 = New-ReleaseJson (Join-Path $rootBase 'r2.json') 'web' 2 $zip2

  $r = Invoke-Init $root
  Assert-Equal $r.Code 0 "init-target should succeed: $($r.Output)"
  Assert-True (Test-Path -LiteralPath (Join-Path $root 'tools\framework\scripts\rollback.ps1')) 'framework runtime installed'

  $r = Invoke-Deploy $root 1 $zip1 $r1 $bundle
  Assert-Equal $r.Code 0 "deploy 1 should succeed: $($r.Output)"
  $r = Invoke-Deploy $root 2 $zip2 $r2 $bundle
  Assert-Equal $r.Code 0 "deploy 2 should succeed: $($r.Output)"

  $r = Invoke-LocalRollback $root ''
  Assert-Equal $r.Code 0 "local rollback should succeed: $($r.Output)"
  Assert-Equal (Get-State $root 'web' 'current') '1' 'current after local rollback'
  Assert-Equal (Get-State $root 'web' 'prev') '2' 'prev after local rollback'
  Assert-True ((Get-History $root 'web') -match 'local-emergency') 'local emergency reason recorded'
  Assert-True ((Get-History $root 'web') -match '"action":"rollback".*"svnRevision":"100"') 'rollback history carries the revision of the release'

  # a second local rollback returns to build 2; the rollback target keeps alternating correctly
  $r = Invoke-LocalRollback $root ''
  Assert-Equal $r.Code 0 "second local rollback should succeed: $($r.Output)"
  Assert-Equal (Get-State $root 'web' 'current') '2' 'current after second local rollback'
  Assert-Equal (Get-State $root 'web' 'prev') '1' 'prev after second local rollback'

  # no previous build
  $root2 = Join-Path $rootBase 'rb root2'
  $r = Invoke-Init $root2
  Assert-Equal $r.Code 0 "init on root2 should succeed: $($r.Output)"
  $r1b = New-ReleaseJson (Join-Path $rootBase 'r1b.json') 'web' 1 $zip1
  $r = Invoke-Deploy $root2 1 $zip1 $r1b $bundle
  Assert-Equal $r.Code 0 "deploy 1 on root2 should succeed: $($r.Output)"
  $r = Invoke-LocalRollback $root2 ''
  Assert-True ($r.Code -ne 0) 'local rollback without a previous build must fail'
  Assert-Equal (Get-State $root2 'web' 'current') '1' 'current unchanged on refused local rollback'

  # an explicit target that does not exist is refused and changes nothing
  $r = Invoke-LocalRollback $root2 42
  Assert-True ($r.Code -ne 0) 'local rollback to a missing build must fail'
  Assert-Equal (Get-State $root2 'web' 'current') '1' 'current unchanged after refused explicit rollback'

  Write-Host 'test-rollback-local OK'
} finally {
  if (Test-Path -LiteralPath $rootBase) {
    try { Remove-Item -LiteralPath $rootBase -Recurse -Force -ErrorAction SilentlyContinue } catch { }
  }
}
