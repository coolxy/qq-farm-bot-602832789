$ErrorActionPreference = 'Stop'
$root = 'C:\Users\60283\WorkBuddy\2026-11-02-04-05-57'
$src = Join-Path $root 'qq-farm-bot\core\src'
$tmp = Join-Path $root '_ehead'
$stage = Join-Path $src 'evolution-ranch-new'

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null

# local support files the E cluster lacks (behavior, game-request-deferral, item-amounts, ...)
Get-ChildItem (Join-Path $src 'evolution-ranch') -File |
    Where-Object { $_.Name -notmatch '^ranch-' } |
    Copy-Item -Destination $stage

# E HEAD ranch-*.js
Copy-Item (Join-Path $tmp 'ranch-*.js') -Destination $stage

# local RanchManual.json (model reads it relatively)
Copy-Item (Join-Path $src 'evolution-ranch\RanchManual.json') -Destination $stage -ErrorAction SilentlyContinue

Get-ChildItem $stage | Select-Object Name, Length | Sort-Object Name | Format-Table -AutoSize
