# windows-iis adapter: versioned release folders, AppPool stop/start, `current` junction switch.

function Test-IisReleaseComplete($dir) {
  return ((Test-Path -LiteralPath (Join-Path $dir 'index.html')) -or (Test-Path -LiteralPath (Join-Path $dir 'web.config')))
}

function Get-IisConfig($ctx, $confPath) {
  if (-not (Test-Path -LiteralPath $confPath)) { throw "project.json not found: $confPath" }
  $cfg = Read-JsonFile $confPath
  $pool = [string]$cfg.windows.appPool
  if (-not $pool) { throw 'project.json missing windows.appPool' }
  Assert-WindowsName $pool 'windows.appPool'
  $ctx | Add-Member -NotePropertyName Pool -NotePropertyValue $pool -Force
  $keep = if ($cfg.keepReleases) { [int]$cfg.keepReleases } else { 10 }
  $ctx | Add-Member -NotePropertyName Keep -NotePropertyValue $keep -Force
  return $cfg
}

function Test-IisHealth($ctx, $hc) {
  return (Test-Health ([string]$hc.url) ([string]$hc.command) ([int]$hc.timeoutSeconds) ([int]$hc.intervalSeconds))
}

# Invoke-IisUnwind <ctx> <action> <build> <fallback-build> <reason>
# Undo a failed deploy or rollback: serve the fallback build again, or leave nothing linked when
# no build ran before. Then record the failure and fail.
function Invoke-IisUnwind($ctx, $action, $build, $fallback, $reason) {
  $rdir = Join-Path (Join-Path $ctx.Root 'releases') $ctx.Component
  if ($fallback -and $fallback -ne $build -and (Test-Path -LiteralPath (Join-Path $rdir $fallback))) {
    Invoke-AppPoolAction 'stop' $ctx.Pool
    Switch-CurrentLink $ctx.Root $ctx.Component $fallback
    Invoke-AppPoolAction 'start' $ctx.Pool
  } elseif (-not $fallback) {
    Invoke-AppPoolAction 'stop' $ctx.Pool
    Remove-CurrentLink (Join-Path $rdir 'current')
    $marker = Join-Path $rdir '.current-build'
    if (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue }
  }
  Fail-Action $action $ctx $build $fallback $reason
}

function Invoke-AdapterDeploy($ctx) {
  $cfg = Get-IisConfig $ctx (Join-Path $ctx.DeployBundle 'project.json')

  $rdir = Join-Path (Join-Path $ctx.Root 'releases') $ctx.Component
  New-Item -ItemType Directory -Force -Path $rdir, (Join-Path (Join-Path $ctx.Root 'work') $ctx.Component) | Out-Null
  Clean-StageDirs $ctx.Root $ctx.Component

  $prev = Get-CurrentBuild $ctx.Root $ctx.Component
  $releaseDir = Join-Path $rdir $ctx.Build

  # Re-deploying the build that is already live does not touch its files: the artifact of a
  # build number is immutable, and replacing a live directory could not be undone on failure.
  if ($ctx.Build -eq $prev -and (Test-IisReleaseComplete $releaseDir)) {
    Write-DeployLog "build $($ctx.Build) is already current; keeping its files"
  } else {
    $stage = New-StageDir $ctx.Root $ctx.Component $ctx.Build
    $script:StagePending = $stage
    New-Item -ItemType Directory -Force -Path $stage | Out-Null
    Expand-Archive -LiteralPath $ctx.Artifact -DestinationPath $stage -Force
    if (-not (Test-IisReleaseComplete $stage)) {
      throw 'artifact is not an IIS site (missing index.html or web.config)'
    }
    Copy-DeployBundle $ctx.DeployBundle (Join-Path $stage 'deploy')
    Copy-Item -LiteralPath $ctx.ReleaseJson -Destination (Join-Path $stage 'release.json') -Force
    Publish-StageDir $stage $releaseDir
  }

  Invoke-AppPoolAction 'stop' $ctx.Pool
  Switch-CurrentLink $ctx.Root $ctx.Component $ctx.Build
  Invoke-AppPoolAction 'start' $ctx.Pool

  if (-not (Test-IisHealth $ctx $cfg.healthcheck)) {
    Write-DeployLog "health check failed for $($ctx.Component) build $($ctx.Build)"
    Invoke-IisUnwind $ctx 'deploy' $ctx.Build $prev 'health check failed'
  }

  Write-DeployState $ctx.Root $ctx.Component $ctx.Build $prev $ctx.AppType
  Add-DeployHistory $ctx 'deploy' $ctx.Build $prev 'success' $env:DEPLOY_REMARK
  Prune-ReleaseDirs $ctx.Root $ctx.Component $ctx.Keep
}

function Invoke-AdapterRollback($ctx) {
  $rdir = Join-Path (Join-Path $ctx.Root 'releases') $ctx.Component
  $releaseDir = Join-Path $rdir $ctx.Build
  if (-not (Test-Path -LiteralPath $releaseDir)) {
    throw "release build $($ctx.Build) not found for component $($ctx.Component)"
  }
  if (-not (Test-IisReleaseComplete $releaseDir)) {
    throw "release build $($ctx.Build) is incomplete (missing index.html or web.config)"
  }
  $cfg = Get-IisConfig $ctx (Join-Path $releaseDir 'deploy\project.json')

  $cur = Get-CurrentBuild $ctx.Root $ctx.Component
  Invoke-AppPoolAction 'stop' $ctx.Pool
  Switch-CurrentLink $ctx.Root $ctx.Component $ctx.Build
  Invoke-AppPoolAction 'start' $ctx.Pool

  if (-not (Test-IisHealth $ctx $cfg.healthcheck)) {
    Write-DeployLog "health check failed during rollback to $($ctx.Component) build $($ctx.Build)"
    Invoke-IisUnwind $ctx 'rollback' $ctx.Build $cur 'health check failed during rollback'
  }

  Write-DeployState $ctx.Root $ctx.Component $ctx.Build $cur $ctx.AppType
  Add-DeployHistory $ctx 'rollback' $ctx.Build $cur 'success' $ctx.Reason
  Prune-ReleaseDirs $ctx.Root $ctx.Component $ctx.Keep
}
