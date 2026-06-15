# Registers ClaudeWardrobeWorker: every 5 min, StartWhenAvailable, interactive logon,
# action = wscript.exe + the hidden VBS wrapper (NEVER a bare console exe - the no-popup rule).
# Run from a real (non-sandbox) elevated-not-required PowerShell session on the user's machine.
$ErrorActionPreference = 'Stop'
$TaskName = 'ClaudeWardrobeWorker'
$Vbs      = Join-Path $HOME 'Projects\wardrobe\worker\ops\run-hidden.vbs'
if (-not (Test-Path $Vbs)) { throw "VBS wrapper not found: $Vbs" }

$action = New-ScheduledTaskAction `
  -Execute 'wscript.exe' `
  -Argument ('"{0}"' -f $Vbs)

# Every 5 minutes, indefinitely, starting now.
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) `
  -RepetitionInterval (New-TimeSpan -Minutes 5) `
  -RepetitionDuration ([TimeSpan]::MaxValue)

$settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -MultipleInstances IgnoreNew

$principal = New-ScheduledTaskPrincipal `
  -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) `
  -LogonType Interactive `
  -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName `
  -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description 'Wardrobe local worker: one-shot tick every 5 min via hidden VBS (no popup).' `
  -Force | Out-Null

Write-Host "Registered '$TaskName' (5-min, StartWhenAvailable, wscript+VBS)."

<#
================ MANUAL VERIFICATION CHECKLIST (run once on the real machine) ================
Acceptance is BY SIDE EFFECT, not LastResult=0. Do every step in a real PowerShell session.

  0. PREREQUISITE - DATABASE_URL_UNPOOLED MUST be configured first.
     Registration is DEFERRED until the database secret exists. Without it the worker tick
     fail-fasts every 5 minutes (assertSecrets() throws "Missing required secret:
     DATABASE_URL_UNPOOLED"), polluting run_log.txt with failures. Set the secret in
     worker\.env (or the user environment) BEFORE registering. To register / remove then:
       powershell -NoProfile -ExecutionPolicy Bypass -File .\worker\ops\register-task.ps1
       powershell -NoProfile -ExecutionPolicy Bypass -File .\worker\ops\unregister-task.ps1

  1. REGISTER
       powershell -NoProfile -ExecutionPolicy Bypass -File .\worker\ops\register-task.ps1
     Confirm shape:
       $t = Get-ScheduledTask -TaskName ClaudeWardrobeWorker
       $t.Actions[0].Execute                  # MUST be: wscript.exe   (never node.exe/tsx)
       $t.Actions[0].Arguments                # MUST end in: run-hidden.vbs
       $t.Triggers[0].Repetition.Interval     # MUST be: PT5M
       $t.Settings.StartWhenAvailable         # MUST be: True

  2. CAPTURE BASELINE
       $log = "$HOME\.wardrobe-worker\data\run_log.txt"
       $before = (Get-Content $log -ErrorAction SilentlyContinue | Measure-Object -Line).Lines

  3. RUN THE TASK AND WATCH FOR WINDOWS (start the EnumWindows monitor from run-hidden.vbs's
     test block first, then:)
       Start-ScheduledTask -TaskName ClaudeWardrobeWorker
       do { Start-Sleep -Milliseconds 500 } while ((Get-ScheduledTask -TaskName ClaudeWardrobeWorker).State -eq 'Running')

  4. ASSERT SIDE EFFECT (the proof):
       $after = (Get-Content $log | Measure-Object -Line).Lines
       # PASS if $after -eq $before + 1   (one fresh heartbeat line)
       Get-Content $log -Tail 1           # MUST be a brand-new tick timestamp
     And the DB heartbeat / jobs.finished_at advanced (per worker queue heartbeat()).

  5. ASSERT NO POPUP (the no-popup rule):
       The EnumWindows monitor MUST report EMPTY - no CASCADIA_HOSTING_WINDOW_CLASS, no
       OpenConsole window appeared while the task fired. Also watch the screen directly:
       NO empty terminal window flashes. (-WindowStyle Hidden would still flash; the VBS
       Run(cmd,0,True) does not.)

  6. NEGATIVE CONTROL (optional, proves the test detects a popup): temporarily change the
     action to node.exe directly, Start-ScheduledTask, and confirm the monitor DOES catch a
     window - then restore the wscript+VBS action. This proves the monitor isn't a false PASS.

  7. LEAVE-AS-INTENDED: task remains registered (5-min, StartWhenAvailable) for normal ops.
     To remove: powershell -File .\worker\ops\unregister-task.ps1
=============================================================================================
#>
