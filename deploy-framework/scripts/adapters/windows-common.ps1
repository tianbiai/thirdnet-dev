# Shared helpers for the deploy-framework PowerShell scripts.
# Runs on Windows PowerShell 5.1 and PowerShell 7. Keep this file ASCII-only: PowerShell 5.1
# reads scripts without a BOM using the system code page.

$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$script:AllowedAppTypes = @('linux-docker', 'linux-static', 'linux-systemd', 'windows-iis', 'windows-service')
$script:DeployLockStream = $null
$script:FailRecorded = $false
$script:StagePending = $null

function Write-DeployLog($message) {
  [Console]::Out.WriteLine("[deploy] $message")
}

# ---- files ----

function Write-TextFile($path, $text) {
  $dir = Split-Path -Parent $path
  if ($dir -and -not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
  }
  $tmp = $path + '.tmp.' + $PID
  [System.IO.File]::WriteAllText($tmp, [string]$text, $script:Utf8NoBom)
  if ([System.IO.File]::Exists($path)) {
    # Replace is atomic on NTFS. PowerShell turns a $null backup name into an empty string,
    # which .NET rejects, so a real backup path is used and removed afterwards.
    $backup = $path + '.bak.' + $PID
    [System.IO.File]::Replace($tmp, $path, $backup)
    [System.IO.File]::Delete($backup)
  } else {
    [System.IO.File]::Move($tmp, $path)
  }
}

function Append-TextFile($path, $line) {
  $dir = Split-Path -Parent $path
  if ($dir -and -not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
  }
  [System.IO.File]::AppendAllText($path, [string]$line + "`n", $script:Utf8NoBom)
}

function Read-JsonFile($path) {
  if (-not (Test-Path -LiteralPath $path)) { throw "file not found: $path" }
  return ([System.IO.File]::ReadAllText($path) | ConvertFrom-Json)
}

function Find-JsonValue($obj, $key) {
  if ($null -eq $obj) { return $null }
  if ($obj -is [System.Collections.IEnumerable] -and $obj -isnot [string]) {
    foreach ($item in $obj) {
      $r = Find-JsonValue $item $key
      if ($null -ne $r) { return $r }
    }
    return $null
  }
  if ($obj -is [System.Management.Automation.PSCustomObject]) {
    foreach ($p in $obj.PSObject.Properties) {
      if ($p.Name -eq $key) { return $p.Value }
      $r = Find-JsonValue $p.Value $key
      if ($null -ne $r) { return $r }
    }
  }
  return $null
}

# Get-JsonFile <file> <key>: the first value of "key" in the file, as a string. Keys are looked
# up flat, so a key the scripts read by name must not appear twice in one file
# (validate-project-config.mjs enforces this for project.json).
function Get-JsonField($file, $key) {
  $v = Find-JsonValue (Read-JsonFile $file) $key
  if ($null -eq $v) { return $null }
  if ($v -is [bool]) { if ($v) { return 'true' } else { return 'false' } }
  return [string]$v
}

# ---- input validation: everything that reaches a path, a file name or a command argument ----
# (-match is case-insensitive in PowerShell: use the -c variants wherever case matters)

function Assert-Name($value, $label) {
  if ([string]$value -cnotmatch '^[a-z0-9][a-z0-9_-]*$') {
    throw "invalid ${label}: '$value' (lowercase letters, digits, '_' and '-'; must start with a letter or digit)"
  }
}

function Assert-BuildNumber($value) {
  if ([string]$value -notmatch '^[1-9][0-9]*$') { throw "invalid build number: '$value'" }
}

# Assert-AppType: also the allowlist for which adapter file may be dot-sourced.
function Assert-AppType($value) {
  if ($script:AllowedAppTypes -cnotcontains [string]$value) { throw "unsupported appType: '$value'" }
}

function Assert-FileName($value, $label) {
  if ([string]$value -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$') {
    throw "unsafe ${label}: '$value' (letters, digits, '.', '_' and '-'; no path separators)"
  }
}

# Assert-WindowsName: an IIS application pool or Windows service name (may contain spaces).
function Assert-WindowsName($value, $label) {
  if ([string]$value -notmatch '^[A-Za-z0-9][A-Za-z0-9 ._-]*$') {
    throw "unsafe ${label}: '$value'"
  }
}

function Assert-Sha256($value) {
  if ([string]$value -notmatch '^[0-9a-fA-F]{64}$') { throw "invalid sha256 in release.json: '$value'" }
}

function Assert-FileSha256($path, $expected) {
  Assert-Sha256 $expected
  $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant()
  if ($actual -ne ([string]$expected).ToLowerInvariant()) {
    throw "sha256 mismatch for $path (expected $expected, got $actual)"
  }
}

# ---- layout ----

