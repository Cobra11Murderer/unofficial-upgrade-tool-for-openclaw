# What a release brings for the parts of OpenClaw that are in use: for the What's New window, the check before an upgrade and
# the notice about a new version. The release notes here are made up, in the form that OpenClaw's have.
. "$PSScriptRoot\lib.ps1"
$notes = @'
## 2026.12.21

### Highlights

#### Draw on a map

Ask for a route, and see it in Discord.

- **Widget:** a list below a highlight isn't one of the changes.

---

### Changes

- **Discord replies:** answers stay in their thread. [#101](https://github.com/openclaw/openclaw/pull/101)
  <!-- a comment -->
  Thanks @somebody.
- Nothing about what is used: signal strength, a matrix of numbers, and a line. ([#102](https://github.com/openclaw/openclaw/pull/102))

### Fixes

#### Memory

- Searches find [older entries](https://example.com/x) again. After updating, run `openclaw doctor --fix`.

  [#103](https://github.com/openclaw/openclaw/pull/103), [#104](https://github.com/openclaw/openclaw/pull/104)

#### Security and privacy

- Keys no longer show up in a log. Windows was spared.
- The weather station's old settings must be moved manually.

### Upcoming deprecations

- Discord plugins: a function goes away.

### Complete contribution record

#### Pull requests

- **PR #105** Discord. Thanks @somebody.

### Release verification

- Started on Windows.
'@ -replace "`r", ''
Invoke-Tests {
    foreach ($n in 'configSrc', 'releaseNotesSrc', 'newsSrc') { . ([scriptblock]::Create((Get-ScriptText $n))) }

    # What is in use, by the names in the settings.
    $used = { param($Json) @(Get-UsedParts (ConvertTo-SettingList $Json) | ForEach-Object { $_.Name }) -join ',' }
    $json = '{ "channels": { "defaults": { "x": 1 }, "discord": { "enabled": true, "token": "a-secret" }, "slack": { "enabled": false }, "line": {} },
        "plugins": { "entries": { "weather-station": { "enabled": true, "config": { "key": "another-secret" } }, "memory-core": { "enabled": true }, "active-memory": { "enabled": true }, "feishu": { "enabled": false }, "x": { "enabled": true } } },
        "models": { "providers": { "ollama": { "baseUrl": "http://somewhere" } } }, "auth": { "profiles": { "mine:x": { "provider": "openai-codex" } } },
        "agents": { "defaults": { "model": { "primary": "anthropic/some-model", "fallbacks": ["codex-cli/other"] } } }, "gateway": { "tailscale": { "mode": "serve" } }, "text": "just text" }'
    $got = & $used $json; Check 'the channels, plugins and providers that are on, each once, plus Windows' ($got -eq 'Discord,LINE,Weather Station,Memory,Ollama,Codex,Claude,Tailscale,Windows') $got
    Check 'no value of a setting is among them' ("$(Get-UsedParts (ConvertTo-SettingList $json) | ConvertTo-Json -Depth 4)" -notmatch 'secret|somewhere|some-model')
    Check 'without settings: Windows' ((& $used '{}') -eq 'Windows' -and (@(Get-UsedParts $null).Name -join ',') -eq 'Windows')

    # One release.
    $parts = @(Get-UsedParts (ConvertTo-SettingList $json)); $n = @(Get-News $notes $parts '2026.12.21')
    $by = { param($Like) @($n | Where-Object { $_.Text -like $Like })[0] }; $all = ($n | ForEach-Object { "$($_.Text) [$($_.About -join ',')$(if ($_.Do) { ' do' })$(if ($_.Security) { ' sec' })]" }) -join ' // '
    Check 'every change once, without what is only for plugin authors, or no change' ($n.Count -eq 6 -and $all -notmatch 'a function goes away|PR #105|Started on') $all
    $x = & $by 'Draw on a map'; Check 'a highlight is its heading and what it says' ($x.Top -and $x.More -like 'Ask for a route*' -and "$($x.About)" -eq 'Discord') $all
    $x = & $by 'Discord replies:*'; Check "the part's name, without the marks of the notes, and with its link" ("$($x.About)" -eq 'Discord' -and $x.Text -notmatch '\*\*' -and $x.Link -eq 'https://github.com/openclaw/openclaw/pull/101' -and -not $x.Do -and $x.Head -eq 'Changes') "$x"
    Check 'everyday words are no part' (-not (& $by 'Nothing about*').About.Count) $all
    $x = & $by 'Searches find*'; Check 'a heading counts too, and the link below the text' ("$($x.About)" -eq 'Memory' -and $x.Text -like 'Searches find older entries again.*' -and $x.Link -like '*/pull/103') "$x"
    Check 'what may need something' ($x.Do -and (& $by 'The weather*').Do -and @($n | Where-Object { $_.Do }).Count -eq 2) $all
    Check 'what is about security' (@($n | Where-Object { $_.Security }).Count -eq 2 -and "$((& $by 'Keys no longer*').About)" -eq 'Windows' -and "$((& $by 'The weather*').About)" -eq 'Weather Station') $all
    $got = Format-News $n; Check 'all of it in a sentence' ($got -eq '5 of the 6 changes are about what you use: Discord (2), Memory (1), Weather Station (1) and more') $got
    Check 'nothing to say' ((Format-News @()) -eq '' -and (Format-News @(& $by 'Nothing about*')) -eq '')

    # Which releases.
    $rel = { param($Tag, $Pre = $false, $Body = 'x') @{ tag_name = $Tag; prerelease = $Pre; draft = $false; body = $Body; html_url = "https://github.com/openclaw/openclaw/releases/tag/$Tag" } }
    $rels = @((& $rel 'v2026.12.9'), (& $rel 'v2026.12.21' $false $notes), (& $rel 'v2026.12.22-beta.1' $true), (& $rel 'v2026.12.20' $false "### Fixes`n`n- Ollama answers again."), (& $rel 'v2026.12.19'), (& $rel 'v2026.12.23')) | ForEach-Object { [pscustomobject]$_ }
    $tags = { param($A, $B) @(Select-Releases $rels $A $B | ForEach-Object { $_.tag_name }) -join ',' }
    Check 'after the one that is here, up to the newest, newest first' ((& $tags '2026.12.19' '2026.12.21') -eq 'v2026.12.21,v2026.12.20' -and (& $tags '2026.12.9' '2026.12.19') -eq 'v2026.12.19') (& $tags '2026.12.19' '2026.12.21')
    Check 'without an older one: only that one' ((& $tags '' '2026.12.20') -eq 'v2026.12.20')

    # The watchdog has the same functions and words.
    $fn = { param($Ast) $r = @{}; foreach ($f in $Ast.FindAll({ param($a) $a -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true)) { $r[$f.Name] = $f.Extent.Text -creplace "`r", '' }; foreach ($a in $Ast.FindAll({ param($a) $a -is [System.Management.Automation.Language.AssignmentStatementAst] -and "$($a.Left)" -in '$partWords', '$partSame', '$newsToDo', '$noteLinkOnly' }, $true)) { $r["$($a.Left)"] = $a.Extent.Text -creplace "`r", '' }; $r }
    $w = & $fn ([System.Management.Automation.Language.Parser]::ParseFile("$Repo\gateway-watchdog.ps1", [ref]$null, [ref]$null)); $u = & $fn ([System.Management.Automation.Language.Parser]::ParseInput("$(Get-ScriptText 'releaseNotesSrc')`n$(Get-ScriptText 'newsSrc')", [ref]$null, [ref]$null))
    $same = @($u.Keys | Where-Object { $_ -ne 'Format-NotesForDisplay' }); $odd = @($same | Where-Object { $w[$_] -cne $u[$_] }); Check "the watchdog's copies are the same" ($same.Count -ge 9 -and -not $odd) "$($odd -join ', ') of $($same.Count)"

    # The window's own look at it, and the watchdog's notice, with a stand-in for GitHub and npm.
    $h = New-TestHome 'whats-new' '2026.12.19'; Initialize-Watchdog @{ 'https://api.github.com' = 'http://127.0.0.1:18984/gh'; 'https://registry.npmjs.org' = 'http://127.0.0.1:18984/npm' }
    $s = "$Root\news"; New-Item -ItemType Directory -Force "$s\gh\repos\openclaw\openclaw", "$s\npm\openclaw" | Out-Null; [IO.File]::WriteAllText("$h\.openclaw\openclaw.json", $json)
    [IO.File]::WriteAllText("$s\gh\repos\openclaw\openclaw\releases", (ConvertTo-Json -InputObject $rels -Depth 4)); Set-Content "$s\npm\openclaw\latest" '{"version":"2026.12.21"}'
    Add-Proc (Start-Process $NodeExe -ArgumentList "`"$Fakes\site.js`"", 18984, "`"$s`"" -PassThru -WindowStyle Hidden); for ($i = 0; $i -lt 100 -and -not (Get-NetTCPConnection -LocalPort 18984 -State Listen -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 100 }
    $ps = [powershell]::Create(); [void]$ps.AddScript((Get-ScriptText 'configSrc', 'releaseNotesSrc', 'newsSrc', 'newsFetchSrc').Replace('https://api.github.com', 'http://127.0.0.1:18984/gh')).AddArgument('2026.12.19').AddArgument('2026.12.21'); $o = @($ps.Invoke()); $ps.Dispose()
    Check 'the window gets what is used, then release by release' ($o.Count -eq 4 -and $o[3].Text -match '^6 of the 7 changes' -and $o[0].Kind -eq 'start' -and $o[0].Count -eq 2 -and $o[0].Read -and $o[0].Parts -contains 'Discord' -and $o[1].Version -eq '2026.12.21' -and @($o[1].News).Count -eq 6 -and $o[2].Version -eq '2026.12.20') "$($o | ConvertTo-Json -Depth 2 -Compress)"
    Check 'GitHub is asked once, and told nothing about what is used' ("$(@(Get-Content "$s\asked.txt") -join '|')".Trim() -eq 'GET /gh/repos/openclaw/openclaw/releases?per_page=50') "$(Get-Content "$s\asked.txt")"
    # The check before an upgrade has it too, as something to read: a warning would hold up an overnight upgrade.
    New-Item -ItemType Directory -Force "$s\npm\openclaw" | Out-Null; $t = Get-ScriptText 'openClawProcSrc', 'packageSwapSrc', 'upgradeHistorySrc', 'channelSrc', 'pluginFitSrc', 'securitySrc', 'configSrc', 'releaseNotesSrc', 'newsSrc', 'preflightScriptText'
    $t = $t.Replace('https://api.github.com', 'http://127.0.0.1:18984/gh').Replace('https://registry.npmjs.org', 'http://127.0.0.1:18984/npm').Replace('https://nodejs.org', 'http://127.0.0.1:18984/node').Replace('18789', '18985'); $env:FAKE_NEWEST = '2026.12.21'
    $ps = [powershell]::Create(); [void]$ps.AddScript($t); foreach ($a in '2026.12.21', "$h\OpenClawBackups", 'OCUT no such task') { [void]$ps.AddArgument($a) }; $o = @($ps.Invoke()) -join "`n"; $ps.Dispose(); $env:FAKE_NEWEST = ''
    Check "the check before an upgrade says what's in it" ($o -match "(?m)^WHAT'S IN IT FOR YOU  \(6 of the 7 changes are about what you use: Discord \(2\), Memory \(1\), Ollama \(1\), Weather Station \(1\) and more\)" -and $o -notmatch 'Started on' -and $o -match '(?m)^  Discord: Discord replies: answers stay in their thread\. \(2026\.12\.21\)$' -and $o -match '(?m)^  Memory: Searches find older entries again\..* \(2026\.12\.21\) \(may need something from you\)$' -and $o -match '(?m)^  Ollama: Ollama answers again\. \(2026\.12\.20\)$') $o
    Check 'and counts none of it as a warning' (@([regex]::Matches($o, '(?m)^  ! ')).Count -eq [int][regex]::Match($o, '__WARN__:(\d+)').Groups[1].Value -and $o -notmatch "(?m)^  ! .*(Discord|Memory|Weather)") $o
    [void](Start-Server 18985); [void](Start-Server 18986 $script:posts); Set-Webhook 18986; Set-WatchdogState @{ lastVersionCheck = '' }
    $r = Invoke-Watchdog 18985; $says = '6 of the 7 changes are about what you use: Discord \(2\), Memory \(1\), Ollama \(1\) and more\.'
    Check "the notice says what's in it" ($r.Log -match 'UPDATE: OpenClaw 2026\.12\.21 is available' -and $r.Log -match "toast: OpenClaw update available - Version 2026\.12\.21 is out \(you have 2026\.12\.19\)\. $says Open the upgrade tool" -and $r.Posts -match $says) "$($r.Log) $($r.Posts)"
    Remove-Item "$s\gh\repos\openclaw\openclaw\releases"; Set-WatchdogState @{ lastVersionCheck = '' }; $r = Invoke-Watchdog 18985
    Check 'without the notes, the notice comes anyway' ($r.Log -match "toast: OpenClaw update available - Version 2026\.12\.21 is out \(you have 2026\.12\.19\)\. Open the upgrade tool") $r.Log
}
