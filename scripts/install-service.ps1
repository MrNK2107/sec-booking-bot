<#
  Registers the bot as a Windows Scheduled Task ("SEC Booking Bot") for the current user.
  It runs headless every day at -At (default 07:00) and at logon, restarts on failure,
  and keeps watching for up to SERVICE_MAX_RUNTIME_MINUTES (default 600).
  Usage:  pwsh scripts/install-service.ps1 [-At 07:00] [-RunNow]
#>
param([string]$At = '07:00', [switch]$RunNow)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$cmd  = Join-Path $root 'scripts\run-service.cmd'
$name = 'SEC Booking Bot'

$action   = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$cmd`"" -WorkingDirectory $root
$triggers = @(
  (New-ScheduledTaskTrigger -Daily -At $At),
  (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME)
)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 5) `
  -ExecutionTimeLimit (New-TimeSpan -Hours 12) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $name -Action $action -Trigger $triggers -Settings $settings `
  -Principal $principal -Description 'Books Saveetha event slots listed in targets.json' -Force | Out-Null
Write-Host "Installed scheduled task '$name' (daily $At + at logon). Logs: $root\logs\service.log"
if ($RunNow) { Start-ScheduledTask -TaskName $name; Write-Host 'Started now.' }
