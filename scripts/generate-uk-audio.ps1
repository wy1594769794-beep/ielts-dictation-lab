param(
  [Parameter(Mandatory = $true)]
  [string]$VocabularyPath,
  [Parameter(Mandatory = $true)]
  [string]$OutputRoot
)

$ErrorActionPreference = 'Stop'

function ConvertTo-TaskResult($AsyncOperation, [Type]$ResultType) {
  $method = [System.WindowsRuntimeSystemExtensions].GetMethods() |
    Where-Object {
      $_.Name -eq 'AsTask' -and
      $_.IsGenericMethod -and
      $_.GetParameters().Count -eq 1
    } |
    Select-Object -First 1
  $task = $method.MakeGenericMethod($ResultType).Invoke($null, @($AsyncOperation))
  $task.Wait()
  return $task.Result
}

$document = Get-Content -LiteralPath (Resolve-Path -LiteralPath $VocabularyPath) -Raw -Encoding UTF8 | ConvertFrom-Json
$entries = @($document.coreVocabulary)
$output = [System.IO.Path]::GetFullPath((Join-Path $OutputRoot 'uk'))
[System.IO.Directory]::CreateDirectory($output) | Out-Null

Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.SpeechSynthesis.SpeechSynthesisStream, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime] | Out-Null

$synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices |
  Where-Object { $_.Language -eq 'en-GB' -and $_.DisplayName -eq 'Microsoft Hazel' } |
  Select-Object -First 1
if (-not $voice) {
  $voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices |
    Where-Object { $_.Language -eq 'en-GB' } |
    Select-Object -First 1
}
if (-not $voice) { throw 'No installed en-GB OneCore voice was found.' }
$synth.Voice = $voice
$ipaOverrides = @{
  'core-014' = 'ɪkˈspɔːt'
  'core-029' = 'ˈɑːt.wɜːk'
  'core-030' = 'ˈstætʃ.uː'
  'core-085' = 'ˈʃɔː.tən'
  'core-103' = 'ˈæn.ju.əl'
  'core-107' = 'ˈɛn.trəns'
  'core-109' = 'bɪˈləʊ'
  'core-137' = 'juːθ'
  'core-155' = 'ˈæk.jə.rət.li'
  'core-160' = 'ˈfjuː.əl'
}

try {
  foreach ($entry in $entries) {
    $fileName = "$($entry.id).wav"
    $path = Join-Path $output $fileName
    if ((Test-Path -LiteralPath $path) -and -not $ipaOverrides.ContainsKey([string]$entry.id)) { continue }
    if ($ipaOverrides.ContainsKey([string]$entry.id)) {
      $escapedTerm = [System.Security.SecurityElement]::Escape([string]$entry.term)
      $ipa = $ipaOverrides[[string]$entry.id]
      $ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-GB'><phoneme alphabet='ipa' ph='$ipa'>$escapedTerm</phoneme></speak>"
      $operation = $synth.SynthesizeSsmlToStreamAsync($ssml)
    } else {
      $operation = $synth.SynthesizeTextToStreamAsync([string]$entry.term)
    }
    $stream = ConvertTo-TaskResult $operation ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
    $source = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
    $target = [System.IO.File]::Create($path)
    try { $source.CopyTo($target) }
    finally {
      $target.Dispose()
      $source.Dispose()
      $stream.Dispose()
    }
  }
}
finally { $synth.Dispose() }

Write-Output "Generated $($entries.Count) packaged en-GB assets with $($voice.DisplayName)."
