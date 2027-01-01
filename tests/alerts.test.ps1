# Phone alerts: which addresses are taken, and what Discord, Telegram, Slack and ntfy get. All addresses are invented.
. "$PSScriptRoot\lib.ps1"
Invoke-Tests {
    $h = New-TestHome 'alerts'; $src = (Get-ScriptText 'alertPostSrc') -replace "`r"; . ([scriptblock]::Create($src))
    Check 'the watchdog has the same functions' ($src.Length -gt 1200 -and ([IO.File]::ReadAllText("$Repo\gateway-watchdog.ps1") -replace "`r").Contains($src))
    $ok = [ordered]@{ 'https://discord.com/api/webhooks/123/ab-C_d' = 'Discord'; 'https://ptb.discord.com/api/webhooks/123/abc' = 'Discord'; 'https://discordapp.com/api/webhooks/1/a' = 'Discord'
                      'https://api.telegram.org/bot123:AB-c_d/sendMessage?chat_id=-100456' = 'Telegram'; 'https://api.telegram.org/bot123:ABc/sendMessage?chat_id=@my_channel' = 'Telegram'
                      'https://hooks.slack.com/services/T0/B0/abC' = 'Slack'; 'https://ntfy.sh/my-topic_1' = 'ntfy'; 'https://ntfy.example.com:8443/topic' = 'ntfy' }
    $wrong = @($ok.Keys | Where-Object { (Get-AlertService $_) -cne $ok[$_] }); Check 'the addresses of all four' (-not $wrong.Count) ($wrong -join ', ')
    $bad = '', 'hello', 'http://ntfy.sh/topic', 'https://ntfy.sh/', 'https://ntfy.sh/a/b', "https://ntfy.sh/$('x' * 65)", 'https://api.telegram.org/bot123:ABc/sendMessage', 'https://api.telegram.org/bot123:ABc/deleteWebhook?chat_id=1', 'https://hooks.slack.com/', 'https://discord.com/channels/1/2', 'https://example.com/?u=https://ntfy.sh/topic', 'https://notntfy.sh/topic'
    $wrong = @($bad | Where-Object { Get-AlertService $_ }); Check 'and no others' (-not $wrong.Count) ($wrong -join ', ')

    # What goes out, from a real request to a server here.
    $posts = "$h\posts.txt"; [void](Start-Server 18981 $posts); $env:COMPUTERNAME = 'TESTPC'; $ae = [char]0xE4
    $send = { param($Url) $p = New-AlertPost $Url 'Somebody' "Gateway DOWN" "a <b> & `"c`"`nzweite Zeile: $ae"; $to = "$($p.Uri)"; $p.Uri = 'http://127.0.0.1:18981/x'; Remove-Item $posts -ErrorAction SilentlyContinue; $null = Invoke-RestMethod @p; Start-Sleep -Milliseconds 300
               [pscustomobject]@{ To = $to; Raw = [IO.File]::ReadAllText($posts); Body = ([IO.File]::ReadAllText($posts) | ConvertFrom-Json) } }
    $text = "a <b> & `"c`"`nzweite Zeile: $ae"
    $r = & $send 'https://discord.com/api/webhooks/123/abc'; Check 'Discord' ($r.To -ceq 'https://discord.com/api/webhooks/123/abc' -and $r.Body.username -eq 'Somebody' -and $r.Body.content -ceq "**Gateway DOWN** (TESTPC)`n$text") $r.Raw
    $r = & $send 'https://api.telegram.org/bot123:ABc/sendMessage?chat_id=-100456'; Check 'Telegram' ($r.To -ceq 'https://api.telegram.org/bot123:ABc/sendMessage' -and $r.Body.chat_id -eq '-100456' -and $r.Body.text -ceq "Gateway DOWN (TESTPC)`n$text") "$($r.To) $($r.Raw)"
    $r = & $send 'https://hooks.slack.com/services/T0/B0/abC'; Check 'Slack, which reads <, > and & as its own' ($r.To -ceq 'https://hooks.slack.com/services/T0/B0/abC' -and $r.Body.text -ceq "*Gateway DOWN (TESTPC)*`na &lt;b&gt; &amp; `"c`"`nzweite Zeile: $ae") $r.Raw
    $r = & $send 'https://ntfy.example.com:8443/my-topic'; Check 'ntfy, with the topic in the message' ($r.To.TrimEnd('/') -ceq 'https://ntfy.example.com:8443' -and $r.Body.topic -ceq 'my-topic' -and $r.Body.title -ceq 'Gateway DOWN (TESTPC)' -and $r.Body.message -ceq $text) "$($r.To) $($r.Raw)"
    $r = & $send 'http://127.0.0.1:1/hook'; Check 'any other address that is saved already gets what it always got' ($r.Body.content -like '`*`*Gateway DOWN`*`**') $r.Raw

    # A bot's token alone: the tool looks up the chat.
    Import-Function 'upgrade-gui.ps1' 'Get-TelegramUrl', 'Read-AlertUrl'; $badAlertUrl = 'no address'; [void](Start-Server 18982 "$h\telegram.txt" 'telegram')
    $u = Get-TelegramUrl '777:AB-c_d' 'http://127.0.0.1:18982'; Check "a Telegram bot's token becomes an address, for the chat that wrote last" ($u -ceq 'https://api.telegram.org/bot777:AB-c_d/sendMessage?chat_id=-1002345678901' -and (Get-AlertService $u) -eq 'Telegram') $u
    $why = { param($Id, $Port = 18982) try { Get-TelegramUrl "${Id}:AB-c_d" "http://127.0.0.1:$Port" } catch { $_.Exception.Message } }
    $says = @((& $why 401), (& $why 409), (& $why 200), (& $why 777 1)); Check 'or it says what to do, and never the token' ($says[0] -like '*know that token*' -and $says[1] -like 'Another program*' -and $says[2] -like 'Send your bot any message*' -and $says[3] -eq "Telegram didn't answer." -and "$says" -notmatch 'AB-c_d') ($says -join ' | ')
    function script:Get-TelegramUrl([string]$Token) { "https://api.telegram.org/bot$Token/sendMessage?chat_id=5" }
    $box = [pscustomobject]@{ Text = " 123456789:$('a' * 35) " }; $u = Read-AlertUrl $box; Check 'in the box, the address takes its place' ($u -like 'https://api.telegram.org/bot123456789:a*chat_id=5' -and $box.Text -ceq $u) $u
    $box.Text = 'hello'; $e = $(try { Read-AlertUrl $box } catch { $_.Exception.Message }); $box.Text = ' '; Check 'anything else is refused, and nothing is fine' ($e -eq 'no address' -and (Read-AlertUrl $box) -eq '') $e

    Import-Function 'upgrade-gui.ps1' 'New-NtfyUrl'; $a = @(1..50 | ForEach-Object { New-NtfyUrl })
    Check 'a topic of its own: long, random, and taken as an address' (@($a | Select-Object -Unique).Count -eq 50 -and -not @($a | Where-Object { $_ -cnotmatch '^https://ntfy\.sh/openclaw(-[a-km-np-z2-9]{4}){3}$' -or (Get-AlertService $_) -ne 'ntfy' }).Count) $a[0]
    Import-Function 'upgrade-gui.ps1' 'Protect-ReportText'; $t = Protect-ReportText "x $(@($ok.Keys) -join ' y ') z"
    Check 'a bug report names none of them' ($t -notmatch 'discord|telegram|slack|ntfy|topic' -and $t -match '^x .* z$') $t
}
