"""Offline voice build. Use Kokoro v1.0 int8 ONNX, voices-v1.0.bin and the
onnx-community v1 tokenizer in tmp. Requires misaki 0.7.4, numpy, soundfile,
onnxruntime and lameenc. Only the rendered audio is shipped."""
import json, sys, re
from pathlib import Path
sys.path.insert(0, "tmp/voicepkgs")
import numpy as np
import onnxruntime as ort
import soundfile as sf
import lameenc
from importlib.util import find_spec

def load(path):
    return json.loads(Path(path).read_text(encoding="utf8"))

data=Path(find_spec("misaki").origin).parent/"data"
lex={**load(data/"us_silver.json"), **load(data/"us_gold.json")}
vocab=load("tmp/tok.json")["model"]["vocab"]
voices=np.load("tmp/voices.npz")
styles={k:voices[k] for k in ("af_heart","bf_emma")}
opts=ort.SessionOptions()
opts.intra_op_num_threads=3
model=ort.InferenceSession("tmp/kokoro.onnx",opts,providers=["CPUExecutionProvider"])
overrides={
    "below":"bɪlˈO", "refurbish":"ɹˌifˈɜɹbɪʃ", "entrance":"ˈɛntɹəns",
    "jewellery":"ʤˈuəlɹi", "reference materials":"ɹˈɛfəɹəns mətˈɪɹiəlz",
    "newest":"nˈuɪst", "transfer":"tɹænsfˈɜɹ", "have to":"hˈæf tə",
    "decrease":"dɪkɹˈis", "associate":"əsˈOsiˌAt", "affect":"əfˈɛkt",
    "update":"ʌpdˈAt", "remote":"ɹɪmˈOt", "shorten":"ʃˈɔɹtən",
    "annual":"ˈænjuəl", "fuel":"fjˈuəl", "and":"ˈænd", "but":"bˈʌt",
    "reserve":"ɹɪzˈɜɹv","in advance":"ɪn ədvˈæns","fee":"fˈi",
}
uk={"below":"bɪlˈQ","refurbish":"ɹˌiːfˈɜːbɪʃ"}
def sound(token):
    val=lex[token]
    return val["DEFAULT"] if isinstance(val,dict) else val

def render(phones, voice):
    ids=[vocab[c] for c in phones+"."]
    y=model.run(None,dict(tokens=np.array([[0,*ids,0]],dtype=np.int64),
        style=styles[voice][len(ids)],speed=np.array([0.92],dtype=np.float32)))[0].flatten()
    assert np.isfinite(y).all() and np.max(abs(y))>0.015,phones
    active=np.where(abs(y)>0.003)[0]
    y=y[max(0,active[0]-360):active[-1]+3000]
    y=y*(0.86/np.max(abs(y)))
    # Reduce the secondary stress before /f/ without shifting the primary vowel.
    if phones == "bɪlˈO":
        y *= np.interp(np.arange(len(y))/24000,[0,.035,.065,.1,.165],[1,1,.56,.56,1])
    if phones.startswith("ɹˌi"):
        y *= np.interp(np.arange(len(y))/24000,[0,.22,.30],[.57,.57,1])
    return np.pad(y,(12000,2400))

for word in load("src/data/vocabulary.json")["coreVocabulary"]:
    term=word["term"]
    if len(sys.argv)>1 and term not in sys.argv[1:]:continue
    phones=overrides.get(term) or " ".join(map(sound,re.split("[- ]",term)))
    y=render(phones,"af_heart")
    enc=lameenc.Encoder()
    enc.set_bit_rate(96)
    enc.set_in_sample_rate(24000)
    enc.set_channels(1)
    enc.set_quality(2)
    out=Path("public/audio/us")/(word["id"]+".mp3")
    out.write_bytes(enc.encode((y*32767).astype("<i2").tobytes())+enc.flush())
    if term in uk:
        sf.write("public/audio/uk/"+word["id"]+".wav",render(uk[term],"bf_emma"),24000)
    print(term,round(len(y)/24000,2),flush=True)
