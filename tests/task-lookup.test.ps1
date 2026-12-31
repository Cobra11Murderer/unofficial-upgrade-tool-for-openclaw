# Windows' own way to look up or delete a scheduled task (Get-ScheduledTask, Unregister-ScheduledTask) goes through all of
# them, and fails when any program deletes any task meanwhile: it says that the wanted one doesn't exist. Up to v1.27.0 the
# watchdog then called the gateway's task missing, and an upgrade could start without the watchdog knowing. Here a task is
# made and deleted all the time while the tool looks for others.
. "$PSScriptRoot\lib.ps1"
Invoke-Tests {
    $h = New-TestHome 'task-lookup'; $port = 18975; $lock = "Global\OCUT-lookup-$PID"; $me = "OCUT lookup $PID"; $task = "$me gateway"; $dog = "$me watchdog"; $tray = "$me tray"; $n = "$me other"
    $script:tasks += $tray, $n; New-TestTask $task; New-TestTask $dog
    $make = { param($name) Register-ScheduledTask -TaskName $name -Action (New-ScheduledTaskAction -Execute 'cmd.exe' -Argument '/c exit 0') -Force | Out-Null }
    $stop = New-Object System.Threading.ManualResetEvent $false; $ps = [powershell]::Create()
    [void]$ps.AddScript({ param($from, $name, $stop) $s = New-Object -ComObject Schedule.Service; $s.Connect(); $f = $s.GetFolder('\'); $xml = $f.GetTask($from).Xml; $n = 0; while (-not $stop.WaitOne(5)) { $n++; [void]$f.RegisterTask("$name$n", $xml, 6, $null, $null, 3); [void]$stop.WaitOne(15); $f.DeleteTask("$name$n", 0) }; $n })   # a new name each time: one that is back at once isn't missed
    foreach ($a in $task, "$me busy", $stop) { [void]$ps.AddArgument($a) }; $run = $ps.BeginInvoke()
    try {
        $e = ''; for ($i = 0; $i -lt 60 -and -not $e; $i++) { try { [void](Get-ScheduledTask -TaskName $task -ErrorAction Stop) } catch { $e = "$($_.CategoryInfo.Category), $($_.FullyQualifiedErrorId)" } }
        Check "Windows' own lookup fails meanwhile, as if the task didn't exist (or this test shows nothing)" ($e -like 'ObjectNotFound, HRESULT 0x80070002*') $e
        $ok = 0; foreach ($i in 1..150) { if ((Get-TaskQuick $task -Stop).State -eq 'Ready') { $ok++ } }; Check "the tool's finds it every time" ($ok -eq 150) "$ok of 150"
        $e = ''; try { [void](Get-TaskQuick "$me none" -Stop) } catch { $e = "$($_.CategoryInfo.Category): $($_.Exception.Message)" }
        Check "one that isn't there: nothing, or an error that says so" ($null -eq (Get-TaskQuick "$me none") -and $e -eq "ObjectNotFound: there's no scheduled task '$me none'") $e
        $script:taskFolder = New-Object psobject | Add-Member -MemberType ScriptMethod -Name GetTask -Value { throw 'the service has restarted' } -PassThru
        Check 'Task Scheduler has restarted since: asked anew' ((Get-TaskQuick $task -Stop).State -eq 'Ready')
        Check 'names' ((@(Get-TaskNames "$me *" | Where-Object { $_ -notlike "$me busy*" } | Sort-Object) -join ',') -eq "$task,$dog")
        $e = @(foreach ($i in 1..15) { & $make $n; Remove-TaskQuick $n; if (Get-TaskQuick $n) { $i } }); Remove-TaskQuick $n; Check 'deleted every time, and one that is gone already is fine' (-not $e) "$e"

        # A run of the tool tells the watchdog
        Initialize-Watchdog @{ 'Global\OpenClawUpgradeToolAtWork' = $lock }; $text = Get-ScriptText 'openClawProcSrc', 'invokeOpenClawCommandSrc'
        foreach ($r in @(@('"OpenClaw Gateway Watchdog"', "`"$dog`""), @('Global\OpenClawUpgradeToolAtWork', $lock))) { if (-not $text.Contains($r[0])) { throw "the job doesn't contain $($r[0])" }; $text = $text.Replace($r[0], $r[1]) }
        $said = @(& ([scriptblock]::Create("$text`r`n1..15 | ForEach-Object { Suspend-GatewayWatchdog 'a test'; Resume-GatewayWatchdog }"))); Check 'a run of the tool always reaches the watchdog' (@($said | Where-Object { $_ -eq $true }).Count -eq 15) ($said -join ' ')
        # The watchdog, while the gateway is down
        $log = @(foreach ($i in 1..3) { Set-WatchdogState @{ lastKnownUp = $false; downSince = (Get-Date).AddMinutes(-6).ToString('o') }; (Invoke-Watchdog $port $task).Log })
        Check "the watchdog doesn't call the gateway's task missing" (@($log -match 'CAUSE \(not-running\)').Count -eq 3 -and -not ($log -match 'no-task')) ($log -join ' / ')
        # Start with Windows, and uninstalling
        Import-Function 'upgrade-gui.ps1' 'Set-StartupTask'; $startupTaskName = $tray; $script:said = @(); function script:Log($m) { $script:said += $m }
        foreach ($i in 1..5) { & $make $tray; Set-StartupTask $false; if (Get-TaskQuick $tray) { $script:said += 'still there' } }; Check 'Start with Windows: off means off' ((@($script:said | Select-Object -Unique) -join ', ') -eq 'Start with Windows: off') ($script:said -join ', ')
        $t = [IO.File]::ReadAllText("$Repo\uninstall-watchdog-task.ps1").Replace("'OpenClaw Gateway Watchdog'", "'$n'").Replace("'OpenClaw Upgrade Tool (tray)'", "'$tray'")
        if ($t -match "'OpenClaw " -or -not $t.Contains($n) -or -not $t.Contains($tray)) { throw 'the uninstall script would delete the real tasks' }; Set-Content "$h\uninstall.ps1" $t
        # Asking for administrator rights is only noted here.
        $said = @(foreach ($i in 1..3) { & $make $n; & $make $tray; & $ThisHost -NoProfile -ExecutionPolicy Bypass -Command "function Start-Process { 'asked' }; & '$h\uninstall.ps1'"; if ((Get-TaskQuick $n) -or (Get-TaskQuick $tray)) { 'still there' } })
        $said += @(& $ThisHost -NoProfile -ExecutionPolicy Bypass -Command "function Start-Process { 'asked' }; & '$h\uninstall.ps1'"); Check 'uninstalling leaves no task behind, and asks for nothing' (-not $said) ($said -join ', ')
    } finally { [void]$stop.Set(); $made = "$($ps.EndInvoke($run))"; $why = "$($ps.Streams.Error)"; $ps.Dispose(); $script:tasks += @(Get-TaskNames "$me busy*") }
    Check 'another one was made and deleted all the while' ([int]$made -gt 100) "$made times $why"

    # An object to change can only come from Windows' own lookup, so that is repeated. A stand-in for it: fails twice.
    Import-Module ScheduledTasks; $script:calls = 0
    function script:Get-ScheduledTask { [CmdletBinding()]param([string]$TaskName) $script:calls++; if ($script:calls -le 2 -or $TaskName -eq 'none') { throw (New-Object System.Management.Automation.ErrorRecord((New-Object Exception 'not found'), $(if ($TaskName -eq 'none') { 'CmdletizationQuery_NotFound' } else { 'HRESULT 0x80070002' }), 'ObjectNotFound', $null)) }; "the task $TaskName" }
    Check 'a task to change: asked again' ((Get-TaskObject 'x') -eq 'the task x' -and $script:calls -eq 3) "$($script:calls) calls"
    $script:calls = 0; $e = ''; try { Get-TaskObject 'none' } catch { $e = "$_" }; Check 'but not for one that really is missing' ($e -eq 'not found' -and $script:calls -eq 1) "$($script:calls) calls, $e"
    Remove-Item function:script:Get-ScheduledTask

    $src = (Get-ScriptText 'taskSrc') -replace "`r"; $w = [IO.File]::ReadAllText("$Repo\gateway-watchdog.ps1") -replace "`r"; Check 'the watchdog has the same functions' ($src.Length -gt 2000 -and $w.Contains($src))
}
