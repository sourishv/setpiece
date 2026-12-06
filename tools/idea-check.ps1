# IntelliJ IDEA quality gate, run headless: reformat with the IDE's Kotlin code style, then run the
# IDE's inspections and list every warning or error. Exit code 1 when anything is found.
#   powershell -File tools\idea-check.ps1 [-Idea "C:\Program Files\JetBrains\IntelliJ IDEA 2025.3"]
# First time on a machine: & "$Idea\bin\idea.bat" warmup --project-dir=<repo> imports the Gradle project.
param([string]$Idea = "C:\Program Files\JetBrains\IntelliJ IDEA 2025.3")
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root "build\inspections"

& "$Idea\bin\format.bat" -r -allowDefaults "$root\src" "$root\build.gradle.kts" 2>&1 |
    Select-String "^Formatting" | ForEach-Object { "  " + $_ }

# The headless inspector sometimes exits without results ("Tools are not initialized", an intermittent IDE error):
# try up to four times, and never report "clean" without output (.descriptions.json is written on every real run).
for ($try = 1; $try -le 4; $try++) {
    if (Test-Path $out) { Remove-Item -Recurse -Force $out }
    Start-Sleep -Seconds 3
    & "$Idea\bin\inspect.bat" $root "$root\.idea\inspectionProfiles\Project_Default.xml" $out -v1 -format json -d "$root\src" *> "$root\build\inspect.log"
    if (Test-Path "$out\.descriptions.json") { break }
}
if (-not (Test-Path "$out\.descriptions.json")) { "IDEA inspections did not run (no results written)"; exit 2 }

$found = 0
Get-ChildItem $out -Filter *.json | Where-Object Name -ne ".descriptions.json" | ForEach-Object {
    foreach ($p in (Get-Content $_.FullName -Raw | ConvertFrom-Json).problems) {
        if ($p.problem_class.severity -in @("TYPO", "GRAMMAR_ERROR", "INFORMATION", "WEAK WARNING")) { continue }
        $found++
        "{0}:{1}  [{2}] {3}" -f ($p.file -replace '.*\$PROJECT_DIR\$/', ''), $p.line, $p.problem_class.id, $p.description
    }
}
if ($found) { "IDEA inspections: $found problem(s)"; exit 1 } else { "IDEA inspections: clean" }
