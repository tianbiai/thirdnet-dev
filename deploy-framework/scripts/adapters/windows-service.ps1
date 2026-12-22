# windows-service adapter: versioned release folders, service stop/start, `current` junction switch.

function Test-ServiceReleaseComplete($dir) {
  if (-not (Test-Path -LiteralPath $dir)) { return $false }
  return (@(Get-ChildItem -LiteralPath $dir -File -Force).Count -gt 0)
}

function Get-ServiceConfig($ctx, $confPath) {
  if (-not (Test-Path -LiteralPath $confPath)) { throw "project.json not found: $confPath" }
  $cfg = Read-JsonFile $confPath
  $serviceName = [string]$cfg.windows.serviceName
  if (-not $serviceName) { throw 'project.json missing windows.serviceName' }
  Assert-WindowsName $serviceName 'windows.serviceName'
  $ctx | Add-Member -NotePropertyName ServiceName -NotePropertyValue $serviceName -Force
  $keep = if ($cfg.keepReleases) { [int]$cfg.keepReleases } else { 10 }
  $ctx | Add-Member -NotePropertyName Keep -NotePropertyValue $keep -Force
  return $cfg
}

function Test-ServiceHealth($ctx, $hc) {
  return (Test-Health ([string]$hc.url) ([string]$hc.command) ([int]$hc.timeoutSeconds) ([int]$hc.intervalSeconds))
}

# Invoke-ServiceUnwind <ctx> <action> <build> <fallback-build> <reason>
# Undo a failed deploy or rollback: switch back to the fallback build and start it, or stop the
# service when no build ran before. Then record the failure and fail.
function Invoke-ServiceUnwind($ctx, $action, $build, $fallback, $reason) {
  $rdir = Join-Path (Join-Path $ctx.Root 'releases') $ctx.Component
  if ($fallback -and $fallback -ne $build -and (Test-Path -LiteralPath (Join-Path $rdir $fallback))) {
    Invoke-ServiceAction 'stop' $ctx.ServiceName
    Switch-CurrentLink $ctx.Root $ctx.Component $fallback
    Invoke-ServiceAction 'start' $ctx.ServiceName
  } elseif (-not $fallback) {
    Invoke-ServiceAction 'stop' $ctx.ServiceName
    Remove-CurrentLink (Join-Path $rdir 'current')
    $marker = Join-Path $rdir '.current-build'
    if (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue }
  }
  Fail-Action $action $ctx $build $fallback $reason
}

function Invoke-AdapterDeploy($ctx) {
  $cfg = Get-ServiceConfig $ctx (Join-Path $ctx.DeployBundle 'project.json')

  $rdir = Join-Path (Join-Path $ctx.Root 'releases') $ctx.Component
  New-Item -ItemType Directory -Force -Path $rdir, (Join-Path (Join-Path $ctx.Root 'work') $ctx.Component) | Out-Null
  Clean-StageDirs $ctx.Root $ctx.Component

  $prev = Get-CurrentBuild $ctx.Root $ctx.Component
  $releaseDir = Join-Path $rdir $ctx.Build

  # Re-deploying the build that is already live does not touch its files.
  if ($ctx.Build -eq $prev -and (Test-ServiceReleaseComplete $releaseDir)) {
    Write-DeployLog "build $($ctx.Build) is already current; keeping its files"
  } else {
    $stage = New-StageDir $ctx.Root $ctx.Component $ctx.Build
    $script:StagePending = $stage
    New-Item -ItemType Directory -Force -Path $stage | Out-Null
    Expand-Archive -LiteralPath $ctx.Artifact -DestinationPath $stage -Force
    if (-not (Test-ServiceReleaseComplete $stage)) {
      throw 'artifact is empty (no files at the top level) for windows-service'
    }
    Copy-DeployBundle $ctx.DeployBundle (Join-Path $stage 'deploy')
    Copy-Item -LiteralPath $ctx.ReleaseJson -Destination (Join-Path $stage 'release.json') -Force
    Publish-StageDir $stage $releaseDir
  }

  Invoke-ServiceAction 'stop' $ctx.ServiceName
  Switch-CurrentLink $ctx.Root $ctx.Component $ctx.Build
  Invoke-ServiceAction 'start' $ctx.ServiceName

  if (-not (Test-ServiceHealth $ctx $cfg.healthcheck)) {
    Write-DeployLog "health check failed for $($ctx.Component) build $($ctx.Build)"
    Invoke-ServiceUnwind $ctx 'deploy' $ctx.Build $prev 'health check failed'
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
  if (-not (Test-ServiceReleaseComplete $releaseDir)) {
    throw "release build $($ctx.Build) is incomplete (no files)"
  }
  $cfg = Get-ServiceConfig $ctx (Join-Path $releaseDir 'deploy\project.json')

  $cur = Get-CurrentBuild $ctx.Root $ctx.Component
  Invoke-ServiceAction 'stop' $ctx.ServiceName
  Switch-CurrentLink $ctx.Root $ctx.Component $ctx.Build
  Invoke-ServiceAction 'start' $ctx.ServiceName

  if (-not (Test-ServiceHealth $ctx $cfg.healthcheck)) {
    Write-DeployLog "health check failed during rollback to $($ctx.Component) build $($ctx.Build)"
    Invoke-ServiceUnwind $ctx 'rollback' $ctx.Build $cur 'health check failed during rollback'
  }

  Write-DeployState $ctx.Root $ctx.Component $ctx.Build $cur $ctx.AppType
  Add-DeployHistory $ctx 'rollback' $ctx.Build $cur 'success' $ctx.Reason
  Prune-ReleaseDirs $ctx.Root $ctx.Component $ctx.Keep
}
