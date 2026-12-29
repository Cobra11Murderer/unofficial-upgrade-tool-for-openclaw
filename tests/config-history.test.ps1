# Config History: the list of versions, and putting one back.
. "$PSScriptRoot\lib.ps1"
Invoke-Tests {
    $h = New-TestHome 'config-history'; $oc = "$h\.openclaw"; $file = "$oc\openclaw.json"; $dir = "$oc\config-history"
    . ([scriptblock]::Create((Get-ScriptText 'configSrc', 'configBackSrc'))); . ([scriptblock]::Create((Get-ScriptText 'configListSrc'))); $list = { @(Get-ConfigVersions) }
    $put = { param($Path, $Text, [double]$HoursAgo) [IO.File]::WriteAllText($Path, $Text); [IO.File]::SetLastWriteTime($Path, (Get-Date).AddHours(-$HoursAgo)) }; $text = { [IO.File]::ReadAllText($file) }
    Check 'no settings at all: an empty list' (-not @(& $list).Count)
    # What OpenClaw and upgrades leave next to it, two of them the same.
    & $put "$file.bak.1" '{ "a": 1 }' 100; & $put "$file.bak" '{ "a": 2, "secret": "HIDE-ME" }' 50; & $put "$file.pre-upgrade-2026-01-01_000000" '{ "a": 2, "secret": "HIDE-ME" }' 40; & $put "$file.last-good" '{ "a": 3 }' 1; & $put $file '{ "a": 3 }' 20; & $put "$file.rejected.1" '{ "a": 99 }' 2; & $put "$file.bak.2" '{ broken' 200
    $v = @(& $list); Check "OpenClaw's own copies count, each version once" ($v.Count -eq 3 -and $v[0].Now -and ($v.Kind -join ' ') -eq 'now openclaw openclaw' -and $v[0].Changes[0] -eq 'a: from 2 to 3') (@($v | ForEach-Object { "$($_.Kind) $($_.Changes -join ',')" }) -join ' | ')
    Check 'what putting one back would change' (($v[1].Back -join '; ') -eq 'a: from 3 to 2; secret: added' -and $null -eq $v[0].Back) ($v[1].Back -join '; ')
    Check 'nothing private in it' ((ConvertTo-Json $v -Depth 6) -notmatch 'HIDE-ME')
    # The watchdog's.
    $null = Save-ConfigCopy ([IO.File]::ReadAllBytes($file)) (Get-Date).AddHours(-20) 'first'; & $put $file '{ "a": 4, "meta": { "v": 1 } }' 10; $null = Save-ConfigCopy ([IO.File]::ReadAllBytes($file)) (Get-Date).AddHours(-10) 'openclaw'
    & $put $file '{ "a": 4, "meta": { "v": 2 } }' 5; $v = @(& $list); Check "OpenClaw's bookkeeping is no version of its own" ($v.Count -eq 4 -and $v[0].Now -and $v[0].By -eq 'openclaw' -and [math]::Abs(((Get-Date) - $v[0].At).TotalHours - 10) -lt 0.1) "$($v.Count) $($v[0].By) $($v[0].At)"
    & $put $file '{ "a": 5, }' 1; $v = @(& $list); Check 'one that the watchdog has not seen yet is there too' ($v.Count -eq 5 -and $v[0].Now -and $v[0].Names -eq 'a' -and $v[1].By -eq 'openclaw')

    # Putting one back.
    $acl = Get-Acl $file; $acl.SetAccessRuleProtection($true, $true); Set-Acl $file $acl; $r = Restore-ConfigVersion $v[1].File $v[0].Hash $false
    Check 'put back: the file, and a version of its own' ($r.State -eq 'done' -and (& $text) -match '"a": 4' -and @(Get-ChildItem $dir '*_back.json').Count -eq 1) "$($r.State) $($r.Text) $(& $text)"
    Check 'who may read it stays the same' ((Get-Acl $file).AreAccessRulesProtected); $v2 = @(& $list)
    Check 'the one from before is kept, so it can be undone' ($v2[0].Now -and $v2[0].By -eq 'back' -and $v2[1].By -eq 'edit' -and $v2[1].Hash -eq $v[0].Hash -and (Restore-ConfigVersion $v2[1].File $v2[0].Hash $false).State -eq 'done' -and (& $text) -eq '{ "a": 5, }') (@($v2 | ForEach-Object { "$($_.By)/$($_.Now)" }) -join ' ')
    $before = & $text; $now = Get-BytesHash ([IO.File]::ReadAllBytes($file)); $n = @(Get-ChildItem $dir).Count
    & $put "$dir\2020-01-01_000000_edit.json" '{ "a": 1, "typo": 2 }' 90; $r = Restore-ConfigVersion "$dir\2020-01-01_000000_edit.json" $now $false; Check "one that OpenClaw can't use: said why, and nothing is changed" ($r.State -eq 'invalid' -and $r.Text -match 'Unrecognized key: "typo"' -and (& $text) -eq $before) "$($r.State) $($r.Text)"
    & $put "$dir\2020-01-01_000000_edit.json" '{ "a": 1 ' 90; $r = Restore-ConfigVersion "$dir\2020-01-01_000000_edit.json" $now $false; Check 'a damaged one: the same' ($r.State -eq 'invalid' -and (& $text) -eq $before) "$($r.State) $($r.Text)"
    & $put "$dir\2020-01-01_000000_edit.json" '{ "a": 1 }' 90; $r = Restore-ConfigVersion "$dir\2020-01-01_000000_edit.json" 'another' $false; Check 'changed meanwhile: nothing is changed' ($r.State -eq 'changed' -and (& $text) -eq $before) $r.State
    $env:FAKE_CONFIG = 'busy'; $r = Restore-ConfigVersion "$dir\2020-01-01_000000_edit.json" $now $false; $a = (& $text) -eq $before; $r2 = Restore-ConfigVersion "$dir\2020-01-01_000000_edit.json" $now $true; $env:FAKE_CONFIG = ''
    Check "OpenClaw can't say: asks first, and then does it" ($r.State -eq 'unsure' -and $a -and $r2.State -eq 'done' -and (& $text) -eq '{ "a": 1 }') "$($r.State) $($r2.State)"
    Set-Content "$oc\upgrade-tool-at-work.json" '{}'; $r = Restore-ConfigVersion $v[1].File (Get-BytesHash ([IO.File]::ReadAllBytes($file))) $false; Remove-Item "$oc\upgrade-tool-at-work.json"; Check 'not in the middle of an upgrade' ($r.State -eq 'busy') $r.State
    # Read by another program at that moment, which doesn't let anyone write for a second.
    $s = [IO.File]::Open($file, 'Open', 'Read', 'Read'); $t = [powershell]::Create().AddScript({ param($s) Start-Sleep -Seconds 6; $s.Dispose() }).AddArgument($s); $w = $t.BeginInvoke()
    $sw = [Diagnostics.Stopwatch]::StartNew(); $r = Restore-ConfigVersion $v[1].File (Get-BytesHash ([Text.Encoding]::UTF8.GetBytes('{ "a": 1 }'))) $false; [void]$t.EndInvoke($w); $t.Dispose(); $after = & $text
    Check 'in use elsewhere: either it gets through, or all stays as it was' (($r.State -eq 'done' -and $after -match '"a": 4') -or ($r.State -eq 'failed' -and $after -eq '{ "a": 1 }')) "$($r.State) after $($sw.ElapsedMilliseconds) ms: $($r.Text)"
    Remove-Item $file; $v = @(& $list); Check 'the file is gone: none is in use, and all are there' ($v.Count -ge 5 -and -not @($v | Where-Object { $_.Now }).Count); $r = Restore-ConfigVersion $v[0].File '' $false; Check 'and it can be put back' ($r.State -eq 'done' -and (Test-Path $file)) "$($r.State) $($r.Text)"
    & $put $file '{ "a": 1, "$include": "./more.json5" }' 0; Check 'settings in other files: known' @(& $list)[0].Parts
    # The main window's note about a mistake: gone as soon as the file is another one, not only when the watchdog has looked again.
    $ast = [System.Management.Automation.Language.Parser]::ParseFile("$Repo\upgrade-gui.ps1", [ref]$null, [ref]$null); . ([scriptblock]::Create("$($ast.Find({ param($x) $x -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $x.Name -eq 'Get-ConfigMistake' }, $true))"))
    $s = [pscustomobject]@{ configBroken = 'typo'; configHash = (Get-BytesHash ([IO.File]::ReadAllBytes($file))) }; $a = Get-ConfigMistake $s; & $put $file '{ "a": 1 }' 0; $b = Get-ConfigMistake $s; $c = Get-ConfigMistake ([pscustomobject]@{ configBroken = "it's gone"; configHash = 'x' }); $d = Get-ConfigMistake ([pscustomobject]@{ up = $true })
    Remove-Item $file; $e = Get-ConfigMistake ([pscustomobject]@{ configBroken = "it's gone"; configHash = 'x' }); Check 'a mistake counts until the file has changed' ($a -eq 'typo' -and -not $b -and -not $c -and -not $d -and $e -eq "it's gone") "$a / $b / $c / $d / $e"
    # Only OpenClaw's copies so far, and one of them put back: it's in the list twice, as it was in use twice.
    Get-ChildItem $dir | Remove-Item; Get-ChildItem "$file.*" | Remove-Item; & $put "$file.bak.1" '{ "a": 1 }' 50; & $put "$file.bak" '{ "a": 2 }' 40; & $put $file '{ "a": 3 }' 30; $v = @(& $list); $r = Restore-ConfigVersion $v[1].File $v[0].Hash $false; $v = @(& $list)
    Check 'the one that was put back keeps its old place too' ($r.State -eq 'done' -and ($v.By -join ' ') -eq 'back edit  ' -and $v[2].Changes[0] -eq 'a: from 1 to 2' -and $v[0].Changes[0] -eq 'a: from 3 to 2') (@($v | ForEach-Object { "$($_.By) $($_.Changes -join ',')" }) -join ' | ')
    # At a place of its own.
    New-Item -ItemType Directory -Force "$h\else" | Out-Null; & $put "$h\else\my.json" '{ "z": 1 }' 3; $env:OPENCLAW_CONFIG_PATH = '~\else\my.json'; $p = Get-OpenClawConfigPath; $env:OPENCLAW_CONFIG_PATH = ''; Check 'a settings file somewhere else is found' ($p -eq "$h\else\my.json") $p
}
