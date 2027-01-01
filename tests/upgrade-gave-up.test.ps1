# An upgrade whose gateway gives up by itself while it's starting.
. "$PSScriptRoot\lib.ps1"
Invoke-Tests {
    $Name = 'upgrade-gave-up'; $port = 18978; . "$PSScriptRoot\upgrade-setup.ps1"

    # The new version's gateway gives up by itself: once because of something that passes, once for good.
    Set-GivesUp $h 1 'unexpected state: NoState'; $o = Upgrade '2026.12.20'
    Check 'the gateway gave up once: started again, and all is well' ($o -match "The gateway gave up at \d\d:\d\d while it was starting: Tailscale wasn't ready yet\." -and $o -match 'Starting it again' -and $o -match '__RESULT__:OK' -and (Version) -eq '2026.12.20' -and (Up)) $o
    Set-GivesUp $h 1 'Invalid config: agents.list'; $clock = [Diagnostics.Stopwatch]::StartNew(); $o = Upgrade '2026.12.21'
    Check 'gave up for good: says why, without waiting for it' ($o -match 'while it was starting: Invalid config: agents\.list\.' -and $o -match 'giving up' -and $o -match 'Gateway did NOT come up: Invalid config: agents\.list\.' -and $o -match '__RESULT__:TIMEOUT' -and $clock.Elapsed.TotalSeconds -lt 60) "$($clock.Elapsed.TotalSeconds) s $o"

    # Restart Gateway: the same.
    Remove-Item "$h\gives-up"; & $NodeExe "$h\start-gateway.js"; if (-not (Up)) { throw 'the stand-in gateway did not start' }
    $t = (Get-ScriptText 'openClawProcSrc', 'invokeOpenClawCommandSrc', 'restartScriptText'); foreach ($r in @('$l.Port -eq 18789', "`$l.Port -eq $port"), @('"OpenClaw Gateway Watchdog"', "`"$dog`""), @('Wait-GatewayPort 300 1800', 'Wait-GatewayPort 60 60')) { if (-not $t.Contains($r[0])) { throw "the restart job doesn't contain $($r[0])" }; $t = $t.Replace($r[0], $r[1]) }
    $t = Add-DirectStart $t $h; Set-GivesUp $h 2 'unexpected state: NoState'; $o = Invoke-Job $t @($task)
    Check 'Restart Gateway: gave up twice, started again twice' ([regex]::Matches($o, 'Starting it again').Count -eq 2 -and $o -match '__RESULT__:OK' -and $o -notmatch 'reported' -and (Up) -and (& $watched)) $o
    Set-GivesUp $h 1 'Invalid config: agents.list'; $o = Invoke-Job $t @($task)
    Check '... and for good: says why' ($o -match 'did not come back up: Invalid config: agents\.list\.' -and $o -match '__RESULT__:FAIL' -and (& $watched)) $o
    Remove-Item "$h\gives-up"
}
