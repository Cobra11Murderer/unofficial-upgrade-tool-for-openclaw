# The themes: every one can be read well, open windows can change over from any to any other, and no color in the tool is left out.
. "$PSScriptRoot\lib.ps1"
Invoke-Tests {
    Add-Type -AssemblyName System.Drawing, System.Windows.Forms; . ([scriptblock]::Create((Get-ScriptText 'themeSrc')))
    $lum = { param($c) $v = foreach ($x in $c.R, $c.G, $c.B) { $x = $x / 255; if ($x -le 0.03928) { $x / 12.92 } else { [math]::Pow(($x + 0.055) / 1.055, 2.4) } }; 0.2126 * $v[0] + 0.7152 * $v[1] + 0.0722 * $v[2] }
    $contrast = { param($a, $b) $x = (& $lum $a), (& $lum $b) | Sort-Object -Descending; ($x[0] + 0.05) / ($x[1] + 0.05) }
    $fore = 'Text', 'Dim', 'OnAccent', 'Title', 'Link', 'Good', 'Warn', 'Bad', 'Info', 'LogText', 'LogLive'; $back = 'Bg', 'Card', 'Accent', 'AccentHover', 'ButtonBg', 'ButtonHover', 'ButtonBorder', 'LogBg', 'Track'
    Check 'each role is a text color or a surface' ((@($fore + $back | Sort-Object) -join ' ') -eq (@($themeRoles | Sort-Object) -join ' ')) ($themeRoles -join ' ')
    Check 'OpenClaw and this tool have a theme each, and there are more' ($themes.Contains('OpenClaw') -and $themes.Contains('Slate and teal') -and $themes.Count -ge 5) (@($themes.Keys) -join ', ')
    $pale = @(); $same = @(); $short = @(); $wrongSide = @()
    foreach ($f in $themes.Keys) {
        foreach ($m in 'Light', 'Dark') {
            if (@($themes[$f][$m] -split ' ').Count -ne $themeRoles.Count) { $short += "$f $m" }; $c = Get-ThemeColors $f $m
            foreach ($p in @(@($fore | Where-Object { $_ -notin 'OnAccent', 'LogText', 'LogLive' } | ForEach-Object { , @($_, 'Bg'); , @($_, 'Card') }) + @(, @('Text', 'ButtonBg')) + @(, @('Text', 'ButtonHover')) + @(, @('Good', 'ButtonBg')) + @(, @('Bad', 'ButtonBg')) + @(, @('OnAccent', 'Accent')) + @(, @('OnAccent', 'AccentHover')) + @(, @('LogText', 'LogBg')) + @(, @('LogLive', 'LogBg')))) {
                $n = & $contrast $c[$p[0]] $c[$p[1]]; if ($n -lt 4.5) { $pale += "$f ${m}: $($p[0]) on $($p[1]) $($n.ToString('N1'))" }
            }
            foreach ($set in $fore, $back) { if (@($set | ForEach-Object { $c[$_].ToArgb() } | Sort-Object -Unique).Count -ne $set.Count) { $same += "$f $m" } }
            if (((& $lum $c.Bg) -lt 0.2) -ne ($m -eq 'Dark')) { $wrongSide += "$f $m" }
        }
    }
    Check 'every theme has all of its colors' (-not $short) ($short -join '; ')
    Check 'text can be read in every theme (contrast of 4.5 or more)' (-not $pale) ($pale -join '; ')
    Check 'no two roles share a color' (-not $same) ($same -join '; ')
    Check 'dark is dark, and light is light' (-not $wrongSide) ($wrongSide -join '; ')
    Check "a theme that doesn't exist: the tool's own" ((Get-ThemeColors 'No such thing' 'Dark').Bg -eq (Get-ThemeColors 'Slate and teal' 'Dark').Bg)
    $m = Get-MixedColor ([System.Drawing.Color]::Black) ([System.Drawing.Color]::White) 0.4; Check 'colors are mixed in shares, not all or nothing' ($m.R -eq 102 -and $m.G -eq 102) "$m"

    # What a color stands for is decided by the theme, so none may be written down anywhere else.
    $t = [IO.File]::ReadAllText("$Repo\upgrade-gui.ps1"); $x = $t.IndexOf('Set-ThemeVariables $script:themeFamily $script:themeMode')
    $left = @($t.Substring($x) -split "`r?`n" | Where-Object { $_ -match '(ForeColor|BackColor|LinkColor|BorderColor) = .*\[System\.Drawing\.(Color|SystemColors)\]|Drawing\.Pens\]' }); Check 'no window has colors of its own' (-not $left) ($left -join ' || ')
    $lost = @([regex]::Matches($t, '\$color([A-Z]\w+)') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique | Where-Object { $_ -notin $themeRoles -and $_ -ne 'For' }); Check 'and none asks for a role that no theme has' (-not $lost) ($lost -join ', ')

    # The parts Windows draws must not fail on any Windows; elsewhere they just stay light.
    . ([scriptblock]::Create((Get-ScriptText 'speedSrc'))); $e = ''; try { $l = New-Object System.Windows.Forms.ListView; $l.View = 'Details'; [void]$l.Columns.Add('One'); foreach ($on in $true, $false) { [OCTool.Look]::Mode($on, -1); foreach ($k in 'list', 'box', 'combo', 'bar', 'window') { [OCTool.Look]::Set($l.Handle, $k) } }; $l.Dispose() } catch { $e = $_.Exception.Message }
    Check 'the parts that Windows draws take it, and go back' (-not $e) $e
    # Windows makes the text of a greyed-out button from the button's color, and turns the slightest tint into a strong one.
    $odd = @(foreach ($f in $themes.Keys) { $c = (Get-ThemeColors $f 'Light')['ButtonBg']; if ($c.R -ne $c.G -or $c.G -ne $c.B) { "$f $($c.Name)" } }); Check 'greyed-out buttons are gray in every light theme' (-not $odd) ($odd -join ', ')
}
