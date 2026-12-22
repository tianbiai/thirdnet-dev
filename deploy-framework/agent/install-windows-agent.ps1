[CmdletBinding(SupportsShouldProcess=$true)]
param(
  [string]$JenkinsUrl = '',
  [string]$NodeName = '',
  [string]$SecretFile = '',
  [string]$WorkDir = 'C:\jenkins-agent\work',
  [string]$InstallDir = 'C:\jenkins-agent',
  [string]$WinSwPath = '',
  # Local account the service runs as. Empty = LocalSystem (give a dedicated account whenever possible).
  [string]$ServiceAccount = '',
  [string]$ServicePassword = ''
)

# Installs a Jenkins inbound agent (outbound WebSocket) as a Windows service through WinSW.
# WhatIf prints the planned configuration with the secret masked; it never writes anything.

$ErrorActionPreference = 'Stop'

try {
  if (-not $JenkinsUrl) { throw 'missing -JenkinsUrl' }
  if (-not $NodeName) { throw 'missing -NodeName' }
  if (-not $SecretFile) { throw 'missing -SecretFile' }
  if (-not (Test-Path -LiteralPath $SecretFile)) { throw "secret file not found: $SecretFile" }

  $baseUrl = $JenkinsUrl.TrimEnd('/')
  $secret = ([System.IO.File]::ReadAllText($SecretFile)).Trim()
  if (-not $secret) { throw 'secret file is empty' }

  $agentJar = Join-Path $InstallDir 'agent.jar'
  $serviceId = 'jenkins-agent-' + $NodeName
  if (-not $WinSwPath) { $WinSwPath = Join-Path $InstallDir 'WinSW.exe' }
  $winSwExe = [System.IO.Path]::GetFileName($WinSwPath)
  $winSwXml = Join-Path $InstallDir ($serviceId + '.xml')

  $serviceAccountXml = ''
  if ($ServiceAccount) {
    $escapedAccount = [System.Security.SecurityElement]::Escape($ServiceAccount)
    $escapedPassword = [System.Security.SecurityElement]::Escape($ServicePassword)
    $serviceAccountXml = "`n  <serviceaccount>`n    <username>$escapedAccount</username>`n    <password>$escapedPassword</password>`n    <allowservicelogon>true</allowservicelogon>`n  </serviceaccount>"
  }

  $xml = @"
<service>
  <id>$serviceId</id>
  <name>Jenkins Agent ($NodeName)</name>
  <description>Jenkins inbound agent connecting over WebSocket</description>
  <executable>java</executable>
  <arguments>-jar "$agentJar" -url "$baseUrl" -webSocket -secret "$secret" -name "$NodeName" -workDir "$WorkDir"</arguments>
  <onfailure action="restart" delay="10 sec"/>
  <log mode="roll"/>$serviceAccountXml
</service>
"@

  if ($WhatIfPreference) {
    $masked = $xml.Replace($secret, '***')
    if ($ServicePassword) { $masked = $masked.Replace($ServicePassword, '***') }
    Write-Output '# WhatIf: would create the install and work directories and download agent.jar'
    Write-Output "# WhatIf: would write the WinSW configuration to $winSwXml and restrict it to Administrators and SYSTEM"
    Write-Output $masked
    Write-Output "# WhatIf: would register and start the service with $winSwExe"
    exit 0
  }

  if (-not (Test-Path -LiteralPath $WinSwPath)) {
    throw "WinSW.exe not found: $WinSwPath. Download WinSW, pass -WinSwPath, or place it in $InstallDir"
  }

  New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
  New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
  Invoke-WebRequest -UseBasicParsing -Uri "$baseUrl/jnlpJars/agent.jar" -OutFile $agentJar
  [System.IO.File]::WriteAllText($winSwXml, $xml, (New-Object System.Text.UTF8Encoding($false)))
  # The configuration holds the agent secret: only Administrators and SYSTEM may read it.
  & icacls.exe $winSwXml /inheritance:r /grant:r '*S-1-5-32-544:(F)' '*S-1-5-18:(F)' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "could not restrict access to $winSwXml (icacls exit $LASTEXITCODE)" }

  & $WinSwPath install
  if ($LASTEXITCODE -ne 0) { throw "WinSW install failed with exit code $LASTEXITCODE" }
  & $WinSwPath start
  if ($LASTEXITCODE -ne 0) { throw "WinSW start failed with exit code $LASTEXITCODE" }

  Write-Output "Jenkins agent service installed and started (node: $NodeName)"
} catch {
  [Console]::Error.WriteLine(("[agent][ERROR] " + $_.Exception.Message))
  exit 1
}
