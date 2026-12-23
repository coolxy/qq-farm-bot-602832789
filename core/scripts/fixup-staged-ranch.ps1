$ErrorActionPreference = 'Stop'
$root = 'C:\Users\60283\WorkBuddy\2026-11-02-04-05-57'
$src = Join-Path $root 'qq-farm-bot\core\src'
$stage = Join-Path $src 'evolution-ranch-new'

# copy E config/ranch-cans.js into local config
Copy-Item (Join-Path $root 'qq-farm-evolution\core\src\config\ranch-cans.js') (Join-Path $src 'config\ranch-cans.js') -Force

Get-ChildItem $stage -Filter *.js | ForEach-Object {
    $t = Get-Content $_.FullName -Raw
    $t = $t -replace "require\('\.\./gameConfig/RanchManual\.json'\)", "require('./RanchManual.json')"
    $t = $t -replace "require\('\.\./utils/behavior'\)", "require('./behavior')"
    $t = $t -replace "require\('\.\./utils/game-request-deferral'\)", "require('./game-request-deferral')"
    Set-Content -Path $_.FullName -Value $t -Encoding UTF8 -NoNewline
}
Write-Output "path fixups applied"

# re-audit
$srcRoot = $src
$reqs = Get-ChildItem $stage -Filter *.js | ForEach-Object { (Get-Content $_.FullName -Raw) } | Select-String -Pattern "require\('([^']+)'\)" -AllMatches | ForEach-Object { $_.Matches } | ForEach-Object { $_.Groups[1].Value } | Where-Object { $_ -match '^\.\.' } | Sort-Object -Unique
foreach($r in $reqs){
  $rel = $r -replace '^\.\./',''
  $bases = @("$srcRoot\$rel.ts","$srcRoot\$rel.js","$srcRoot\$rel\index.ts","$srcRoot\$rel.json")
  $ok = ($bases | Where-Object { Test-Path $_ }).Count -gt 0
  Write-Output ("{0,-40} {1}" -f $r, $(if($ok){'OK'}else{'MISSING'}))
}
