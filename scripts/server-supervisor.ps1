$ErrorActionPreference = 'Continue'

$hmsRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$serverDir = Join-Path $hmsRoot 'server'
$logDir = Join-Path $serverDir 'logs'
$logFile = Join-Path $logDir 'server.log'
$errLogFile = Join-Path $logDir 'server.err.log'
$pidFile = Join-Path $logDir 'server.pid'
$supPidFile = Join-Path $logDir 'supervisor.pid'
$stopFlag = Join-Path $logDir '.stop'
$entryJs = Join-Path $serverDir 'dist\index.js'

New-Item -ItemType Directory -Force -Path $logDir | Out-Null
Set-Content -Path $supPidFile -Value $PID -Encoding Ascii

$env:NODE_ENV = 'production'

while (-not (Test-Path $stopFlag)) {
    # Rotate oversized log files (> 5 MB) cleanly
    foreach ($f in @($logFile, $errLogFile)) {
        if ((Test-Path $f) -and ((Get-Item $f).Length -gt 5MB)) {
            Move-Item -Force $f "$f.1"
        }
    }

    Add-Content -Path $logFile -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] Starting SEA.FIRE.SALT. RMS server..."

    $proc = Start-Process -FilePath 'node' `
        -ArgumentList "`"$entryJs`"" `
        -WorkingDirectory $serverDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $logFile `
        -RedirectStandardError $errLogFile `
        -PassThru

    Set-Content -Path $pidFile -Value $proc.Id -Encoding Ascii
    $proc.WaitForExit()
    $exitCode = $proc.ExitCode

    if (Test-Path $pidFile) {
        Remove-Item -Force $pidFile -ErrorAction SilentlyContinue
    }

    if (Test-Path $stopFlag) {
        Add-Content -Path $logFile -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] RMS server stopped by supervisor flag."
        break
    }

    Add-Content -Path $logFile -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] RMS server exited (code $exitCode). Restarting in 3 seconds..."
    Start-Sleep -Seconds 3
}

if (Test-Path $supPidFile) {
    Remove-Item -Force $supPidFile -ErrorAction SilentlyContinue
}

