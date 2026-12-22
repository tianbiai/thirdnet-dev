param(
  [string]$Project = '',
  [Alias('Env')][string]$EnvironmentName = '',
  [string]$Root = ''
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$frameworkRoot = Split-Path -Parent $scriptDir
. (Join-Path (Join-Path $scriptDir 'adapters') 'windows-common.ps1')

try {
  if (-not $Project) { throw 'missing -Project' }
  if (-not $EnvironmentName) { throw 'missing -Env' }
  if ($EnvironmentName -notmatch '^[a-z0-9_-]+$') { throw "invalid -Env: $EnvironmentName" }

  $resolvedRoot = Get-DeployRoot $Project $EnvironmentName $Root
  Ensure-Layout $resolvedRoot

  $fwDest = Join-Path $resolvedRoot 'tools\framework'
  $scriptsDest = Join-Path $fwDest 'scripts'
  $adaptersDest = Join-Path $scriptsDest 'adapters'
  New-Item -ItemType Directory -Force -Path $adaptersDest | Out-Null

  Copy-Item -Force (Join-Path $frameworkRoot 'VERSION') (Join-Path $fwDest 'VERSION')
  foreach ($f in @('deploy.ps1', 'rollback.ps1', 'list.ps1')) {
    Copy-Item -Force (Join-Path $scriptDir $f) (Join-Path $scriptsDest $f)
  }
  Get-ChildItem -LiteralPath (Join-Path $scriptDir 'adapters') -Filter '*.ps1' | ForEach-Object {
    Copy-Item -Force $_.FullName (Join-Path $adaptersDest $_.Name)
  }

  $toolsDest = Join-Path $resolvedRoot 'tools'
  Copy-Item -Force (Join-Path (Join-Path $frameworkRoot 'tools') 'rollback-local.ps1') (Join-Path $toolsDest 'rollback-local.ps1')

  $appEnv = Join-Path (Join-Path $resolvedRoot 'config') 'app.env'
  $appEnvExample = Join-Path (Join-Path $resolvedRoot 'config') 'app.env.example'
  if (-not (Test-Path -LiteralPath $appEnv) -and -not (Test-Path -LiteralPath $appEnvExample)) {
    Write-TextFile $appEnvExample ("# $Project $EnvironmentName runtime config; chmod 600; never commit secrets")
  }

  Write-Output ("[deploy] initialized target $resolvedRoot for $Project/$EnvironmentName")
} catch {
  [Console]::Error.WriteLine(("[deploy][ERROR] " + $_.Exception.Message))
  exit 1
}
