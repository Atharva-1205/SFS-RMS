$ErrorActionPreference = 'Continue'

$hmsRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$logDir = Join-Path $hmsRoot 'server\logs'
$stopFlag = Join-Path $logDir '.stop'
$pidFile = Join-Path $logDir 'server.pid'
$supPidFile = Join-Path $logDir 'supervisor.pid'

New-Item -ItemType Directory -Force -Path $logDir | Out-Null
Set-Content -Path $stopFlag -Value (Get-Date -Format 'o') -Encoding Ascii

if (Get-ScheduledTask -TaskName 'SFS-RMS-AlwaysOn-Server' -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName 'SFS-RMS-AlwaysOn-Server' -ErrorAction SilentlyContinue
}

foreach ($file in @($supPidFile, $pidFile)) {
    if (Test-Path $file) {
        $rawPid = (Get-Content $file -ErrorAction SilentlyContinue | Select-Object -First 1)
        if ($rawPid -and ($rawPid -match '^\d+$')) {
            Stop-Process -Id ([int]$rawPid) -Force -ErrorAction SilentlyContinue
        }
        Remove-Item -Force $file -ErrorAction SilentlyContinue
    }
}

# Stop any remaining HMS dev/prod server, supervisor, or watcher processes holding port 4000
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*server-supervisor.ps1*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

$devWatchers = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object {
        $_.CommandLine -like '*Sea Fire Salt*HMS*tsx*src*index.ts*' -or
        $_.CommandLine -like '*Sea Fire Salt*HMS*server*dist*index.js*'
    }
foreach ($p in $devWatchers) {
    if ($p.ParentProcessId) {
        $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)" -ErrorAction SilentlyContinue
        if ($parent -and $parent.Name -eq 'node.exe' -and $parent.CommandLine -like '*tsx*') {
            Stop-Process -Id $parent.ProcessId -Force -ErrorAction SilentlyContinue
        }
    }
    Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
}

Get-NetTCPConnection -LocalPort 4000 -State Listen -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Write-Output 'SEA.FIRE.SALT. RMS background server stopped.'

