# The Disk Space window's list and the job behind it: what can be cleared, and that nothing else is ever touched.
. "$PSScriptRoot\lib.ps1"
Invoke-Tests {
    foreach ($n in 'diskSrc', 'diskGroupsSrc') { . ([scriptblock]::Create((Get-ScriptText 'diskSrc', $n))) }
    $h = New-TestHome 'disk-space' '2026.12.19'; $npm = "$h\AppData\Roaming\npm"; $mods = "$npm\node_modules"; $oc = "$h\.openclaw"; $b = "$h\OpenClawBackups"; $tmp = $env:TEMP; $cache = "$h\own cache"
    $env:FAKE_NPM_CACHE = $cache; New-Item -ItemType Directory $cache | Out-Null
    # A file of so many kB (and its folder, unless that's what it's in already), as old as that many days.
    $put = { param([string]$Path, [int]$KB = 1, [double]$Days = 0, [string]$Top = '')
        [void][IO.Directory]::CreateDirectory((Split-Path $Path)); $s = [IO.File]::Create($Path); $s.SetLength($KB * 1KB); $s.Close(); $at = (Get-Date).AddDays(-$Days)
        $i = Get-Item -LiteralPath $Path -Force; $i.CreationTime = $i.LastWriteTime = $at; if ($Top) { $i = Get-Item -LiteralPath $Top -Force; $i.CreationTime = $i.LastWriteTime = $at } }

    # Sizes, as robocopy tells them.
    & $put "$h\x\a b\one.bin" 3; & $put "$h\x\two.bin" 2; $deep = "$h\x\$('d' * 120)\$('e' * 120)"; [void][IO.Directory]::CreateDirectory("\\?\$deep"); [IO.File]::WriteAllBytes("\\?\$deep\three.bin", (New-Object byte[] 1024))
    & $put "$h\elsewhere\big.bin" 500; & cmd.exe /d /c mklink /J "$h\x\link" "$h\elsewhere" | Out-Null
    $g = Get-PathSize "$h\x"; Check 'a folder: with names that have spaces, very long paths, and without what it links to' ($g -eq 6KB) $g
    Check 'a file, and what is not there' ((Get-PathSize "$h\x\two.bin") -eq 2KB -and (Get-PathSize "$h\nothing") -eq 0 -and (Get-PathSize "$cache") -eq 0)
    Check 'as text' ((Format-Bytes 3GB) -match '^3[.,]0 GB$' -and (Format-Bytes 5MB) -eq '5 MB' -and (Format-Bytes 10) -eq 'under 1 MB')

    # What can go, and next to each something like it that has to stay.
    & $put "$cache\_cacache\a" 4000; & $put "$cache\_logs\keep.log"
    & $put "$npm\.openclaw-previous\node_modules\openclaw\index.js" 10; Set-Content "$npm\.openclaw-previous\node_modules\openclaw\package.json" '{"version":"2026.12.18"}'; Set-Content "$npm\.openclaw-previous\node_modules\openclaw\openclaw.mjs" ''
    & $put "$mods\.openclaw.update-stage-abc\x" 20 20 "$mods\.openclaw.update-stage-abc"; $long = "$mods\.openclaw.update-stage-abc\$('x' * 120)\$('y' * 120)"; [void][IO.Directory]::CreateDirectory("\\?\$long"); (Get-Item -Force "$mods\.openclaw.update-stage-abc").LastWriteTime = (Get-Date).AddDays(-20)
    & $put "$mods\.openclaw.package-backup-12-34\x" 20 20 "$mods\.openclaw.package-backup-12-34"; & $put "$mods\.openclaw.update-stage-new\x" 20 1 "$mods\.openclaw.update-stage-new"; & $put "$mods\.openclaw.other\x" 20 20 "$mods\.openclaw.other"
    & $put "$npm\.openclaw-next\x" 20 2 "$npm\.openclaw-next"; & $put "$mods\.openclaw.package-backup-12-34.databases\x" 5 20 "$mods\.openclaw.package-backup-12-34.databases"
    & $put "$oc\state\openclaw.sqlite.pre-startup-migration-12-ab.bak" 30 20; & $put "$oc\agents\main\agent\openclaw-agent.sqlite.doctor-cron-1.bak" 30 20; & $put "$oc\state\openclaw.sqlite.doctor-cron-2.bak" 30 2
    $keep = @("$oc\state\openclaw.sqlite", "$oc\openclaw.json", "$oc\openclaw.json.bak", "$oc\workspace\notes.sqlite.old.bak", "$oc\workspace\my-work.bak", "$oc\agents\main\agent\my.bak", "$oc\agents\main\sessions\a.jsonl", "$oc\credentials\x.bak", "$oc\state\notes.bak", "$b\2026-12-01.tar.gz", "$cache\_logs\keep.log", "$mods\openclaw\package.json", "$mods\.openclaw.update-stage-new\x", "$mods\.openclaw.other\x", "$oc\state\openclaw.sqlite.doctor-cron-2.bak")
    foreach ($k in $keep) { if (-not (Test-Path -LiteralPath $k)) { & $put $k 7 30 } }
    foreach ($x in 3, 0) { & $put "$b\.openclaw-backup-publish-$x\archive.tar.gz.tmp" 9 $x "$b\.openclaw-backup-publish-$x"; & $put "$tmp\openclaw-backup-owned-abcde$x\config-0" 1 $x "$tmp\openclaw-backup-owned-abcde$x" }
    & $put "$tmp\openclaw-node-v26.1.0\node.zip" 11 3 "$tmp\openclaw-node-v26.1.0"; & $put "$tmp\OpenClawUpgradeTool-update\x.exe" 11 0; & $put "$tmp\openclaw-node-mine\x" 11 3 "$tmp\openclaw-node-mine"
    & $put "$h\.openclaw-before-restore-2026-12-01_101010\openclaw.json" 12 30; & $put "$h\.openclaw-before-something\x" 12 30
    $keep += "$b\.openclaw-backup-publish-0\archive.tar.gz.tmp", "$tmp\openclaw-backup-owned-abcde0\config-0", "$tmp\OpenClawUpgradeTool-update\x.exe", "$tmp\openclaw-node-mine\x", "$h\.openclaw-before-something\x"
    $there = { param($Of) @($Of | Where-Object { -not (Test-Path -LiteralPath $_) }) -join ', ' }; $before = & $there $keep; if ($before) { throw "the test made no $before" }

    $src = 'openClawProcSrc', 'invokeOpenClawCommandSrc', 'packageSwapSrc', 'diskSrc', 'diskGroupsSrc'
    $list = { $ps = [powershell]::Create(); [void]$ps.AddScript((Get-ScriptText ($src + 'diskListSrc'))).AddArgument($b); $o = @($ps.Invoke()); $e = "$($ps.Streams.Error)"; $ps.Dispose(); if ($e) { throw $e }; $o }
    $clear = { param([string]$Ids) $ps = [powershell]::Create(); [void]$ps.AddScript((Get-ScriptText ($src + 'clearDiskScriptText'))).AddArgument($Ids).AddArgument($b); $o = @($ps.Invoke()) -join "`n"; $ps.Dispose(); $o }
    $o = @(& $list); $of = @{}; foreach ($x in $o) { if ($x -isnot [string] -and $x.Id) { $of[$x.Id] = $x } }; $all = ($o | ForEach-Object { if ($_ -is [string]) { $_ } else { "$($_.Id) $($_.Name) $($_.Bytes / 1KB) kB $($_.Tick) x$(@($_.Paths).Count)" } }) -join ' // '
    Check 'says how much is free' ($o[0] -match '^[A-Z]: has [\d.,]+ [GM]B free of [\d.,]+ GB\.$') $o[0]
    Check 'finds all kinds of them' ((@($of.Keys | Sort-Object) -join ',') -eq 'aside,cutoff,data,databases,downloads,npm,previous,updates') $all
    Check "npm's own word for where its downloads are" ("$($of['npm'].Paths)" -eq "$cache\_cacache" -and $of['npm'].Bytes -eq 4000KB) $all
    Check 'the right ones of each, with their size' (@($of['updates'].Paths).Count -eq 3 -and $of['updates'].Bytes -eq 60KB -and @($of['databases'].Paths).Count -eq 3 -and $of['databases'].Bytes -eq 65KB -and @($of['cutoff'].Paths).Count -eq 2 -and @($of['downloads'].Paths).Count -eq 1) $all
    Check 'what someone could still want is not ticked' ($of['previous'].Tick -eq $false -and $of['previous'].Name -match '2026\.12\.18' -and $of['aside'].Tick -eq $false -and $of['npm'].Tick -and $of['updates'].Tick -and $of['databases'].Tick -and $of['cutoff'].Tick) $all
    Check 'what is in use can only be looked at' (@($o | Where-Object { $_ -isnot [string] -and $null -eq $_.Tick }).Count -eq 4 -and $null -eq $of['data'].Tick) $all

    # The job: first only some, then the rest. What is in use can't be asked for.
    $r = & $clear 'databases,data,'; $now = @(& $list | Where-Object { $_ -isnot [string] -and $null -ne $_.Tick } | ForEach-Object { $_.Id } | Sort-Object) -join ','
    Check 'clears what was ticked and nothing else' ($r -match '__RESULT__:OK' -and $now -eq 'aside,cutoff,downloads,npm,previous,updates' -and -not (& $there $keep)) "$now / $(& $there $keep) / $r"
    Rename-Item "$oc\state" 'state-away'; $r = & $clear 'aside'; $now = @(& $list | Where-Object { $_ -isnot [string] } | ForEach-Object { $_.Id }); Rename-Item "$oc\state-away" 'state'
    Check "data from before a restore isn't offered while OpenClaw's own is missing" ($now -notcontains 'aside' -and $r -match 'Nothing was there to clear' -and (Test-Path "$h\.openclaw-before-restore-2026-12-01_101010\openclaw.json")) "$now / $r"
    $lock = [IO.File]::Open("$mods\.openclaw.package-backup-12-34\x", 'Open', 'Read', 'None'); try { $r = & $clear 'updates' } finally { $lock.Close() }
    Check 'one that is in use: says so, and goes on' ($r -match "Couldn't delete all of .*package-backup-12-34: something is using it" -and $r -match '__FREED__:.*not everything' -and $r -match '__RESULT__:OK' -and -not (Test-Path "$mods\.openclaw.update-stage-abc") -and -not (Test-Path "$npm\.openclaw-next")) $r
    $r = & $clear 'npm,previous,updates,databases,cutoff,downloads,aside'; $now = @(& $list | Where-Object { $_ -isnot [string] -and $null -ne $_.Tick } | ForEach-Object { $_.Id }) -join ','
    Check 'then the rest, long paths too' ($r -match '__RESULT__:OK' -and $r -match '__FREED__:4 MB' -and -not $now -and -not (Test-Path "$npm\.openclaw-previous") -and -not (Test-Path "$h\.openclaw-before-restore-2026-12-01_101010")) "$now / $r"
    Check "settings, chats, credentials, backups and the agents' own .bak files are all still there" (-not (& $there $keep)) (& $there $keep)
    $r = & $clear 'npm,updates'; Check 'nothing left to clear' ($r -match 'Nothing was there to clear' -and $r -match '__RESULT__:OK') $r
    $env:FAKE_NPM_CACHE = ''
}
