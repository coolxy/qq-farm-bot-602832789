$ErrorActionPreference = 'Stop'
$src = 'C:\Users\60283\WorkBuddy\2026-11-02-04-05-57\qq-farm-bot\core\src'
$live = Join-Path $src 'evolution-ranch'
$new = Join-Path $src 'evolution-ranch-new'
$oldName = 'evolution-ranch.old-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
$old = Join-Path $src $oldName

if (-not (Test-Path $new)) { throw 'staged dir missing' }
if (Test-Path $old) { Remove-Item $old -Recurse -Force }

Rename-Item -LiteralPath $live -NewName (Split-Path $old -Leaf)
Rename-Item -LiteralPath $new -NewName 'evolution-ranch'

Write-Output ("swapped: live -> " + (Split-Path $old -Leaf) + "; staged -> evolution-ranch")
Write-Output ("new dir file count: " + (Get-ChildItem (Join-Path $src 'evolution-ranch') -File | Measure-Object).Count)
