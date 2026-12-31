# Straight from Task Scheduler: Unregister-ScheduledTask goes through every task there is, and fails when any program deletes
# one of its own meanwhile. That would leave these behind, starting programs that are gone.
$service = New-Object -ComObject Schedule.Service; $service.Connect(); $folder = $service.GetFolder('\')
if (-not $folder) { exit 0 }   # Task Scheduler doesn't answer
try { $folder.DeleteTask('OpenClaw Gateway Watchdog', 0) } catch {
    # Fine if it was never installed, or already removed.
}
# "Start with Windows" logon task (Settings). It runs elevated, so removing it can need admin:
# ask once (UAC) only if it exists and the plain attempt was refused.
$tray = 'OpenClaw Upgrade Tool (tray)'
try { $folder.DeleteTask($tray, 0) } catch {
    if ($_.Exception.GetBaseException().HResult -ne -2147024894) {   # that would be: no such task
        try {
            Start-Process powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList @(
                '-NoProfile', '-Command', "`$s = New-Object -ComObject Schedule.Service; `$s.Connect(); `$s.GetFolder('\').DeleteTask('$tray', 0)")
        } catch {}
    }
}
exit 0
