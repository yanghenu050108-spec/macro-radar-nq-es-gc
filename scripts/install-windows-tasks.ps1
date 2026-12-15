[CmdletBinding()]
param(
    [switch]$Uninstall,
    [string]$TaskName = "MacroRadarTick",
    [int]$IntervalMinutes = 5,
    [string]$ProjectRoot = ""
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
    $ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
} else {
    $ProjectRoot = (Resolve-Path $ProjectRoot).Path
}

if ($Uninstall) {
    $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($null -eq $existing) {
        Write-Host "Scheduled task '$TaskName' is not installed."
        exit 0
    }
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Unregistered scheduled task '$TaskName'."
    exit 0
}

if ($IntervalMinutes -lt 1 -or $IntervalMinutes -gt 60) {
    throw "IntervalMinutes must be between 1 and 60."
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($null -eq $nodeCmd) {
    throw "Node.js ('node') was not found on PATH. Install Node >= 22.18.0 first."
}
$nodePath = $nodeCmd.Source

$stateDir = Join-Path $ProjectRoot ".state"
if (-not (Test-Path $stateDir)) {
    New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
}
$logPath = Join-Path $stateDir "scheduler.log"

# Run Node silently in the background using the local machine's outbound IP for WeCom
$escapedRoot = $ProjectRoot.Replace("'", "''")
$escapedNode = $nodePath.Replace("'", "''")
$escapedLog = $logPath.Replace("'", "''")
$psCommand = "Set-Location '$escapedRoot'; if (-not `$env:NO_PROXY) { `$env:NO_PROXY = 'qyapi.weixin.qq.com' }; & '$escapedNode' '--env-file-if-exists=.env' '--use-env-proxy' 'src/cli.ts' 'tick' *>> '$escapedLog'"

$action = New-ScheduledTaskAction `
    -Execute "powershell.exe" `
    -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"$psCommand`"" `
    -WorkingDirectory $ProjectRoot

$startTime = (Get-Date).AddMinutes(1)
$trigger = New-ScheduledTaskTrigger `
    -Once `
    -At $startTime `
    -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes) `
    -RepetitionDuration (New-TimeSpan -Days 3650)

$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -Hidden `
    -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 4)

Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -Description "NQ/ES/GC Macro Radar 5-minute tick for 08:00 BJT morning brief and T-60min WeCom alerts." `
    -Force | Out-Null

Write-Host "Installed Windows Scheduled Task '$TaskName'."
Write-Host "  ProjectRoot : $ProjectRoot"
Write-Host "  Node        : $nodePath"
Write-Host "  Interval    : every $IntervalMinutes minute(s)"
Write-Host "  LogFile     : $logPath"
Write-Host "Tip: Run '.\scripts\install-windows-tasks.ps1 -Uninstall' to remove."
