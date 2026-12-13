param([string]$ManifestPath = 'tmp/audio-downloads.json', [switch]$ResolveOnly)
$ErrorActionPreference = 'Stop'
$items = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$pageIds = @($items | ForEach-Object { [regex]::Match([string]$_.sourceUrl, 'curid=(\d+)').Groups[1].Value } | Select-Object -Unique)
$sources = @{}
for ($start = 0; $start -lt $pageIds.Count; $start += 40) {
  $last = [Math]::Min($start + 39, $pageIds.Count - 1)
  $batch = ($pageIds[$start..$last] -join '|')
  $uri = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=videoinfo&viprop=url%7Cderivatives&pageids=' + [System.Uri]::EscapeDataString($batch)
  $response = Invoke-RestMethod -Uri $uri -TimeoutSec 30 -UserAgent 'IELTSDictationLab/1.0 (educational open-source app)'
  foreach ($property in $response.query.pages.PSObject.Properties) {
    $media = @($property.Value.videoinfo)[0]
    $mp3 = @($media.derivatives | Where-Object { $_.transcodekey -eq 'mp3' })[0]
    if ($mp3) { $sources[$property.Name] = [string]$mp3.src }
  }
}
[System.IO.File]::WriteAllText([System.IO.Path]::GetFullPath('tmp/audio-resolved.json'), ($sources | ConvertTo-Json -Depth 4), [System.Text.UTF8Encoding]::new($false))
if ($ResolveOnly) { Write-Output "Resolved $($sources.Count) Commons MP3 URLs."; return }
$done = 0
foreach ($item in $items) {
  $target = [System.IO.Path]::GetFullPath([string]$item.path)
  if (-not (Test-Path -LiteralPath $target)) {
    [System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($target)) | Out-Null
    $pageId = [regex]::Match([string]$item.sourceUrl, 'curid=(\d+)').Groups[1].Value
    if (-not $sources.ContainsKey($pageId)) { throw "No iPad-compatible Commons MP3: $($item.id)" }
    Invoke-WebRequest -Uri $sources[$pageId] -OutFile $target -TimeoutSec 30 -UserAgent 'IELTSDictationLab/1.0 (educational open-source app)'
    Start-Sleep -Milliseconds 500
  }
  if ((Get-Item -LiteralPath $target).Length -lt 500) { throw "Downloaded audio is too small: $target" }
  $done++
}
Write-Output "Verified $done licensed recordings."
