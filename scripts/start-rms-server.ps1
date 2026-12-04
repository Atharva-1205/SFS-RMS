$ErrorActionPreference = 'Stop'

$hmsRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$serverDir = Join-Path $hmsRoot 'server'
$desktopDist = Join-Path $hmsRoot 'desktop\dist\index.html'
$entryJs = Join-Path $serverDir 'dist\index.js'
$logDir = Join-Path $serverDir 'logs'
$stopFlag = Join-Path $logDir '.stop'
$supervisorScript = Join-Path $PSScriptRoot 'server-supervisor.ps1'
$taskName = 'SFS-RMS-AlwaysOn-Server'

function Test-RmsHealth {
    try {
        $resp = Invoke-WebRequest -Uri 'http://127.0.0.1:4000/api/v1/settings/health' -UseBasicParsing -TimeoutSec 2
        return ($resp.StatusCode -eq 200)
    } catch {
        return $false
    }
}

if (Test-RmsHealth) {
    Write-Output 'SEA.FIRE.SALT. RMS Server is already running continuously on http://127.0.0.1:4000'
    exit 0
}

if ((-not (Test-Path $entryJs)) -or (-not (Test-Path $desktopDist))) {
    Write-Output 'Building shared, server, and RMS frontend bundles...'
    Push-Location $hmsRoot
    npm run build
    if ($LASTEXITCODE -ne 0) {
        Pop-Location
        throw 'Build failed. Unable to start production RMS server.'
    }
    Pop-Location
}

New-Item -ItemType Directory -Force -Path $logDir | Out-Null
if (Test-Path $stopFlag) {
    Remove-Item -Force $stopFlag -ErrorAction SilentlyContinue
}

# Prefer Windows Scheduled Task when registered so the OS service supervisor owns the process
$scheduledTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($scheduledTask) {
    Start-ScheduledTask -TaskName $taskName
} else {
    Start-Process -FilePath 'powershell.exe' `
        -ArgumentList @('-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', "`"$supervisorScript`"") `
        -WorkingDirectory $hmsRoot `
        -WindowStyle Hidden
}

$ready = $false
for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-RmsHealth) {
        $ready = $true
        break
    }
}

if (-not $ready) {
    throw "RMS server did not become healthy within 15 seconds. Check logs at $logDir\server.err.log"
}

Write-Output 'SEA.FIRE.SALT. RMS Server & UI is running continuously in background at http://127.0.0.1:4000'
