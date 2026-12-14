"""Build v11 audio and inspect decoded waveforms. Run voices-v2.py first."""
from pathlib import Path
import json,sys,shutil,html,re,hashlib
sys.path.insert(0,"tmp/voicepkgs")
import numpy as np
import soundfile as sf
import runpy
v=runpy.run_path("scripts/voices-v2.py")
save,phones=v['save'],v['phones']
def dump(path,data):Path(path).write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding='utf8')
doc=json.loads(Path("src/data/vocabulary.json").read_text(encoding="utf8"))
doc['audioDefaults']={'preferredAccent':'en-US','status':'packaged','provenance':'audio/ATTRIBUTIONS.json','version':11}
records=[]
folder=Path('public/audio/v11')
folder.mkdir(exist_ok=True,parents=True)
def clean(y):
 # Conservative spectral subtraction from the leading room noise.
 n=512
 window=np.hanning(n)
 frames=np.lib.stride_tricks.sliding_window_view(y,n)[::128]
 spectra=np.fft.rfft(frames*window)
 noise=np.median(np.abs(spectra[:14]),axis=0)
 gain=np.clip(1-1.45*noise/(1e-8+np.abs(spectra)),.12,1)
 out=np.zeros_like(y)
 for i,z in enumerate(np.fft.irfft(spectra*gain)*window):out[i*128:i*128+n]+=z
 return out
