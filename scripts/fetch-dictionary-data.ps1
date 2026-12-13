param(
  [string]$VocabularyPath = 'src/data/vocabulary.json',
  [string]$OutputRoot = 'tmp/dictionary-api'
)

$ErrorActionPreference = 'Stop'
$entries = @((Get-Content -LiteralPath $VocabularyPath -Raw -Encoding UTF8 | ConvertFrom-Json).coreVocabulary)
$output = [System.IO.Path]::GetFullPath($OutputRoot)
[System.IO.Directory]::CreateDirectory($output) | Out-Null
$success = 0
$missing = @()
foreach ($entry in $entries) {
  $path = Join-Path $output "$($entry.id).json"
  if (Test-Path -LiteralPath $path) { $success++; continue }
  $term = [System.Uri]::EscapeDataString([string]$entry.term)
  try {
    $response = Invoke-WebRequest -Uri "https://api.dictionaryapi.dev/api/v2/entries/en/$term" -TimeoutSec 20
    [System.IO.File]::WriteAllText($path, $response.Content, [System.Text.UTF8Encoding]::new($false))
    $success++
  } catch {
    $missing += "$($entry.id) $($entry.term)"
  }
  Start-Sleep -Milliseconds 120
}
Write-Output "Dictionary entries: $success / $($entries.Count)"
if ($missing.Count) { Write-Output "Missing: $($missing -join ', ')" }
