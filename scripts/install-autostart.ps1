$ErrorActionPreference = 'Stop'

$hmsRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$supervisorScript = Join-Path $PSScriptRoot 'server-supervisor.ps1'
$taskName = 'SFS-RMS-AlwaysOn-Server'

Write-Output 'Building production RMS packages...'
Push-Location $hmsRoot
npm run build
if ($LASTEXITCODE -ne 0) {
    Pop-Location
    throw 'HMS build failed.'
}
Pop-Location

$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)

$action = New-ScheduledTaskAction `
    -Execute 'powershell.exe' `
    -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$supervisorScript`"" `
    -WorkingDirectory $hmsRoot

if ($isAdmin) {
    $trigger = New-ScheduledTaskTrigger -AtStartup
    $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
} else {
    $trigger = New-ScheduledTaskTrigger -AtLogOn
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
}

$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Seconds 0) `
    -RestartCount 999 `
    -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask `
    -TaskName $taskName `
    -Action $action `
    -Trigger $trigger `
    -Principal $principal `
    -Settings $settings `
    -Description 'Keeps the SEA.FIRE.SALT. RMS Server & Web UI running continuously on port 4000.' `
    -Force | Out-Null

Write-Output "Registered Windows auto-start task '$taskName' cleanly."

# Also ensure server is currently running cleanly right now
$startScript = Join-Path $PSScriptRoot 'start-rms-server.ps1'
& $startScript
