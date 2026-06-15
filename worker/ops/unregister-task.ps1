# Removes the ClaudeWardrobeWorker scheduled task. Idempotent: no-op if it doesn't exist.
$ErrorActionPreference = 'Stop'
$TaskName = 'ClaudeWardrobeWorker'
$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($null -eq $existing) {
  Write-Host "'$TaskName' is not registered - nothing to do."
  return
}
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
Write-Host "Removed scheduled task '$TaskName'."
