param(
  [Parameter(Mandatory = $true)]
  [string]$VocabularyPath,
  [Parameter(Mandatory = $true)]
  [string]$OutputRoot,
  [switch]$IncludeUk
)

$ErrorActionPreference = 'Stop'

function Get-SafeFileName([string]$Id) {
  return ($Id -replace '[^a-zA-Z0-9_-]', '-')
}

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

$resolvedVocabulary = (Resolve-Path -LiteralPath $VocabularyPath).Path
$resolvedOutput = [System.IO.Path]::GetFullPath($OutputRoot)
$usOutput = Join-Path $resolvedOutput 'us'
$ukOutput = Join-Path $resolvedOutput 'uk'
[System.IO.Directory]::CreateDirectory($usOutput) | Out-Null
if ($IncludeUk) {
  [System.IO.Directory]::CreateDirectory($ukOutput) | Out-Null
}

$document = Get-Content -LiteralPath $resolvedVocabulary -Raw -Encoding UTF8 | ConvertFrom-Json
$entries = @($document.coreVocabulary)
if ($entries.Count -ne 179) {
  throw "Expected 179 core entries, found $($entries.Count)."
}

Add-Type -AssemblyName System.Speech
$usSynth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$usSynth.SelectVoice('Microsoft Zira Desktop')
$usSynth.Rate = -1

$ukSynth = $null
if ($IncludeUk) {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime] | Out-Null
  [Windows.Media.SpeechSynthesis.SpeechSynthesisStream, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime] | Out-Null
  $ukSynth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
  $voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices |
    Where-Object { $_.Language -eq 'en-GB' -and $_.DisplayName -eq 'Microsoft Hazel' } |
    Select-Object -First 1
  if (-not $voice) {
    $voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices |
      Where-Object { $_.Language -eq 'en-GB' } |
      Select-Object -First 1
  }
  if (-not $voice) {
    throw 'No installed en-GB OneCore voice was found.'
  }
  $ukSynth.Voice = $voice
}

try {
  foreach ($entry in $entries) {
    $fileName = "$(Get-SafeFileName $entry.id).wav"
    $usPath = Join-Path $usOutput $fileName
    if (-not (Test-Path -LiteralPath $usPath)) {
      $usSynth.SetOutputToWaveFile($usPath)
      $usSynth.Speak([string]$entry.term)
      $usSynth.SetOutputToNull()
    }

    if ($IncludeUk) {
      $ukPath = Join-Path $ukOutput $fileName
      if (-not (Test-Path -LiteralPath $ukPath)) {
        $operation = $ukSynth.SynthesizeTextToStreamAsync([string]$entry.term)
        $stream = ConvertTo-TaskResult $operation ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
        $source = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
        $target = [System.IO.File]::Create($ukPath)
        try {
          $source.CopyTo($target)
        }
        finally {
          $target.Dispose()
          $source.Dispose()
          $stream.Dispose()
        }
      }
    }
  }
}
finally {
  $usSynth.Dispose()
  if ($ukSynth) { $ukSynth.Dispose() }
}

Write-Output "Generated packaged speech for $($entries.Count) entries in $resolvedOutput"
