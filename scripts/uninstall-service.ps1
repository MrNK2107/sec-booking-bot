$name = 'SEC Booking Bot'
Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName $name -Confirm:$false
Write-Host "Removed scheduled task '$name'."
