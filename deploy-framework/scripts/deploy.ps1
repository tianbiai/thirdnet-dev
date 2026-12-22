param(
  [string]$Project = '',
  [string]$Component = '',
  [Alias('Env')][string]$EnvironmentName = '',
  [string]$Build = '',
  [string]$Artifact = '',
  [string]$ReleaseJson = '',
  [string]$DeployBundle = '',
  [string]$Root = '',
  [string]$AppType = ''
)

# Windows dispatcher: validate everything, verify integrity, then hand over to the adapter.
# Values reach the adapter through variables only; nothing is built into command text.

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
  if (-not $Artifact) { throw 'missing -Artifact' }
  if (-not $ReleaseJson) { throw 'missing -ReleaseJson' }
  if (-not $DeployBundle) { throw 'missing -DeployBundle' }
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
    Artifact = $Artifact
    ReleaseJson = $ReleaseJson
    DeployBundle = $DeployBundle
    FrameworkVersion = ''
    SvnRevision = ''
    Reason = ''
  }
  Ensure-Layout $resolvedRoot

  if (-not (Test-Path -LiteralPath $ReleaseJson)) { throw "release json not found: $ReleaseJson" }
  if (-not (Test-Path -LiteralPath $Artifact)) { throw "artifact not found: $Artifact" }
  if (-not (Test-Path -LiteralPath $DeployBundle)) { throw "deploy bundle not found: $DeployBundle" }

  $rel = Read-JsonFile $ReleaseJson
  if ([string]$rel.project -ne $Project) { throw "release.json project mismatch: $($rel.project) != $Project" }
  if ([string]$rel.component -ne $Component) { throw "release.json component mismatch: $($rel.component) != $Component" }
  if ([string]$rel.build -ne $Build) { throw "release.json build mismatch: $($rel.build) != $Build" }
  $relAppType = [string]$rel.appType
  if ($AppType -and $AppType -ne $relAppType) { throw "appType argument mismatch: $AppType != $relAppType" }
  Assert-AppType $relAppType
  $ctx.AppType = $relAppType
  $ctx.FrameworkVersion = [string]$rel.frameworkVersion
  $ctx.SvnRevision = [string]$rel.svnRevision

  # Integrity: the artifact must match the hash recorded by the build. The deploy bundle may come
  # as an archive (verified here, then extracted) or as a directory an upstream step already
  # verified. Nothing is extracted or switched before both checks pass.
  if (-not $rel.sha256) { throw 'release.json missing sha256; refusing an unverified artifact' }
  Assert-FileSha256 $Artifact ([string]$rel.sha256)

  if (Test-Path -LiteralPath $DeployBundle -PathType Container) {
    $bundleDir = $DeployBundle
  } else {
    if (-not $rel.deployBundleSha256) { throw 'deploy bundle is a file but release.json has no deployBundleSha256' }
    Assert-FileSha256 $DeployBundle ([string]$rel.deployBundleSha256)
    $bundleDir = Join-Path (Join-Path (Join-Path $resolvedRoot 'work') $Component) ('deploy-' + $Build)
    if (Test-Path -LiteralPath $bundleDir) { Remove-Item -LiteralPath $bundleDir -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $bundleDir | Out-Null
    if ($DeployBundle -like '*.zip') {
      Expand-Archive -LiteralPath $DeployBundle -DestinationPath $bundleDir -Force
    } else {
      & tar.exe -xzf $DeployBundle -C $bundleDir
      if ($LASTEXITCODE -ne 0) { throw "failed to extract deploy bundle: $DeployBundle" }
    }
  }

  $bundleConf = Join-Path $bundleDir 'project.json'
  if (-not (Test-Path -LiteralPath $bundleConf)) { throw "project.json not found in the deploy bundle" }
  $bcfg = Read-JsonFile $bundleConf
  if ([string]$bcfg.appType -ne $ctx.AppType) { throw "project.json appType mismatch: $($bcfg.appType) != $($ctx.AppType)" }
  if ($bcfg.project -and [string]$bcfg.project -ne $Project) { throw "project.json project mismatch: $($bcfg.project) != $Project" }
  if ($bcfg.component -and [string]$bcfg.component -ne $Component) { throw "project.json component mismatch: $($bcfg.component) != $Component" }
  $ctx.DeployBundle = $bundleDir

  Enter-DeployLock $resolvedRoot $Component
  . (Join-Path (Join-Path $scriptDir 'adapters') ($ctx.AppType + '.ps1'))
  Invoke-AdapterDeploy $ctx
} catch {
  $msg = $_.Exception.Message
  [Console]::Error.WriteLine("[deploy][ERROR] $msg")
  if ($ctx -and -not $script:FailRecorded -and (Test-Path -LiteralPath (Join-Path $ctx.Root 'state'))) {
    try {
      Add-DeployHistory $ctx 'deploy' $ctx.Build (Get-CurrentBuild $ctx.Root $ctx.Component) 'failed' $msg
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