function Get-DeployRoot($project, $envName, $root) {
  if ($root) { return $root }
  if ($env:DEPLOY_ROOT) {
    if ((Split-Path -Leaf $env:DEPLOY_ROOT) -ne $envName -and $env:DEPLOY_ALLOW_ANY_ROOT -ne '1') {
      throw "DEPLOY_ROOT '$env:DEPLOY_ROOT' does not end with '$envName': one root must not serve two environments (override with DEPLOY_ALLOW_ANY_ROOT=1)"
    }
    return $env:DEPLOY_ROOT
  }
  return "C:\Apps\$project\$envName"
}

function Ensure-Layout($root) {
  foreach ($d in @('config', 'incoming', 'work', 'releases', 'data', 'logs', 'state')) {
    New-Item -ItemType Directory -Force -Path (Join-Path $root $d) | Out-Null
  }
}

# ---- lock ----

# Enter-DeployLock: exclusive per component. The lock is a file held open without sharing, so a
# second process cannot take it while the first one lives. The file is never deleted: a file
# left behind by a crashed process is simply present and not held, and the next deploy takes it
# over. Exclusivity comes from the open handle, never from the file's existence.
function Enter-DeployLock($root, $component) {
  $lock = Join-Path (Join-Path $root 'state') ('.lock-' + $component)
  try {
    $script:DeployLockStream = [System.IO.File]::Open($lock, [System.IO.FileMode]::OpenOrCreate, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
  } catch {
    $ex = $_.Exception
    while ($ex.InnerException) { $ex = $ex.InnerException }
    $code = $ex.HResult -band 0xFFFF
    if ($code -eq 32 -or $code -eq 33) {
      throw "deployment already in progress (lock: $lock)"
    }
    throw
  }
}

function Exit-DeployLock() {
  if ($script:DeployLockStream) {
    $script:DeployLockStream.Dispose()
    $script:DeployLockStream = $null
  }
}

# ---- state ----

function Get-CurrentBuild($root, $component) {
  $f = Join-Path (Join-Path $root 'state') ($component + '-current.build')
  if (Test-Path -LiteralPath $f) { return ([System.IO.File]::ReadAllText($f)).Trim() }
  return ''
}

function Get-PrevBuild($root, $component) {
  $f = Join-Path (Join-Path $root 'state') ($component + '-prev.build')
  if (Test-Path -LiteralPath $f) { return ([System.IO.File]::ReadAllText($f)).Trim() }
  return ''
}

# Get-EffectivePrev: the build a rollback falls back to after <build> becomes current. When the
# transition is a no-op (deploying or rolling back to the build that is already current) the
# existing rollback target is kept: pointing it at the current build would make rollback-local a
# no-op and let pruning drop the real fallback.
function Get-EffectivePrev($root, $component, $build, $candidate) {
  if ([string]$build -eq [string]$candidate) { return (Get-PrevBuild $root $component) }
  return [string]$candidate
}

function Write-DeployState($root, $component, $build, $prevBuild, $appType) {
  $prevBuild = Get-EffectivePrev $root $component $build $prevBuild
  $state = Join-Path $root 'state'
  $obj = [ordered]@{
    component = [string]$component
    build = [string]$build
    prevBuild = [string]$prevBuild
    appType = [string]$appType
    updatedAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  }
  Write-TextFile (Join-Path $state ($component + '-current.json')) ($obj | ConvertTo-Json -Compress)
  Write-TextFile (Join-Path $state ($component + '-current.build')) ([string]$build)
  Write-TextFile (Join-Path $state ($component + '-prev.build')) ([string]$prevBuild)
}

function Add-DeployHistory($ctx, $action, $build, $prevBuild, $result, $reason) {
  $prevBuild = Get-EffectivePrev $ctx.Root $ctx.Component $build $prevBuild
  $operator = if ($env:DEPLOY_OPERATOR) { $env:DEPLOY_OPERATOR } else { 'jenkins' }
  $approver = if ($env:DEPLOY_APPROVER) { $env:DEPLOY_APPROVER } else { '' }
  $obj = [ordered]@{
    time = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    action = [string]$action
    project = [string]$ctx.Project
    component = [string]$ctx.Component
    env = [string]$ctx.Env
    build = [string]$build
    prevBuild = [string]$prevBuild
    appType = [string]$ctx.AppType
    svnRevision = [string]$ctx.SvnRevision
    frameworkVersion = [string]$ctx.FrameworkVersion
    operator = $operator
    approver = $approver
    reason = [string]$reason
    result = [string]$result
  }
  Append-TextFile (Join-Path (Join-Path $ctx.Root 'state') ($ctx.Component + '-history.jsonl')) ($obj | ConvertTo-Json -Compress)
}

# Fail-Action <action> <ctx> <build> <fallback-build> <reason>
# An adapter handled a failure (it has already restored or stopped what it could): write the
# failed row, mark it recorded so the dispatcher's catch block adds no second row, then fail.
function Fail-Action($action, $ctx, $build, $fallback, $reason) {
  Add-DeployHistory $ctx $action $build $fallback 'failed' $reason
  $script:FailRecorded = $true
  throw $reason
}

# ---- health ----

# Invoke-HealthCommand: run the health command in a child PowerShell and return its exit status
# (124 when it had to be killed). A child process is used on purpose: an `exit` inside a command
# run in-process would terminate this deploy script itself and skip the rollback. The command
# travels base64-encoded, so spaces and quotes in it need no escaping.
function Invoke-HealthCommand($command, $hostExe, $attemptTimeoutSeconds) {
  $encoded = [Convert]::ToBase64String([System.Text.Encoding]::Unicode.GetBytes([string]$command))
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $hostExe
  $psi.Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand $encoded"
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $proc = [System.Diagnostics.Process]::Start($psi)
  if (-not $proc.WaitForExit([int]$attemptTimeoutSeconds * 1000)) {
    try { $proc.Kill() } catch { }
    $proc.WaitForExit()
    return 124
  }
  return $proc.ExitCode
}

# Test-Health <url> <command> <timeoutSeconds> <intervalSeconds>
# A non-empty command is healthy when it exits 0; otherwise url is fetched and any 2xx/3xx is
# healthy. Each attempt is cut off after HEALTH_ATTEMPT_TIMEOUT seconds (default 30).
# timeoutSeconds=0 means a single attempt; otherwise attempts repeat until the deadline.
function Test-Health($url, $command, $timeoutSeconds, $intervalSeconds) {
  if ($null -eq $timeoutSeconds) { $timeoutSeconds = 120 }
  if ($null -eq $intervalSeconds) { $intervalSeconds = 5 }
  $attemptTimeout = if ($env:HEALTH_ATTEMPT_TIMEOUT) { [int]$env:HEALTH_ATTEMPT_TIMEOUT } else { 30 }
  $deadline = (Get-Date).AddSeconds([double]$timeoutSeconds)
  $hostExe = (Get-Process -Id $PID).Path
  while ($true) {
    $ok = $false
    if ($command) {
      $ok = (Invoke-HealthCommand ([string]$command) $hostExe $attemptTimeout) -eq 0
    } elseif ($url) {
      try {
        $resp = Invoke-WebRequest -UseBasicParsing -Uri ([string]$url) -TimeoutSec $attemptTimeout -ErrorAction Stop
        $ok = ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 400)
      } catch {
        $ok = $false
      }
    } else {
      $ok = $true
    }
    if ($ok) { return $true }
    if ([int]$timeoutSeconds -le 0 -or (Get-Date) -ge $deadline) { return $false }
    if ([int]$intervalSeconds -gt 0) { Start-Sleep -Seconds ([int]$intervalSeconds) }
  }
}

