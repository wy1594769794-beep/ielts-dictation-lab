"""Add a half-second lead-in to packaged UK WAV files, once per file."""
from pathlib import Path
import wave


for path in sorted(Path("public/audio/uk").glob("*.wav")):
    with wave.open(str(path), "rb") as source:
        params = source.getparams()
        frames = source.readframes(source.getnframes())
    lead_frames = params.framerate // 2
    lead_bytes = lead_frames * params.nchannels * params.sampwidth
    silence = bytes([128]) if params.sampwidth == 1 else bytes([0])
    lead = silence * lead_bytes
    if frames.startswith(lead):
        continue
    with wave.open(str(path), "wb") as target:
        target.setparams(params)
        target.writeframes(lead + frames)
