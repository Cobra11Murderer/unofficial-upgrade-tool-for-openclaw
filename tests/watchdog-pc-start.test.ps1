# The PC has only just started, and the gateway starts a minute or two after it.
. "$PSScriptRoot\lib.ps1"
Invoke-Tests {
    Import-Native
    # Windows' own list of sign-ins, against another way to read it.
    Import-Function 'gateway-watchdog.ps1' 'Get-SignIns'; $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $a = @(Get-SignIns 20); $b = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Winlogon'; Id = 7001; StartTime = (Get-Date).AddDays(-20) } -ErrorAction SilentlyContinue | Where-Object { "$($_.Properties[1].Value)" -eq $me })
    Check "the user's sign-ins, from Windows' log" ($a.Count -eq $b.Count -and (-not $a.Count -or ($a[-1] -is [datetime] -and $a[-1] -eq $b[0].TimeCreated))) "$($a.Count) / $($b.Count)"

    $h = New-TestHome 'pcstart'; Initialize-Watchdog; $port = 18976; $task = "OCUT pc start $PID"; New-TestTask $task; [void](Start-Server 18977 $script:posts); Set-Webhook 18977
    Save-Json @{ fullSpeed = $true; lowDiskGB = 0 } "$h\.openclaw\upgrade-tool-watchdog.json"
    $prio = { param($id) $p = [OCWatch.Native]::GetSpeed($id); "{0:X} {1} {2} {3}" -f $p[0], $p[1], $p[2], $p[3] }; $signed = { param([double]$MinAgo) Set-Content "$h\sign-ins.txt" (Get-Date).AddMinutes(-$MinAgo).ToString('o') }
    $snaps = { @(Get-ChildItem "$h\.openclaw\logs\gateway-down" -Directory -ErrorAction SilentlyContinue).Count }
    # One like OpenClaw's: known by its command line, listening after 5 seconds, started by Task Scheduler's stand-in 4 seconds after the watchdog.
    New-Item -ItemType Directory -Force "$h\dist" | Out-Null; Set-Content "$h\dist\index.js" "setTimeout(()=>require('http').createServer((q,r)=>r.end('ok')).listen(+process.argv[4],'127.0.0.1'),5000);setTimeout(()=>{},120000)"
    Set-Content "$h\late.js" "setTimeout(()=>{const p=require('child_process').spawn(process.execPath,[$(ConvertTo-Json "$h\dist\index.js"),'gateway','--port','$port'],{stdio:'ignore',detached:true});require('fs').writeFileSync($(ConvertTo-Json "$h\late.pid"),''+p.pid);p.unref()},4000)"
    $lock = "$h\.openclaw\tmp\openclaw\gateway.state.lock"; New-Item -ItemType Directory -Force (Split-Path $lock) | Out-Null; Set-Content $lock '{"pid":999999,"role":"gateway"}'
    & $signed 0.5; Set-WatchdogState; Add-Proc (Start-Process $NodeExe -ArgumentList "`"$h\late.js`"" -PassThru -WindowStyle Hidden)
    $at = [Diagnostics.Stopwatch]::StartNew(); $r = Invoke-Watchdog $port $task '-PcStartWaitSec 120'; $took = $at.Elapsed.TotalSeconds
    $id = [int]"0$(Get-Content "$h\late.pid" -ErrorAction SilentlyContinue)"; $is = $(if ($id) { Add-Proc (Get-Process -Id $id); & $prio $id }); $s = Read-Json $script:wdState
    Check 'it stays until the gateway has started, and gives it full speed' ($is -eq '20 2 5 1' -and $r.Log -match '(?s)DOWN: .*PC START: the PC had only just started \(sign-in at \d\d:\d\d:\d\d\).*SPEED kept at full.*RECOVERED: ') "$is | $($r.Log)"
    Check 'and no longer than that' ($took -lt 90) "$took s"
    Check 'up again, in its own notes too, and without a word to the user' ($s.lastKnownUp -and -not $s.downSince -and -not $s.pcStart -and -not $s.downCause -and $r.Log -notmatch 'toast' -and -not $r.Posts) "$($r.Log) $($r.Posts)"
    Check 'nothing went wrong, so no snapshot of it' ((& $snaps) -eq 0)
    $r = Invoke-Watchdog $port $task '-PcStartWaitSec 120'; Check 'the next run has nothing to say about it' ($r.Log -notmatch 'PC START|RECOVERED|DOWN') $r.Log
    Stop-Process -Id $id -Force; Remove-Item $lock; Start-Sleep -Milliseconds 500
    Save-Json @{ fullSpeed = $false; lowDiskGB = 0 } "$h\.openclaw\upgrade-tool-watchdog.json"   # or each run that finds it down looks out for it 45 seconds long

    & $signed 0.5; Set-WatchdogState; $r = Invoke-Watchdog $port $task '-PcStartWaitSec 6'; $s = Read-Json $script:wdState
    Check 'it never comes: still down' ($r.Log -match 'PC START: ' -and $r.Log -notmatch 'RECOVERED' -and -not $s.lastKnownUp -and $s.downSince -and $s.pcStart -and (& $snaps) -eq 0) $r.Log
    Update-WatchdogState @{ downSince = (Get-Date).AddMinutes(-5.5).ToString('o') }; $r = Invoke-Watchdog $port $task '-PcStartWaitSec 6'
    Check 'then it is an outage like any other, with an alert and a snapshot' ($r.Log -notmatch 'PC START' -and $r.Log -match 'snapshot saved' -and $r.Log -match 'toast: OpenClaw gateway DOWN' -and $r.Posts -match 'is DOWN' -and (& $snaps) -eq 1) $r.Log
    $v = Start-Server $port; $r = Invoke-Watchdog $port $task; Check 'the message when it is back says why' ($r.Posts -match 'It went down because the PC had only just started') $r.Posts; Stop-Server $v
    & $signed 20; Set-WatchdogState; $r = Invoke-Watchdog $port $task '-PcStartWaitSec 6'; Check 'signed in 20 minutes ago: no PC start' ($r.Log -match 'DOWN: ' -and $r.Log -notmatch 'PC START') $r.Log
    Disable-ScheduledTask -TaskName $task | Out-Null; & $signed 0.5; Set-WatchdogState; $r = Invoke-Watchdog $port $task '-PcStartWaitSec 2'; Check 'a task that is turned off is still what it says' ((Read-Json $script:wdState).downCause -match 'turned off') $r.Log

    # The tool's own list of outages, and the comparison of versions.
    $n = Get-Date; $n = $n.AddTicks(-($n.Ticks % 10000000)); $line = { param($t, $m) "[$($t.ToString('yyyy-MM-dd HH:mm:ss'))] $m" }; $url = 'gateway unreachable at http://127.0.0.1/'
    $out = { param([double]$Days, [double]$Min, [switch]$Pc, [string]$End = '') $t = $n.AddDays(-$Days); & $line $t "DOWN: $url, down for 0.0 min. Lock: none"; if ($Pc) { & $line $t 'PC START: the PC had only just started (sign-in at 09:13:34), and the gateway starts after it.' }; & $line $t.AddSeconds(1) 'CAUSE (stale-lock): a gateway lock left behind by a process that''s gone (PID 1).'; & $line $t.AddMinutes($Min) "RECOVERED: gateway responding again (was down since $($t.ToString('o'))).$End" }
    . ([scriptblock]::Create((Get-ScriptText 'uptimeSrc'))); Remove-Item "$h\sign-ins.txt"
    Set-Content $script:wdLog (@(& $line $n.AddDays(-8) 'OK: started') + (& $out 3 4 -Pc -End ' It started with the PC.') + (& $out 2 6) + (& $out 1 1 -End ' It was only too busy to answer.')); $o = @((Get-OutageHistory).Outages)
    Check 'the Uptime window: all three are over, also those with a reason behind it' ($o.Count -eq 3 -and @($o | Where-Object { $_.End }).Count -eq 3 -and [math]::Abs($o[2].Minutes - 1) -lt 0.1) ($o | ForEach-Object { "$($_.Start) $($_.Minutes) $($_.Cause)" })
    Check 'and only the one after the PC''s start has that as its cause' ($o[0].Cause -eq 'the PC had just started' -and $o[1].Cause -match 'gateway lock left behind') ($o.Cause -join ' | ')

    $imp = { param($Lines) Set-Content $script:wdLog $Lines; $j = @((& $ThisHost -NoProfile -ExecutionPolicy Bypass -File $script:wd -ImpactOnly) -join '' | ConvertFrom-Json | ForEach-Object { $_ })[-1]; $script:last = $j; "$(@($j.Rows | Where-Object { $_.Name -match '^(Outages|Uptime)$' } | ForEach-Object { "$($_.Before) > $($_.After) $($_.Change)" }) -join '; ') = $($j.Verdict)" }
    $ver = @((& $line $n.AddDays(-9) 'VERSION: OpenClaw 1.0.9 -> 1.1.0'), (& $line $n.AddDays(-1.4) 'VERSION: OpenClaw 1.1.0 -> 1.1.1'))
    $x = & $imp ($ver + (& $out 0.5 10 -Pc)); Check 'a start of the PC is not the new version''s fault' ($x -eq '0.0/day > 0.0/day about the same; 100.0% > 100.0% about the same = about the same') $x
    Set-Content "$h\sign-ins.txt" $n.AddDays(-0.5).AddSeconds(-30).ToString('o'); $x = & $imp ($ver + (& $out 0.5 10)); Check 'one from before the log said so: known by the sign-in' ($x -match '^0\.0/day > 0\.0/day') $x; Remove-Item "$h\sign-ins.txt"
    $x = & $imp ($ver + (& $out 0.5 90 -Pc)); Check 'but it counts if the gateway did not come up within an hour' ($x -match '^0\.0/day > 0\.7/day') $x
    $x = & $imp ($ver + (& $out 0.5 23)); Check 'a single outage makes no version worse' ($x -eq '0.0/day > 0.7/day more, but too few outages to tell; 100.0% > 98.9% lower, but too few outages to tell = about the same' -and $last.Detail -match 'There was no outage in 7 days before and one outage in 1\.4 days since: too few to tell\.') "$x | $($last.Detail)"
    $x = & $imp ($ver + (& $out 1.2 23) + (& $out 0.8 23) + (& $out 0.5 23)); Check 'three of them do' ($x -match '^0\.0/day > 2\.1/day more; 100\.0% > \d\d\.\d% lower = worse$') "$x | $($last.Detail)"
    $x = & $imp ($ver + (& $out 6 23) + (& $out 5 23) + (& $out 4 23) + (& $out 3 23) + (& $out 2 23)); Check 'five in the week before, none in the day since: that could be chance too' ($x -match '^0\.7/day > 0\.0/day fewer, but too few outages to tell') "$x | $($last.Detail)"
}
