' Wardrobe worker - Task Scheduler entrypoint. Runs ONE worker tick with NO visible window.
' Task Scheduler launching node/tsx (a console app) directly opens a visible (empty) Windows
' Terminal window - the documented 2026-06-12 "empty terminals" failure mode. Routing through
' wscript + Run(...,0,...) hides it from the start; -WindowStyle Hidden does NOT (it still flashes).
' Same proven pattern as ~\.claude-heartbeat\run-watcher.vbs and ~\.file-organizer\run-hidden-ps.vbs.
' 0 = hidden window; True = wait, so the task's run state and exit code (LastResult) stay meaningful.
Option Explicit
Dim sh, repo, tsx, entry, cmd
Set sh = CreateObject("WScript.Shell")
repo  = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\Projects\wardrobe"
' Run one one-shot tick via the workspace's tsx (no build step). cmd /c so we can cd first.
cmd = "cmd /c cd /d """ & repo & """ && " & _
      """C:\Program Files\nodejs\node.exe"" "".\node_modules\tsx\dist\cli.mjs"" "".\worker\src\index.ts"""
WScript.Quit sh.Run(cmd, 0, True)
