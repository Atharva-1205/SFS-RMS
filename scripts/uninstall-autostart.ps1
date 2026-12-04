$ErrorActionPreference = 'Stop'

$taskName = 'SFS-RMS-AlwaysOn-Server'
$stopScript = Join-Path $PSScriptRoot 'stop-rms-server.ps1'

& $stopScript

if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    Write-Output "Removed Windows auto-start task '$taskName'."
} else {
    Write-Output "Auto-start task '$taskName' was not registered."
}

