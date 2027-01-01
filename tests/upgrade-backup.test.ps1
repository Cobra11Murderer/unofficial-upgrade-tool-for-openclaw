# The backup before an upgrade doesn't work: the job asks how to go on, before it stops or changes anything.
. "$PSScriptRoot\lib.ps1"
Invoke-Tests {
    $Name = 'upgrade-backup'; $port = 18940; . "$PSScriptRoot\upgrade-setup.ps1"
    function New-Ask([hashtable]$With = @{}) { $a = @{ Nobody = $false; Otherwise = 'stop'; BackupMin = 30; WaitMin = 5; Answer = '' }; foreach ($k in $With.Keys) { $a[$k] = $With[$k] }; [hashtable]::Synchronized($a) }
    function Backups { @(Get-ChildItem $b -Filter '*.tar.gz' -ErrorAction SilentlyContinue).Count }
    $id = Get-Content "$h\gateway.pid"
    # Whatever the reason: the gateway runs on, nothing of the new version is left, and the watchdog is back.
    $same = { (Version) -eq '2026.12.16' -and -not (Left) -and (Get-Content "$h\gateway.pid") -eq $id -and (& $watched) -and (Backups) -eq 0 -and $o -cnotmatch 'Stopping the gateway|ERROR' }

    $env:FAKE_MODE = 'fail'; $script:asked = 0; $ask = New-Ask
    $o = Upgrade '2026.12.17' $ask { param($Line) if ($Line -like '__ASK__:?*') { $script:asked++; $script:why = $Line.Substring(8); $ask.Answer = 'stop' } }
    Check 'it asks, and says why' ($script:asked -eq 1 -and $script:why -eq 'Invalid config at C:\x\openclaw.json: "unexpected" token') $script:why
    Check 'cancelled: nothing was stopped or changed' ($o -match '__RESULT__:CANCEL' -and $o -notmatch 'FAILED|__RESULT__:FAIL' -and (& $same)) "$(Left) $o"

    $ask = New-Ask @{ WaitMin = 0.05 }; $o = Upgrade '2026.12.17' $ask
    Check 'no answer: the same, and it says so' ($o -match '__RESULT__:FAIL' -and $o -match "FAILED: the backup before it didn't work: .*Nobody said within .* how to go on\. Nothing was changed" -and $o -match '(?m)^__ASK__:$' -and (& $same)) "$(Left) $o"
    $ask = New-Ask @{ Nobody = $true }; $o = Upgrade '2026.12.17' $ask
    Check 'overnight: it asks nobody and changes nothing' ($o -match "FAILED: the backup before it didn't work: Invalid config .*Nothing was changed" -and $o -notmatch '__ASK__|Nobody said' -and (& $same)) "$(Left) $o"
    $o = Upgrade '2026.12.17'; Check 'nor does a job that was started without anybody to ask' ($o -match '__RESULT__:FAIL' -and $o -notmatch '__ASK__' -and (& $same)) $o

    $env:FAKE_MODE = 'hang'; $ask = New-Ask @{ Nobody = $true; BackupMin = 0.1 }; $o = Upgrade '2026.12.17' $ask
    $temp = { @(Get-ChildItem $env:TEMP -Directory -Filter 'openclaw-backup-*' | ForEach-Object { $_.Name }) -join ',' }
    Check 'its copy of the settings and databases in the Temp folder too' ((Get-Content "$h\backup-args.txt") -and -not (& $temp)) (& $temp)
    $d = New-Item -ItemType Directory "$env:TEMP\openclaw-backup-owned-ac448b78-1c8c-4143-aa87-29778ef8383a"; Set-Content "$($d.FullName)\config-0" 'keys'; Set-Content "$($d.FullName)\owner.sqlite" ''; $d.CreationTime = '2026-01-02 03:04'
    Check "one that doesn't end is stopped, and its half archive removed" ($o -match "it wasn't done after 0\.1 minutes" -and -not @(Get-ChildItem $b -Force).Count -and (& $same)) "$(@(Get-ChildItem $b -Force | ForEach-Object Name) -join ',') $o"

    $env:FAKE_MODE = 'fail'; $ask = New-Ask; $script:asked = 0
    $o = Upgrade '2026.12.17' $ask { param($Line) if ($Line -like '__ASK__:?*') { $script:asked++; $env:FAKE_MODE = ''; $ask.Answer = 'again' } }
    Check 'try again: this time there is a backup, and the upgrade goes on' ($script:asked -eq 1 -and $o -match 'Trying the backup again' -and $o -match 'Backup OK' -and $o -match '__RESULT__:OK' -and (Version) -eq '2026.12.17' -and (Backups) -eq 1) $o
    Check 'with a good backup, what an earlier one had left behind goes' ($o -match 'Removed what a backup that was cut off on Jan 2 had left behind: .*openclaw-backup-owned-ac448b78' -and -not (& $temp)) "$(& $temp) $o"
    [void](Up); $env:FAKE_MODE = 'fail'; $ask = New-Ask
    $o = Upgrade '2026.12.18' $ask { param($Line) if ($Line -like '__ASK__:?*') { $ask.Answer = 'without' } }
    Check 'go on without one' ($o -match 'without a new backup, as you chose' -and $o -match '__RESULT__:OK' -and (Version) -eq '2026.12.18' -and (Backups) -eq 1 -and (& $watched)) $o
    [void](Up); $ask = New-Ask @{ Nobody = $true; Otherwise = 'without' }; $o = Upgrade '2026.12.17' $ask
    Check "an automatic roll-back isn't held up by it" ($o -match 'a version that works comes first' -and $o -match '__RESULT__:OK' -and (Version) -eq '2026.12.17' -and $o -notmatch '__ASK__') $o
    $env:FAKE_MODE = ''
}
