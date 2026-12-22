param(
  [string]$Project = '',
  [string]$Component = '',
  [Alias('Env')][string]$EnvironmentName = '',
  [string]$Build = '',
  [string]$Reason = '',
  [string]$Root = ''
)

# Windows dispatcher for rollbacks: bring a build that is still on the target back into effect.

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path (Join-Path $scriptDir 'adapters') 'windows-common.ps1')

$exitCode = 0
$ctx = $null
try {
  if (-not $Project) { throw 'missing -Project' }
  if (-not $Component) { throw 'missing -Component' }
  if (-not $EnvironmentName) { throw 'missing -Env' }
  if (-not $Build) { throw 'missing -Build' }
  Assert-Name $Project 'project'
  Assert-Name $Component 'component'
  Assert-Name $EnvironmentName 'environment'
  Assert-BuildNumber $Build

  $resolvedRoot = Get-DeployRoot $Project $EnvironmentName $Root
  $ctx = [pscustomobject]@{
    Project = $Project
    Component = $Component
    Env = $EnvironmentName
    Build = $Build
    AppType = ''
    Root = $resolvedRoot
    Artifact = ''
    ReleaseJson = ''
    DeployBundle = ''
    FrameworkVersion = [string]$env:FRAMEWORK_VERSION
    SvnRevision = [string]$env:SVN_REVISION
    Reason = $Reason
  }
  Ensure-Layout $resolvedRoot

  $releaseDir = Join-Path (Join-Path (Join-Path $resolvedRoot 'releases') $Component) $Build
  if (-not (Test-Path -LiteralPath $releaseDir)) {
    throw "release build $Build not found for component $Component"
  }
  $confPath = Join-Path $releaseDir 'deploy\project.json'
  if (-not (Test-Path -LiteralPath $confPath)) {
    throw "project.json not found for build $Build"
  }
  $conf = Read-JsonFile $confPath
  $ctx.AppType = [string]$conf.appType
  Assert-AppType $ctx.AppType

  # The release metadata copied in at deploy time keeps the history rows of a rollback complete
  # even when no Jenkins job is driving it.
  $metaPath = Join-Path $releaseDir 'release.json'
  if (Test-Path -LiteralPath $metaPath) {
    $meta = Read-JsonFile $metaPath
    if ($meta.frameworkVersion) { $ctx.FrameworkVersion = [string]$meta.frameworkVersion }
    if ($meta.svnRevision) { $ctx.SvnRevision = [string]$meta.svnRevision }
  }

  Enter-DeployLock $resolvedRoot $Component
  . (Join-Path (Join-Path $scriptDir 'adapters') ($ctx.AppType + '.ps1'))
  Invoke-AdapterRollback $ctx
} catch {
  $msg = $_.Exception.Message
  [Console]::Error.WriteLine("[deploy][ERROR] $msg")
  if ($ctx -and -not $script:FailRecorded -and (Test-Path -LiteralPath (Join-Path $ctx.Root 'state'))) {
    try {
      Add-DeployHistory $ctx 'rollback' $ctx.Build (Get-CurrentBuild $ctx.Root $ctx.Component) 'failed' $msg
    } catch { }
  }
  $exitCode = 1
} finally {
  Exit-DeployLock
  if ($script:StagePending -and (Test-Path -LiteralPath $script:StagePending)) {
    Remove-Item -LiteralPath $script:StagePending -Recurse -Force -ErrorAction SilentlyContinue
  }
}
exit $exitCode