# ---- releases ----

# Remove-CurrentLink <path>: remove the `current` junction itself. A junction is never removed
# with Remove-Item -Recurse: Windows PowerShell 5.1 can follow it and delete the target's files.
function Remove-CurrentLink($current) {
  if (-not (Test-Path -LiteralPath $current)) { return }
  $item = Get-Item -LiteralPath $current -Force
  $isReparse = (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
  if ($isReparse) {
    try { [System.IO.Directory]::Delete($current) } catch { }
    if (Test-Path -LiteralPath $current) {
      $parent = Split-Path -Parent $current
      $leaf = Split-Path -Leaf $current
      Push-Location -LiteralPath $parent
      try { [System.IO.Directory]::Delete($leaf, $false) } catch { } finally { Pop-Location }
    }
    if (Test-Path -LiteralPath $current) { throw "cannot remove the existing junction $current" }
  } else {
    Remove-Item -LiteralPath $current -Recurse -Force
  }
}

# Switch-CurrentLink <root> <component> <build>: point `current` at <build>.
# The new junction is created under a pending name and verified first; only then is the old link
# removed and the new one renamed into place, so a failure leaves the previous link working.
function Switch-CurrentLink($root, $component, $build) {
  $rdir = Join-Path (Join-Path $root 'releases') $component
  $ver = Join-Path $rdir $build
  if (-not (Test-Path -LiteralPath $ver)) { throw "release directory not found: $ver" }
  $current = Join-Path $rdir 'current'
  $pending = Join-Path $rdir ('.current.new.' + $PID)
  Remove-CurrentLink $pending
  $out = & cmd.exe /c mklink /J "$pending" "$ver" 2>&1
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $pending)) {
    throw "failed to create a junction for build $build : $out"
  }
  try {
    Remove-CurrentLink $current
    [System.IO.Directory]::Move($pending, $current)
  } catch {
    Remove-CurrentLink $pending
    $out = & cmd.exe /c mklink /J "$current" "$ver" 2>&1
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $current)) {
      throw "failed to switch current to build $build : $out"
    }
  }
  Write-TextFile (Join-Path $rdir '.current-build') ([string]$build)
}

