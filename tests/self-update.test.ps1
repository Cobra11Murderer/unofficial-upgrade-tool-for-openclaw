# The tool updates itself: the installed copy, and the one that was open if that's in a folder of its own.
. "$PSScriptRoot\lib.ps1"
Invoke-Tests {
    $h = New-TestHome 'self-update'; $toolInstallDir = "$h\AppData\Local\OpenClawUpgradeTool"
    Import-Function 'upgrade-gui.ps1' 'Get-OwnToolFolder', 'Get-ToolInstallCommand'
    $own = "$h\it's my tools"; New-Item -ItemType Directory -Force $own, $toolInstallDir, "$h\src\.git" | Out-Null
    Check 'the installed copy needs nothing more' ((Get-OwnToolFolder "$toolInstallDir\" $toolInstallDir) -eq '' -and (Get-OwnToolFolder $toolInstallDir.ToUpper() $toolInstallDir) -eq '')
    Check 'one in a folder of its own does' ((Get-OwnToolFolder $own $toolInstallDir) -eq $own); Check "but not somebody's checkout of the source" ((Get-OwnToolFolder "$h\src" $toolInstallDir) -eq '')

    # A stand-in for the tool that says which copy was opened, and one for the installer that puts version 2 in its folder.
    $cs = "$h\tool.cs"; Set-Content $cs 'class P { static void Main() { System.IO.File.AppendAllText(System.AppDomain.CurrentDomain.BaseDirectory + "opened.txt", "x"); } }'
    $said = & "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo "/out:$h\tool.exe" $cs; if ($LASTEXITCODE) { throw "csc: $said" }
    $setup = "$h\setup of 2.cmd"; $names = 'upgrade-gui.ps1', 'OpenClawUpgradeHelper.dll', 'gateway-watchdog.ps1', 'README.md'
    Set-Content $setup (@('@echo off', 'echo %* > "%~dp0setup-args.txt"', "copy /y `"%~dp0tool.exe`" `"$toolInstallDir\OpenClawUpgradeTool.exe`" >nul") + @($names | ForEach-Object { "echo two> `"$toolInstallDir\$_`"" }) + 'exit /b %SETUP_SAYS%') -Encoding ASCII
    $reset = { Remove-Item "$own\*", "$toolInstallDir\*", "$h\setup-args.txt" -Force -ErrorAction SilentlyContinue; Copy-Item "$h\tool.exe" "$own\OpenClawUpgradeTool.exe"; foreach ($n in 'upgrade-gui.ps1', 'OpenClawUpgradeHelper.dll', 'upgrade-gui-prefs.json', 'app.ico') { Set-Content "$own\$n" 'one' } }
    # On a busy PC it can take many seconds until a program opens. Where none may open, 3 seconds have to do.
    $run = { param($Folder, $Says = 0) $env:SETUP_SAYS = "$Says"; $c = Get-ToolInstallCommand $setup $toolInstallDir $Folder 999999
        $x = Start-Process powershell.exe -ArgumentList '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', ([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($c))) -PassThru -WindowStyle Hidden; Add-Proc $x
        if (-not $x.WaitForExit(60000)) { throw 'it hangs' }; for ($i = 0; $i -lt $(if ($Says) { 30 } else { 450 }) -and -not (Test-Path "$own\opened.txt") -and -not (Test-Path "$toolInstallDir\opened.txt"); $i++) { Start-Sleep -Milliseconds 100 } }
    $opened = { "$(if (Test-Path "$own\opened.txt") { 'own' })$(if (Test-Path "$toolInstallDir\opened.txt") { 'installed' })" }; $ver = { param($n) "$(Get-Content -LiteralPath "$own\$n" -ErrorAction SilentlyContinue)" }

    & $reset; & $run $own
    Check 'the installer runs without a question' ((Get-Content "$h\setup-args.txt") -match '^/SP- /SILENT /SUPPRESSMSGBOXES /NORESTART')
    Check 'the open copy gets the new files too' ((& $ver 'upgrade-gui.ps1') -eq 'two' -and (& $ver 'OpenClawUpgradeHelper.dll') -eq 'two') "$(Get-ChildItem $own)"
    Check 'only those it has: no other files appear, and what is its own stays' (-not (Test-Path "$own\gateway-watchdog.ps1") -and -not (Test-Path "$own\README.md") -and (& $ver 'upgrade-gui-prefs.json') -eq 'one' -and (& $ver 'app.ico') -eq 'one' -and -not @(Get-ChildItem $own -Filter '*.new')) "$(Get-ChildItem $own)"
    Check 'and is the one that opens again' ((& $opened) -eq 'own') (& $opened)
    & $reset; & $run ''; Check 'opened from where it is installed: that one opens again' ((& $opened) -eq 'installed' -and (& $ver 'upgrade-gui.ps1') -eq 'one') (& $opened)
    & $reset; $f = [IO.File]::Open("$own\OpenClawUpgradeHelper.dll.new", 'Create', 'ReadWrite', 'None'); try { & $run $own } finally { $f.Dispose() }
    Check 'a file that cannot be written: that copy stays whole, and the installed one opens' ((& $opened) -eq 'installed' -and (& $ver 'upgrade-gui.ps1') -eq 'one' -and (& $ver 'OpenClawUpgradeHelper.dll') -eq 'one') "$(& $opened) $(& $ver 'upgrade-gui.ps1')"
    & $reset; & $run $own 5; Check 'the installer failed: nothing is touched or opened' ((& $opened) -eq '' -and (& $ver 'upgrade-gui.ps1') -eq 'one') (& $opened)
}
