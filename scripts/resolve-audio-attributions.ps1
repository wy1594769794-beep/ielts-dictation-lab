param([string]$AttributionsPath = 'public/audio/ATTRIBUTIONS.json')
$ErrorActionPreference = 'Stop'
$items = Get-Content -LiteralPath $AttributionsPath -Raw -Encoding UTF8 | ConvertFrom-Json
$ids = @($items | ForEach-Object { [regex]::Match([string]$_.sourceUrl, 'curid=(\d+)').Groups[1].Value } | Select-Object -Unique)
$artists = @{}
for ($start = 0; $start -lt $ids.Count; $start += 40) {
  $last = [Math]::Min($start + 39, $ids.Count - 1)
  $batch = $ids[$start..$last] -join '|'
  $uri = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=extmetadata&pageids=' + [System.Uri]::EscapeDataString($batch)
  $response = Invoke-RestMethod -Uri $uri -TimeoutSec 30 -UserAgent 'IELTSDictationLab/1.0 (educational open-source app)'
  foreach ($property in $response.query.pages.PSObject.Properties) {
    $html = [string]@($property.Value.imageinfo)[0].extmetadata.Artist.value
    $name = [System.Net.WebUtility]::HtmlDecode(([regex]::Replace($html, '<[^>]+>', ''))).Trim()
    if ($name) { $artists[$property.Name] = $name }
  }
}
foreach ($item in $items) {
  $id = [regex]::Match([string]$item.sourceUrl, 'curid=(\d+)').Groups[1].Value
  $item | Add-Member -NotePropertyName artist -NotePropertyValue $(if ($artists.ContainsKey($id)) { $artists[$id] } else { 'Wikimedia Commons contributor; see source page' }) -Force
  $item | Add-Member -NotePropertyName modification -NotePropertyValue 'MP3 transcode by Wikimedia Commons; no audio edit' -Force
}
[System.IO.File]::WriteAllText([System.IO.Path]::GetFullPath($AttributionsPath), ($items | ConvertTo-Json -Depth 6), [System.Text.UTF8Encoding]::new($false))
Write-Output "Attributed $($items.Count) recordings, with $($artists.Count) artist records."
