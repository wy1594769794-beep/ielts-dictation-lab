"""Offline Kokoro voice bank. Same prerequisites as render-us.py."""
import json,sys,re,gzip,hashlib
from pathlib import Path
sys.path.insert(0,'tmp/voicepkgs')
import soundfile as sf, numpy as np, onnxruntime as ort,lameenc
from importlib.util import find_spec
def load(p):return json.loads(Path(p).read_text(encoding="utf8"))
data=Path(find_spec("misaki").origin).parent/"data"
def dictionary(lang):return {**load(data/(lang+"_silver.json")),**load(data/(lang+"_gold.json"))}
lex=dictionary("us")
gb=dictionary("gb")
vocab=load("tmp/tok.json")["model"]["vocab"]
voices=np.load("tmp/voices.npz")
opts=ort.SessionOptions()
opts.intra_op_num_threads=3
model=ort.InferenceSession("tmp/kokoro.onnx",opts,providers=["CPUExecutionProvider"])
overrides={
"reserve":"ɹɪzˈɜɹv","fitness":"fˈɪtnəs","transfer":"tɹænsfˈɜɹ","export":"ɪkspˈɔɹt",
"produce":"pɹədˈus","entrance":"ˈɛntɹəns","affect":"əfˈɛkt","discount":"dˈɪskWnt",
"associate":"əsˈOsiˌAt","decrease":"dɪkɹˈis","update":"ʌpdˈAt","below":"bɪlˈO",
"refurbish":"ɹifˈɜɹbɪʃ","out of date":"ˌWt əv dˈAt","at present":"æt pɹˈɛzənt",
"remote":"ɹɪmˈOt","shorten":"ʃˈɔɹtən","annual":"ˈænjuəl","fuel":"fjˈuəl","and":"ˈænd",
"but":"bˈʌt","international":"ˌɪntəɹnˈæʃənəl","expertise":"ˌɛkspəɹtˈiz",
"jewellery":"ʤˈuəlɹi","reference materials":"ɹˈɛfəɹəns mətˈɪɹiəlz","newest":"nˈuɪst",
"have to":"hˈæf tə","in advance":"ɪn ədvˈæns","fee":"fˈi","disused":"dɪsjˈusd",
"vegetation":"vˌɛʤətˈAʃən","accommodation":"əkˌɑmədˈAʃən","youth":"jˈuθ","trust":"tɹˈʌst"}
uk={"reserve":"ɹɪzˈɜːv","fitness":"fˈɪtnəs","transfer":"tɹænsfˈɜː","export":"ɪkspˈɔːt","produce":"pɹədjˈuːs",
"below":"bɪlˈQ","refurbish":"ɹiːfˈɜːbɪʃ","entrance":"ˈɛntɹəns","decrease":"dɪkɹˈiːs","update":"ʌpdˈAt",
"at present":"æt pɹˈɛzənt","and":"ˈænd","but":"bˈʌt","associate":"əsˈQsiˌAt","have to":"hˈæf tə",
"in advance":"ɪn ədvˈɑːns","reference materials":"ɹˈɛfəɹəns mətˈɪəɹiəlz","newest":"njˈuːɪst","disused":"dɪsjˈuːst"}
def sound(lex,t):
 v=lex.get(t)
 return v.get('DEFAULT') if isinstance(v,dict) else v
def render(phones, voice):
 ids=[vocab[c] for c in phones+ending]
 y=model.run(None,dict(tokens=np.array([[0,*ids,0]],dtype=np.int64),
    style=voices[voice][len(ids)],speed=np.array([1.0],dtype=np.float32)))[0].flatten()
 assert np.isfinite(y).all() and np.max(abs(y))>0.015,phones
 return y
def save(path,y):
 y=y.astype('float64')
 active=np.where(abs(y)>max(abs(y))*.003)[0]
 y=y[max(0,active[0]-480):active[-1]+2600]
 y=np.pad(y*.83/np.max(abs(y)),(12000,2400))
 enc=lameenc.Encoder()
 enc.set_bit_rate(96)
 enc.set_in_sample_rate(24000)
 enc.set_channels(1)
 enc.set_quality(2)
 path.parent.mkdir(exist_ok=True,parents=True)
 path.write_bytes(enc.encode((y*32767).astype("<i2").tobytes())+enc.flush())
extra="pollution convenient tailor profession waist perfume domestic technical prediction propose image relative identification recognition reception receptionist social society psychology psychologist philosophy philosopher biography biographer biology biologist cloud clouds harbour harbor effect accreditation accommodation university library dictionary education explanation colour color favourite favorite behaviour behavior neighbour neighbor travelling traveling theatre theater centre center environment development example research vocabulary challenge adventure".split()+["serve as","field trip","public transport","in advance","rely on","climate change","take part in"]
core=load("src/data/vocabulary.json")['coreVocabulary']
def phones(term,a):
 v=(uk if a=='uk' else overrides).get(term)
 if v:return v
 return " ".join(sound(gb if a=='uk' else lex,t) for t in re.split('[- ]',term))


ids=[5,6,9,12,16,23,25,31,44,45,47,66,67,69,71,73,76,77,78,79,80,82,87,88,92,93,97,100,101,109,114,117,118,121,122,123,127,129,130,131,136,137,138,139,140,141,147,150,152,154,157,158,159,166,169,171,176,178]
uk.update(affect='əfˈɛkt',risky='ɹˈɪski',youth='jˈuːθ',cheap='ʧˈiːp')
for voice,ending in [('bf_emma',''),('bf_alice',''),('bm_george',''),('bf_isabella','')]:
 for i in ids:
  w=core[i-1]
  pad=" " if voice in ("bm_george","bf_isabella") else ""
  save(Path('tmp/fix')/(voice+str(i)+'.mp3'),render(pad+phones(w['term'],'uk')+pad,voice))
