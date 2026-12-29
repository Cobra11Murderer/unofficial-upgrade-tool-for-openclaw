# OpenClaw's settings: a copy of each version, what changed, a warning about a mistake in them, and whether an
# outage may come from it. And the gateway's memory.
. "$PSScriptRoot\lib.ps1"
Invoke-Tests {
    . ([scriptblock]::Create((Get-ScriptText 'configSrc')))
    # Read the way OpenClaw reads it.
    $a = ConvertTo-SettingList "{ // mine`n a: 1, 'b': { x: [1, 2,], y: {} }, `"c.d`": 'q', /* }} */ list: [{ id: 1, on: true }, { id: 2, on: false }], g: { token: 'abc', url: `"http://x//y`" } }"
    Check 'reads comments, names without quotes and commas at the end' ($a['a'] -eq '1' -and $a['b.x[]'] -eq '2' -and $a['b.y'] -eq '{}' -and $a['list[1].on'] -eq 'false' -and $a['g.url'] -eq '"http://x//y"') (@($a.Keys) -join ' ')
    $bad = @(foreach ($x in '{ "a": 1 "b": 2 }', "{`n`"a`": 1,`n`"b`": tru }", '{ "a": 1', '', '{ "a": "x', '{ "a": 1 }}', '[1', '{ "a" 1 }', '"x"') { try { $null = ConvertTo-SettingList $x; "NOT FOUND: $x" } catch { $_.Exception.Message } })
    Check 'finds a mistake, with its line' (-not ($bad -match 'NOT FOUND') -and $bad[0] -eq 'line 1: a comma is missing before this' -and $bad[1] -like "line 3: 'tru'*" -and $bad[2] -match 'the end is missing') ($bad -join ' | ')
    $b = ConvertTo-SettingList '{ "a": 2, "b": { "x": [1, 3], "y": { "z": true } }, "c.d": "q", "list": [{ "id": 1, "on": false }, { "id": 2, "on": false }], "new": { "one": 1, "two": { "three": 3 } }, "g": { "token": "abd", "url": "http://x//y" }, "meta": { "at": 5 } }'
    $c = @(Compare-SettingList $a $b | ForEach-Object { "$($_.Name) $($_.Kind) $($_.Old)>$($_.New)" }) -join '; '
    Check "says what changed: groups as one, lists as one, and not OpenClaw's own bookkeeping" ($c -eq 'a changed 1>2; b.x changed >; b.y.z added >true; list[0].on changed true>false; new added >; g.token changed >') $c
    $c = @(Compare-SettingList $b $a | ForEach-Object { "$($_.Name) $($_.Kind)" }) -join '; '; Check 'and the other way round' ($c -match 'new removed' -and $c -match 'b\.y\.z removed' -and $c -notmatch 'meta') $c
    $o = ConvertTo-SettingList '{ "agents": { "model": { "primary": "one/a-1" } }, "x": { "pin": 1234, "password": "p", "apiKey": "k", "name": "Ann", "id": 123456789012 }, "l": [1] }'; $n = ConvertTo-SettingList '{ "agents": { "model": { "primary": "two/b-2" } }, "x": { "pin": 4321, "password": "q", "apiKey": "m", "name": "Bob", "id": 987654321098 }, "l": [1, 2] }'
    $c = @(Compare-SettingList $o $n | ForEach-Object { "$($_.Name)=$($_.Old)>$($_.New)" }) -join '; '; Check 'shows a value only if it is harmless' ($c -eq 'agents.model.primary=one/a-1>two/b-2; x.pin=>; x.password=>; x.apiKey=>; x.name=>; x.id=>; l=>') $c
    $c = Format-SettingNames @([pscustomobject]@{ Name = 'channels.whatsapp.accounts.+4917012345678.on' }, [pscustomobject]@{ Name = 'auth.profiles.google:ann@example.com' }, [pscustomobject]@{ Name = 'c' }, [pscustomobject]@{ Name = 'd' })
    Check 'names for an alert: no numbers or addresses of people' ($c -eq 'channels.whatsapp.accounts.#.on, auth.profiles.#, c and 1 more') $c
    # The same code in both scripts.
    $tok = $null; $err = $null; $fn = { param($Ast) $r = @{}; foreach ($f in $Ast.FindAll({ param($x) $x -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $false)) { $r[$f.Name] = $f.Extent.Text -replace "`r" }; $r }
    $w = & $fn ([System.Management.Automation.Language.Parser]::ParseFile("$Repo\gateway-watchdog.ps1", [ref]$tok, [ref]$err)); $u = & $fn ([System.Management.Automation.Language.Parser]::ParseInput((Get-ScriptText 'configSrc'), [ref]$tok, [ref]$err))
    $odd = @($u.Keys | Where-Object { $u[$_] -cne $w[$_] }); $g = & $fn ([System.Management.Automation.Language.Parser]::ParseFile("$Repo\upgrade-gui.ps1", [ref]$tok, [ref]$err)); $odd += @('Format-MemoryGB', 'Get-MemoryGrowth' | Where-Object { -not $w[$_] -or $g[$_] -cne $w[$_] })
    Check 'the window and the watchdog use the same code' ($u.Count -ge 8 -and -not $odd) ($odd -join ', ')

    $h = New-TestHome 'config'; Initialize-Watchdog; $port = 18946; $task = "OCUT config $PID"; New-TestTask $task; $oc = "$h\.openclaw"; $file = "$oc\openclaw.json"; $dir = "$oc\config-history"
    $web = Start-Server $port; [void](Start-Server 18947 $script:posts); Set-Webhook 18947; Set-WatchdogState
    # As written $Min minutes ago; OpenClaw itself keeps the version from before as .bak.
    $write = { param([string]$Text, [double]$Min = 5, [switch]$ByOpenClaw) if ($ByOpenClaw) { Copy-Item $file "$file.bak" -Force }; [IO.File]::WriteAllText($file, $Text); [IO.File]::SetLastWriteTime($file, (Get-Date).AddMinutes(-$Min)) }
    $copies = { @(Get-ChildItem $dir -File -ErrorAction SilentlyContinue | Sort-Object Name) }
    & $write '{ "gateway": { "port": 1 }, "secret": { "token": "HIDE-ME-1" } }' 600; $r = Invoke-Watchdog $port $task
    Check 'the first time: a copy, and nothing to say' ((& $copies).Count -eq 1 -and (& $copies)[0].Name -like '*_first.json' -and $r.Log -notmatch 'CONFIG') $r.Log
    $r = Invoke-Watchdog $port $task; Check 'no change: nothing' ((& $copies).Count -eq 1 -and $r.Log -notmatch 'CONFIG|failed') $r.Log
    & $write '{ "gateway": { "port": 2 }, "secret": { "token": "HIDE-ME-2" }, "meta": { "v": 1 } }' 60 -ByOpenClaw; $r = Invoke-Watchdog $port $task
    Check 'changed by OpenClaw: a copy, and the names of the settings' ((& $copies).Count -eq 2 -and $r.Log -match 'CONFIG: openclaw\.json was changed at .* \(by OpenClaw itself\): gateway\.port, secret\.token\.' -and $r.Log -notmatch 'HIDE-ME' -and -not $r.Posts) $r.Log
    & $write '{ "gateway": { "port": 2 }, "secret": { "token": "HIDE-ME-2" }, "meta": { "v": 2 } }' 55 -ByOpenClaw; $r = Invoke-Watchdog $port $task; Check "OpenClaw's bookkeeping alone is no change" ((& $copies).Count -eq 2 -and $r.Log -notmatch 'CONFIG') $r.Log
    $acl = Get-Acl $file; $acl.SetAccessRuleProtection($true, $true); Set-Acl $file $acl; [IO.File]::AppendAllText($file, ' ')
    & $write '{ "gateway": { "port": 2 }, "secret": { "token": "HIDE-ME-3" }, "typo": "HIDE-ME-4" }' 50; $r = Invoke-Watchdog $port $task; $st = Read-Json $script:wdState
    Check 'changed by hand, with a mistake: found, though the gateway still runs' ($r.Log -match '\(by hand or by another program\): secret\.token, typo\.' -and $r.Log -match "OpenClaw can't use openclaw\.json as it is: Unrecognized key: `"typo`"" -and $r.Posts -match 'settings have a mistake' -and $r.Posts -match "won.{1,6}t start again" -and "$($r.Log)$($r.Posts)" -notmatch 'HIDE-ME') "$($r.Log) $($r.Posts)"
    Check "a copy is for nobody who can't read the original" ((Get-Acl (& $copies)[-1].FullName).AreAccessRulesProtected)
    $r = Invoke-Watchdog $port $task; Check 'said once' ($r.Log -notmatch 'CONFIG' -and -not $r.Posts) $r.Log
    Stop-Server $web; Update-WatchdogState @{ lastKnownUp = $false; downSince = (Get-Date).AddMinutes(-6).ToString('o') }; $r = Invoke-Watchdog $port $task
    Check "then it's down: that's the cause" ($r.Log -match "CAUSE \(config\): OpenClaw can't start with its settings: Unrecognized key" -and $r.Posts -match 'Config History in the upgrade tool can put an earlier version back') "$($r.Log) $($r.Posts)"
    # Put back, the way the window does it.
    . ([scriptblock]::Create((Get-ScriptText 'configSrc'))); & $write ([IO.File]::ReadAllText((& $copies)[1].FullName)) 40; $null = Save-ConfigCopy ([IO.File]::ReadAllBytes($file)) (Get-Item $file).LastWriteTime 'back'
    Set-WatchdogState @{ configHash = $st.configHash; configStamp = $st.configStamp; configBroken = $st.configBroken; configBak = $st.configBak; lastKnownUp = $false; downSince = (Get-Date).AddMinutes(-2).ToString('o') }; $r = Invoke-Watchdog $port $task
    Check 'put back: known as that, and fine again' ($r.Log -match 'an earlier version, put back\): secret\.token, typo' -and $r.Log -match 'openclaw\.json is fine again' -and (& $copies).Count -eq 4) $r.Log
    & $write '{ "gateway": { "port": 3 }, "secret": { "token": "HIDE-ME-2" } }' 12; Update-WatchdogState @{ downCauseCode = ''; downSince = (Get-Date).AddMinutes(-6).ToString('o'); lastAlertSent = $null }; $r = Invoke-Watchdog $port $task
    Check 'an outage soon after a change: the change is mentioned' ($r.Log -match 'CAUSE \(not-running\): .*openclaw\.json was changed at \S+( \d+, \S+)? \(gateway\.port\)' -and $r.Posts -match "If that.{1,6}s behind it") "$($r.Log) $($r.Posts)"
    Update-WatchdogState @{ configChangedAt = (Get-Date).AddHours(-3).ToString('o'); downCauseCode = '' }; $r = Invoke-Watchdog $port $task; Check 'long after one: not' ($r.Log -match 'CAUSE \(not-running\)' -and $r.Log -notmatch 'openclaw\.json') $r.Log
    Set-WatchdogState @{ configHash = 'X'; configStamp = 'X' }; $env:FAKE_CONFIG = 'busy'; & $write '{ "gateway": { "port": 4 } }' 8; $web = Start-Server $port; $r = Invoke-Watchdog $port $task; Check "OpenClaw can't say if it's fine: no alarm" ($r.Log -match 'gateway\.port' -and $r.Log -notmatch "can't use" -and -not $r.Posts) $r.Log
    & $write '{ "gateway": { "port": 4 ' 5; $r = Invoke-Watchdog $port $task; $env:FAKE_CONFIG = ''; Check 'unless the file is plainly cut off' ($r.Log -match "can't use openclaw\.json as it is: line 1: the end is missing" -and $r.Posts -match 'mistake') "$($r.Log) $($r.Posts)"
    Remove-Item $file; $r = Invoke-Watchdog $port $task; $a = "$($r.Log) $($r.Posts)"; Update-WatchdogState @{ configChangedAt = (Get-Date).AddMinutes(-5).ToString('o') }; $r = Invoke-Watchdog $port $task
    Check 'gone: noted, and said if it stays like that' ($a -match 'openclaw\.json is gone' -and $a -notmatch 'content' -and $r.Posts -match 'it.{1,6}s gone') "$a $($r.Log) $($r.Posts)"
    & $write '{ "gateway": { "port": 9 } }' 90000; $r = Invoke-Watchdog $port $task; $x = (& $copies)[-1]; Check 'an old file put back by hand: a new version all the same' ([IO.File]::ReadAllText($x.FullName) -match '9' -and $x.LastWriteTime -gt (Get-Date).AddMinutes(-5) -and $r.Log -match 'CONFIG: openclaw\.json was changed') "$x $($r.Log)"
    foreach ($i in 1..70) { $null = Save-ConfigCopy ([byte[]](1, 2, 3)) (Get-Date).AddMinutes($i) 'edit' }; Check 'the newest 60 copies are kept' ((& $copies).Count -eq 60 -and (& $copies)[-1].LastWriteTime -gt (Get-Date).AddMinutes(69)) "$((& $copies).Count)"

    # Memory. The stand-in for the gateway is a Node.js with a lock file.
    Import-Function 'gateway-watchdog.ps1' 'Get-MemoryLimit', 'Get-MemoryGrowth', 'Format-MemoryGB'; $MemoryWarnGB = -1; $prefsFile = "$oc\upgrade-tool-watchdog.json"
    $c = @(foreach ($x in @(80, 20440), @(16, 0), @(8, 4096), @(4, 0), @(32, 8192)) { Get-MemoryLimit $x[0] $x[1] }) -join ' '; Check 'when to warn: from the PC and what Node.js allows' ($c -eq '15 3 3 1 6') $c
    Save-Json @{ memoryWarnGB = 2.5 } $prefsFile; $x = Get-MemoryLimit 80 0; Save-Json @{ memoryWarnGB = 0 } $prefsFile; Check 'or as set in the window' ($x -eq 2.5 -and (Get-MemoryLimit 80 0) -eq 0); Remove-Item $prefsFile
    $t0 = [datetime]'2026-01-10 08:00'; $line = { param($M, $MB, $Of = '7,2026-01-10T08:00:00') "$($t0.AddMinutes($M).ToString('yyyy-MM-ddTHH:mm')),$Of,$MB,1" }
    $up = @('time,pid,started,privateMB,workingMB') + @(for ($m = 0; $m -le 2880; $m += 5) { & $line $m (1000 + $m / 1440 * 240 + $(if ($m % 60 -eq 0) { 400 })) }) + @(& $line 3000 9000 '8,2026-01-12T10:00:00')
    $g = Get-MemoryGrowth $up '7,2026-01-10T08:00:00'; Check 'growth per day, whatever single peaks do' ([math]::Abs($g - 240) -lt 12) "$g"
    Check 'too early to say' ($null -eq (Get-MemoryGrowth $up[0..60] '7,2026-01-10T08:00:00') -and $null -eq (Get-MemoryGrowth $up '8,2026-01-12T10:00:00')); Check 'in words' ("$(Format-MemoryGB 640) $(Format-MemoryGB 2253)" -eq '640 MB 2.2 GB')
    $b = Start-Process $NodeExe -ArgumentList '--max-old-space-size=3000', '-e', '"globalThis.x=Buffer.alloc(3e8,1);setTimeout(()=>{},120000)"' -PassThru -WindowStyle Hidden; [void]$script:procs.Add($b); Start-Sleep 2; $b.Refresh()
    $lock = "$oc\tmp\openclaw\gateway.state.lock"; New-Item -ItemType Directory -Force (Split-Path $lock) | Out-Null; Set-Content $lock "{`"pid`":$($b.Id),`"role`":`"gateway`"}"; Set-WatchdogState
    $r = Invoke-Watchdog $port $task '-MemoryWarnGB 0.2'; $st = Read-Json $script:wdState; $csv = @(Get-Content "$oc\logs\gateway-memory.csv"); $x = $csv[-1].Split(',')
    Check 'one line per run, and the numbers are right' ($csv.Count -eq 2 -and $x[1] -eq $b.Id -and [math]::Abs([double]$x[3] - $b.PrivateMemorySize64 / 1MB) -lt 40 -and [math]::Abs([double]$x[4] - $b.WorkingSet64 / 1MB) -lt 40) "$($csv[-1]) / $($b.PrivateMemorySize64 / 1MB) $($b.WorkingSet64 / 1MB)"
    Check "knows the gateway's own limit" ($st.memoryHeapMB -eq 3000) "$($st.memoryHeapMB)"
    Check 'warns when it uses too much' ($r.Log -match 'MEMORY: It uses \d+ MB of memory after running for 0 hours\. Restarting' -and $r.Posts -match 'uses a lot of memory') "$($r.Log) $($r.Posts)"
    $r = Invoke-Watchdog $port $task '-MemoryWarnGB 0.2'; Check 'once per gateway' ($r.Log -notmatch 'MEMORY' -and -not $r.Posts) $r.Log
    Stop-Server $b; Stop-Server $web; Remove-Item $lock; $r = Invoke-Watchdog $port $task '-MemoryWarnGB 0.2'; Check 'gone right after: said as a possible cause' ($r.Log -match 'CAUSE \(not-running\): .*It used \d+ MB of memory shortly before') $r.Log
}
