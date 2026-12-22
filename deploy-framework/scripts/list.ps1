param(
  [string]$Project = '',
  [string]$Component = '',
  [Alias('Env')][string]$EnvironmentName = '',
  [string]$Root = ''
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path (Join-Path $scriptDir 'adapters') 'windows-common.ps1')

try {
  if (-not $Project) { throw 'missing -Project' }
  if (-not $Component) { throw 'missing -Component' }
  if (-not $EnvironmentName) { throw 'missing -Env' }

  $resolvedRoot = Get-DeployRoot $Project $EnvironmentName $Root
  $cur = Get-CurrentBuild $resolvedRoot $Component
  $prev = Get-PrevBuild $resolvedRoot $Component
  if (-not $cur) { $cur = '-' }
  if (-not $prev) { $prev = '-' }
  Write-Output "CURRENT build=$cur prev=$prev component=$Component env=$EnvironmentName"

  $hist = Join-Path (Join-Path $resolvedRoot 'state') ($Component + '-history.jsonl')
  if (Test-Path -LiteralPath $hist) {
    foreach ($line in [System.IO.File]::ReadAllLines($hist)) {
      if ($line) { Write-Output $line }
    }
  }
} catch {
  [Console]::Error.WriteLine(("[deploy][ERROR] " + $_.Exception.Message))
  exit 1
}
