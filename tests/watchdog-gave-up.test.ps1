# The gateway begins to start and gives up by itself: why, and that it's started again when that can have passed.
. "$PSScriptRoot\lib.ps1"
Invoke-Tests {
    $h = New-TestHome 'gaveup'; Initialize-Watchdog; $port = 18979; $task = "OCUT gave up $PID"; [void](Start-Server 18980 $script:posts); Set-Webhook 18980; $dir = "$h\.openclaw\logs\stability"
    Save-Json @{ fullSpeed = $false; lowDiskGB = 0 } "$h\.openclaw\upgrade-tool-watchdog.json"; New-FakeGateway $h $port $task
    $src = (Get-ScriptText 'startFailureSrc') -replace "`r"; . ([scriptblock]::Create($src))
    Check 'the watchdog has the same function' ($src.Length -gt 1500 -and ([IO.File]::ReadAllText("$Repo\gateway-watchdog.ps1") -replace "`r").Contains($src))
    $n = 0; $report = { param($Message, [double]$MinAgo = 0) New-Item -ItemType Directory -Force $dir | Out-Null; $f = "$dir\openclaw-stability-2026-01-01T00-00-0$($script:n++)-gateway.startup_failed.json"; [IO.File]::WriteAllText($f, (ConvertTo-Json -InputObject @{ reason = 'gateway.startup_failed'; error = @{ message = $Message } })); (Get-Item $f).LastWriteTime = (Get-Date).AddMinutes(-$MinAgo) }
    $clear = { Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue }; $before = (Get-Date).AddMinutes(-10)
    Check 'no report: nothing to say' ($null -eq (Get-StartFailure $before))
    foreach ($c in @(@('unexpected state: NoState', "Tailscale wasn't ready yet", $true), @('Warning: client version "1.2.3" != tailscaled server version "1.2.4" unexpected state: NoState', "Tailscale wasn't ready yet", $true), @('Tailscale route claim did not become ready within 15 seconds', "Tailscale wasn't ready yet", $true),
                     @('unexpected state: NeedsLogin', "Tailscale isn't signed in", $false), @('unexpected state: Stopped', 'Tailscale is switched off', $false), @('worker task timed out', 'something took too long (worker task timed out)', $true), @("Invalid config at $h\x.json: `n bad.", 'Invalid config at ~\x.json: bad', $false),
                     @('refused: abcdEFGH1234-abcdEFGH1234_xyz here', 'refused: ... here', $false), @('', "its report doesn't say why", $false))) {
        & $clear; & $report 'an older one' 5; & $report $c[0]; $f = Get-StartFailure $before; Check "why: $($c[1])" ($f.Why -eq $c[1] -and $f.Passes -eq $c[2] -and $f.Text -match '^the gateway gave up at \d\d:\d\d while it was starting: ') "$($f.Why) $($f.Passes)" }
    & $clear; & $report 'unexpected state: NoState' 30; Check 'one from before does not count' ($null -eq (Get-StartFailure $before))

    # Down for two minutes: too early for the usual restart.
    $down = { param([hashtable]$More = @{}) $s = @{ lastKnownUp = $false; downSince = (Get-Date).AddMinutes(-2).ToString('o'); downCause = 'no gateway process is running.'; downCauseCode = 'not-running' }; foreach ($k in $More.Keys) { $s[$k] = $More[$k] }; Set-WatchdogState $s }
    $up = { for ($i = 0; $i -lt 50; $i++) { if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { return $true }; Start-Sleep -Milliseconds 200 }; $false }
    & $clear; & $down; $r = Invoke-Watchdog $port $task; Check 'without a report it waits as before' ($r.Log -match 'DOWN: ' -and $r.Log -notmatch 'gave up|AUTOFIX|Attempting') $r.Log
    & $report 'Invalid config'; & $down; $r = Invoke-Watchdog $port $task; Check 'a reason that stays: said, and not started again and again' ($r.Log -match 'CAUSE \(gave-up\): the gateway gave up at \d\d:\d\d while it was starting: Invalid config\. No gateway process is running' -and $r.Log -notmatch 'AUTOFIX|Attempting') $r.Log
    $r = Invoke-Watchdog $port $task; Check 'and said once' ($r.Log -match 'DOWN: ' -and $r.Log -notmatch 'CAUSE') $r.Log
    & $clear; & $report 'unexpected state: NoState' 1; & $down @{ lastRestartAttempt = (Get-Date).AddSeconds(-20).ToString('o') }; $r = Invoke-Watchdog $port $task; Check 'started again since: it gets its time' ($r.Log -match "Tailscale wasn't ready yet" -and $r.Log -notmatch 'AUTOFIX') $r.Log
    & $down @{ quickStarts = 3 }; $r = Invoke-Watchdog $port $task; Check 'three times in one outage at most' ($r.Log -notmatch 'AUTOFIX') $r.Log
    & $down @{ lastUp = (Get-Date).AddSeconds(-10).ToString('o') }; $r = Invoke-Watchdog $port $task; Check 'it answered after that report: this is something else' ($r.Log -match 'DOWN: ' -and $r.Log -notmatch 'gave up') $r.Log
    & $down @{ lastRestartAttempt = (Get-Date).AddMinutes(-4).ToString('o') }; $r = Invoke-Watchdog $port $task; $s = Read-Json $script:wdState
    Check "Tailscale wasn't ready: started again right away" ($r.Log -match "CAUSE \(gave-up\): .*Tailscale wasn't ready yet" -and $r.Log -match 'AUTOFIX: started the gateway again' -and (& $up) -and $s.quickStarts -eq 1 -and ((Get-Date) - [datetime]$s.lastRestartAttempt).TotalMinutes -lt 3) $r.Log
    $r = Invoke-Watchdog $port $task; $s = Read-Json $script:wdState; Check 'up again, with a clean slate' ($r.Log -match 'RECOVERED' -and -not $s.quickStarts -and $s.lastUp -and $r.Log -notmatch 'gave up') $r.Log

    # The same in the first minutes after Windows has started.
    Stop-FakeGateway; Start-Sleep -Milliseconds 500; & $clear; Set-WatchdogState; Set-Content "$h\sign-ins.txt" (Get-Date).AddMinutes(-0.5).ToString('o'); Set-GivesUp $h 2 'unexpected state: NoState'
    Set-Content "$h\soon.js" "setTimeout(() => require('child_process').spawn(process.execPath, [$(ConvertTo-Json "$h\start-gateway.js")], { stdio: 'ignore' }), 5000)"; Add-Proc (Start-Process $NodeExe -ArgumentList "`"$h\soon.js`"" -PassThru -WindowStyle Hidden)
    $r = Invoke-Watchdog $port $task '-PcStartWaitSec 100'; $s = Read-Json $script:wdState
    Check 'the PC has just started: it keeps an eye on it, and starts it again until it stays' ((& $up) -and [regex]::Matches($r.Log, "gave up at .*Tailscale wasn't ready yet\. Starting it again").Count -eq 2 -and $r.Log -match 'RECOVERED: .*It started with the PC' -and $s.lastKnownUp -and -not $s.quickStarts -and $r.Log -notmatch 'toast') $r.Log
    . ([scriptblock]::Create((Get-ScriptText 'uptimeSrc'))); $o = @((Get-OutageHistory).Outages)[-1]; Check 'the Uptime window says it too' ($o.Cause -match "^the PC had just started, gave up while starting: Tailscale wasn't ready yet$") $o.Cause
    $ps = [powershell]::Create(); [void]$ps.AddScript((Get-ScriptText 'uptimeSrc', 'freezeSrc', 'securitySrc', 'reportSrc')).AddArgument(''); $r = @($ps.Invoke())[-1]; $ps.Dispose(); $md = "$($r.Markdown)"
    Check 'the weekly report: the reason, among the causes, and how many came with the PC' ($md -match '\n\| the PC had just started, gave up while starting: Tailscale wasn''t ready yet \| 1 \|' -and $md -match 'outages? \(1 right after the PC had started\)' -and $md -match '\*\*Watchdog fixes:\*\* 1 restart attempt,') $md
    # It never works: three more tries, then it's left to the usual restart.
    Stop-FakeGateway; Start-Sleep -Milliseconds 500; & $clear; Set-WatchdogState; Set-Content "$h\sign-ins.txt" (Get-Date).AddMinutes(-0.5).ToString('o'); Set-GivesUp $h 9 'unexpected state: NoState'
    Add-Proc (Start-Process $NodeExe -ArgumentList "`"$h\soon.js`"" -PassThru -WindowStyle Hidden); $r = Invoke-Watchdog $port $task '-PcStartWaitSec 50'; $s = Read-Json $script:wdState
    Check 'it gives up again and again: three times, and no more' ([regex]::Matches($r.Log, 'Starting it again').Count -eq 3 -and [regex]::Matches($r.Log, 'CAUSE \(gave-up\)').Count -eq 4 -and $r.Log -notmatch 'RECOVERED' -and $s.quickStarts -eq 3 -and -not $s.lastKnownUp) $r.Log
    Stop-FakeGateway
}
