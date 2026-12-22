param(
  [string]$Project = '',
  [string]$Component = '',
  [Alias('Env')][string]$EnvironmentName = '',
  [string]$Build = '',
  [string]$Reason = '',
  [string]$Root = ''
)

$ErrorActionPreference = 'Stop'
$toolsDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$fwScripts = Join-Path $toolsDir 'framework\scripts'
if (-not (Test-Path -LiteralPath (Join-Path $fwScripts 'rollback.ps1'))) {
  [Console]::Error.WriteLine("[deploy][ERROR] framework runtime not found under $fwScripts")
  exit 1
}
. (Join-Path (Join-Path $fwScripts 'adapters') 'windows-common.ps1')

try {
  if (-not $Project) { throw 'missing -Project' }
  if (-not $Component) { throw 'missing -Component' }
  if (-not $EnvironmentName) { throw 'missing -Env' }

  $resolvedRoot = Get-DeployRoot $Project $EnvironmentName $Root
  if (-not $Build) { $Build = Get-PrevBuild $resolvedRoot $Component }
  if (-not $Build) { throw "no previous build available for $Component in $resolvedRoot" }
  if (-not $Reason) { $Reason = 'local-emergency' }

  Write-Output ("[deploy] local rollback: $Component -> build $Build (reason: $Reason)")
  $rollback = Join-Path $fwScripts 'rollback.ps1'
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & $rollback -Project $Project -Component $Component -Env $EnvironmentName -Build $Build -Reason $Reason -Root $resolvedRoot
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $old
  }
  exit $code
} catch {
  [Console]::Error.WriteLine(("[deploy][ERROR] " + $_.Exception.Message))
  exit 1
}