def check(p):
 y,s=sf.read(p)
 assert s==24000 and np.isfinite(y).all()
 peak=max(abs(y))
 frames=y[:len(y)//240*240].reshape(-1,240)
 rms=np.sqrt((frames**2).mean(axis=1))
 active=np.where(rms>max(rms)*.018)[0]
 lead=active[0]*10
 span=(active[-1]-active[0]+1)*10
 pause=(np.diff(active).max()-1)*10
 assert peak>.08 and lead>=490 and span>=120,(p,peak,lead,span)
 return dict(onsetMs=int(lead),spanMs=int(span),gapMs=int(pause),peak=round(float(peak),3),clipSamples=int(sum(abs(y)>=.999)),sha256=hashlib.sha256(p.read_bytes()).hexdigest())
corrections={'export':'/ɪkˈspɔːrt/','trust':'/trʌst/','but':'/bʌt/','have to':'/ˈhæf tə/','disused':'/dɪsˈjuːst/','particular':'/pɚˈtɪkjəlɚ/','international':'/ˌɪntɚˈnæʃənəl/','entertainment':'/ˌentɚˈteɪnmənt/','fitness':'/ˈfɪtnəs/','reserve':'/rɪˈzɝːv/','transfer':'/trænsˈfɝː/','produce':'/prəˈduːs/','expertise':'/ˌekspɚˈtiːz/'}
uk={'export':'/ɪkˈspɔːt/','reserve':'/rɪˈzɜːv/','fitness':'/ˈfɪtnəs/','transfer':'/trænsˈfɜː/','produce':'/prəˈdjuːs/','accommodation':'/əˌkɒməˈdeɪʃən/','expertise':'/ˌekspəˈtiːz/','vegetation':'/ˌvedʒɪˈteɪʃən/','international':'/ˌɪntəˈnæʃənəl/'}
for w in doc['coreVocabulary']:
 t=w['term'];id=w['id']
 if t in corrections:w['ipaUs']=corrections[t]
 if t in uk:w['ipaUk']=uk[t]
 a=w['audio']={'preferredAccent':'en-US','assets':{}}
 for accent,code in [('us','en-US'),('uk','en-GB'),('au','en-AU')]:
  name=accent+'-'+id
  path=folder/(name+'.mp3')
  src=Path('tmp/legal')/(name+'.orig')
  if name=='us-core-021':src=Path("tmp/fitness-wiki.mp3")
  if accent=='au' and not src.exists():continue
  human=src.exists() and name not in ['us-core-011','us-core-001']
  voice='af_sarah' if accent=='us' else 'bf_emma'
  fixes={i:"af_heart" for i in [25,34,50,92,94,103,114,116,152,170,172,177,5,12,32,48,113,174]}
  fixes.update({55:"af_sarah",129:"af_sarah",137:"af_kore",141:"af_sarah",155:"af_sarah",171:"af_sarah",176:"af_sarah",104:"af_kore"})
  if accent=='us' and w['originalNumber'] in fixes:
   voice=fixes[w['originalNumber']]
   human=False
   shutil.copyfile(Path("tmp/fix")/(voice+str(w["originalNumber"])+".mp3"),path)
   meta=dict(source='https://huggingface.co/hexgrad/Kokoro-82M',lic='Apache-2.0',model='Kokoro v1.0 int8',input={'risky':'ɹˈɪski','cheap':'ʧˈip','poor':'pˈʊɹ'}.get(t,phones(t,accent)))
  elif accent=="uk" and w["originalNumber"] in [5,6,9,12,16,23,25,31,44,45,47,66,67,69,71,73,76,77,78,79,80,82,87,88,92,93,97,100,101,109,114,117,118,121,122,123,127,129,130,131,136,137,138,139,140,141,147,150,152,154,157,158,159,166,169,171,176,178]:
   i=w["originalNumber"]
   voice="bm_george" if i in [6,12,25,31,47,67,79,82,92,100,129,137,152,157] else "bf_isabella" if i in [9,69,114,147] else "bf_alice" if i in [44,45,71,73,76,78,87,88,93,121,122,123,130,131,136,138,139,140,150,166,169,171,178] else "bf_emma"
   shutil.copyfile(Path("tmp/fix")/(voice+str(i)+".mp3"),path)
   meta=dict(source='https://huggingface.co/hexgrad/Kokoro-82M',lic='Apache-2.0',model='Kokoro v1.0 int8',input={'affect':'əfˈɛkt','risky':'ɹˈɪski','cheap':'ʧˈiːp','youth':'jˈuːθ'}.get(t,phones(t,accent)))
  elif human:
   meta=json.loads((Path('tmp/legal')/(name+'.json')).read_text())
   voice=meta['author']
   y,s=sf.read(src,always_2d=True)
   y=np.interp(np.arange(0,len(y),s/24000),np.arange(len(y)),y.mean(1))
   save(path,y)
  else:
   source=Path('tmp/rendered' if accent=='us' else 'tmp/ukfix')/(name+'.mp3')
   if name=='uk-core-054':source=Path('tmp/expert0.mp3')
   shutil.copyfile(source,path)
   if accent=='uk':
    y,s=sf.read(path)
    frames=y[:len(y)//240*240].reshape(-1,240)
    levels=np.sqrt((frames**2).mean(axis=1))
    active=np.where(levels>max(levels)*.014)[0]
    gaps=np.where(np.diff(active)>14)[0]
    if len(gaps) and active[-1]-active[gaps[-1]+1]<12:
     save(path,y[:(active[gaps[-1]]+7)*240])
   meta=dict(source='https://huggingface.co/hexgrad/Kokoro-82M',lic='Apache-2.0',model='Kokoro v1.0 int8',input=phones(t,accent))
  asset=dict(path='audio/v11/'+path.name,label=accent.upper(),voice=voice,kind='recording' if human else 'packaged-neural')
  a['assets'][code]=asset
  records.append(dict(id=id,term=t,pos=w['partOfSpeechRaw'],ipa=w.get(dict(us='ipaUs',uk='ipaUk',au='ipaAu')[accent]),accent=code,version=11,review='Needs Review',**asset,**meta,**check(path)))
 if t=='reserve':
  y,s=sf.read('tmp/legal/us-core-001.orig',always_2d=True)
  save(Path('tmp/clean.mp3'),clean(np.interp(np.arange(0,len(y),s/24000),np.arange(len(y)),y.mean(1))))
print('review',[(r['term'],r['accent'],r['spanMs'],r['gapMs'],r['peak']) for r in records if r['gapMs']>190 or r['peak']>=.999 or r['spanMs']>1600])
print('counts',len(records),sum(r['kind']=='recording' for r in records))
dump("public/audio/ATTRIBUTIONS.json",records)
dump("src/data/vocabulary.json",doc)
bank={}
for p in Path('tmp/rendered').glob('us-*.mp3'):
 if 'core-' in p.name:continue
 key=p.stem[3:].replace('_',' ')
 if key in [w['term'] for w in doc['coreVocabulary']]:continue
 shutil.copyfile(p,folder/p.name)
 q=Path("tmp/ukfix")/p.name.replace("us-","uk-")
 if not q.exists():q=q.with_name('uk-'+dict(color='colour',favorite='favourite',behavior='behaviour',theater='theatre').get(key,key)+'.mp3')
 if q.exists():shutil.copyfile(q,folder/p.name.replace('us-','uk-'))
 bank[key]=q.exists()
dump("src/data/voiceBank.json",bank)
for t in ("harbour","harbor"):save(folder/("us-"+t+".mp3"),v["render"]("hˈɑɹbəɹ","af_heart"))
