# Builds the downloads for a GitHub release. Neither zip contains any match data: the GRID data is licensed for local
# use only, so the app reads it from the user's own clone of the data repository.
#   build/package/setpiece-windows-x64.zip  the app with its own Java runtime: unzip and double-click Setpiece.bat
#   build/package/setpiece-any-os.zip       the app alone, for any OS with Java 21
# Run from the project root:  pwsh tools/package.ps1
$ErrorActionPreference = "Stop"
if (-not $env:JAVA_HOME) { $env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr" }
$jdk = $env:JAVA_HOME

& .\gradlew.bat -q installDist distZip
if ($LASTEXITCODE) { throw "gradle failed" }

$out = "build\package"
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
$app = "$out\Setpiece"
New-Item -ItemType Directory -Force $app | Out-Null
Copy-Item -Recurse build\install\setpiece\* $app

# The Java runtime: a trimmed one from jlink when the JDK has jmods, otherwise a copy of the whole JDK 21 runtime
# (OpenJDK, GPLv2 with the Classpath Exception; its licence files travel with it in runtime\legal).
if (Test-Path "$jdk\jmods") {
    $jars = (Get-ChildItem "$app\lib\*.jar").FullName
    $mods = (& "$jdk\bin\jdeps.exe" --print-module-deps --ignore-missing-deps --multi-release 21 @jars).Trim()
    $mods = ($mods.Split(",") + "jdk.httpserver", "java.desktop", "jdk.unsupported" | Sort-Object -Unique) -join ","
    & "$jdk\bin\jlink.exe" --add-modules $mods --strip-debug --no-header-files --no-man-pages --compress=zip-6 `
        --output "$app\runtime"
    if ($LASTEXITCODE) { throw "jlink failed" }
} else {
    Copy-Item -Recurse $jdk "$app\runtime"
}

@'
@echo off
rem Starts Setpiece with its bundled Java runtime and opens it in your browser.
rem The GRID data clone must sit next to this folder (..\stl-hackathon-2026-grid-starter), or set STL_DATA_DIR.
cd /d "%~dp0"
set "JAVA_HOME=%~dp0runtime"
call bin\setpiece.bat %*
if errorlevel 1 pause
'@ | Set-Content -Encoding ascii "$app\Setpiece.bat"

@'
Setpiece: scout VALORANT utility setups and Operator habits from GRID match data.

This download contains the app only, with its own Java runtime. It contains no match data: the GRID data is licensed
for use on your own machine, so Setpiece reads it from your clone of the hackathon's data repository.

1. Clone the data next to this folder (about 2 GB):
     git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git
     cd stl-hackathon-2026-grid-starter
     git sparse-checkout set val val-ability-supplements meta
   The two folders should sit side by side:
     some-folder\Setpiece\
     some-folder\stl-hackathon-2026-grid-starter\
   (Or set the environment variable STL_DATA_DIR to wherever the clone is.)
2. Double-click Setpiece.bat. It opens http://127.0.0.1:7979 on Cloud9's most-played map.
   Type any team name at the top to switch. The first load of a team takes a few seconds; after that it is cached
   in the cache folder here.

Source code and full instructions: https://github.com/sourishv/setpiece
VALORANT is a trademark of Riot Games, Inc. This project is not endorsed by Riot Games.
'@ | Set-Content -Encoding utf8 "$app\README.txt"

Compress-Archive -Path $app -DestinationPath "$out\setpiece-windows-x64.zip"
Copy-Item build\distributions\setpiece.zip "$out\setpiece-any-os.zip"
Get-ChildItem $out -Filter *.zip | ForEach-Object { "{0}  {1:N1} MB" -f $_.Name, ($_.Length / 1MB) }