# Clean-StageDirs <root> <component>: remove staging and swap leftovers of interrupted runs.
# The caller holds the component lock, so nothing else is staging this component.
function Clean-StageDirs($root, $component) {
  $work = Join-Path (Join-Path $root 'work') $component
  $rdir = Join-Path (Join-Path $root 'releases') $component
  if (Test-Path -LiteralPath $work) {
    Get-ChildItem -LiteralPath $work -Force -Filter '.stage-*' | ForEach-Object {
      Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
  if (Test-Path -LiteralPath $rdir) {
    foreach ($pattern in @('*.tmp.*', '*.old.*')) {
      Get-ChildItem -LiteralPath $rdir -Force -Filter $pattern | ForEach-Object {
        Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
      }
    }
  }
}

# New-StageDir: a staging path under work\, never under releases\.
function New-StageDir($root, $component, $build) {
  return (Join-Path (Join-Path (Join-Path $root 'work') $component) ('.stage-' + $build + '.' + $PID))
}

# Publish-StageDir <stage> <releaseDir>: move a finished staging directory into place. An
# existing directory is renamed away first and deleted only after the new one is in. Callers do
# not replace the build that is currently live (see the "already current" check in the adapters).
function Publish-StageDir($stage, $releaseDir) {
  $old = $null
  if (Test-Path -LiteralPath $releaseDir) {
    $old = $releaseDir + '.old.' + $PID
    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force }
    try {
      Move-Item -LiteralPath $releaseDir -Destination $old -ErrorAction Stop
    } catch {
      Remove-Item -LiteralPath $releaseDir -Recurse -Force -ErrorAction Stop
      $old = $null
    }
  }
  Move-Item -LiteralPath $stage -Destination $releaseDir -ErrorAction Stop
  $script:StagePending = $null
  if ($old -and (Test-Path -LiteralPath $old)) {
    Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue
  }
}

# Prune-ReleaseDirs: drop the oldest build directories beyond <keep>. The current build and the
# rollback target are never removed (so more than <keep> may remain).
function Prune-ReleaseDirs($root, $component, $keep) {
  $rdir = Join-Path (Join-Path $root 'releases') $component
  if (-not (Test-Path -LiteralPath $rdir)) { return }
  $cur = Get-CurrentBuild $root $component
  $prev = Get-PrevBuild $root $component
  $dirs = @(Get-ChildItem -LiteralPath $rdir -Directory -Force | Where-Object { $_.Name -match '^\d+$' } | Sort-Object { [int]$_.Name })
  $removeCount = $dirs.Count - [int]$keep
  if ($removeCount -le 0) { return }
  for ($i = 0; $i -lt $removeCount; $i++) {
    $name = $dirs[$i].Name
    if ($name -eq $cur -or $name -eq $prev) { continue }
    Remove-Item -LiteralPath $dirs[$i].FullName -Recurse -Force -ErrorAction SilentlyContinue
  }
}

function Copy-DeployBundle($src, $dest) {
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  Get-ChildItem -LiteralPath $src -Force | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination $dest -Recurse -Force
  }
}

# ---- target system actions (recorded instead of executed when DEPLOY_TEST_MODE=1) ----

function Invoke-ServiceAction($action, $name) {
  if ($env:DEPLOY_TEST_MODE -eq '1') {
    Append-TextFile $env:DEPLOY_TEST_COMMAND_LOG ("service $action $name")
    return
  }
  switch ($action) {
    'stop' { Stop-Service -Name $name -Force -ErrorAction Stop }
    'start' { Start-Service -Name $name -ErrorAction Stop }
    'restart' { Restart-Service -Name $name -Force -ErrorAction Stop }
    default { throw "unknown service action: $action" }
  }
}

function Invoke-AppPoolAction($action, $name) {
  if ($env:DEPLOY_TEST_MODE -eq '1') {
    Append-TextFile $env:DEPLOY_TEST_COMMAND_LOG ("apppool $action $name")
    return
  }
  $appcmd = Join-Path $env:SystemRoot 'System32\inetsrv\appcmd.exe'
  if (-not (Test-Path -LiteralPath $appcmd)) { throw "appcmd.exe not found: $appcmd" }
  & $appcmd $action apppool "/apppool.name:$name"
  if ($LASTEXITCODE -ne 0) { throw "appcmd $action apppool failed for $name" }
}
