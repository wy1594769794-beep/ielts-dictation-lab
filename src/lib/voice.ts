import bank from "../data/voiceBank.json";
import {identity,variants} from "./identity";
import type {WordAudio} from "./audio";
const voices=new Map<string,string>();
const known=(key:string)=>variants(key).find(k=>Object.hasOwn(bank,k));
const id=(term:string,uk:number)=>"speech-v11/"+uk+"/"+encodeURIComponent(identity(term));
export function voiceFor(term:string) {
 const key=known(term);
 const audio:WordAudio={preferredAccent:"en-US",assets:{}};
 for(const uk of [0,1]){
  const label=uk?"UK":"US";
  const path=key && (!uk || bank[key as keyof typeof bank]) ?
    "audio/v11/"+label.toLowerCase()+"-"+key.replaceAll(" ","_")+".mp3":voices.get(id(term,uk));
  if(path)audio.assets[uk?"en-GB":"en-US"]={label,path,kind:"packaged-neural",voice:uk?"bf_emma":"af_sarah"};
 }
 return audio;
}
let worker:Worker|undefined;
let tail=Promise.resolve();
let idle=0;
export function makeVoice(term:string,uk=0){
 const job=tail.then(async()=>{
  const key=id(term,uk);
  if(known(term)||voices.has(key))return;
  const cache=await caches.open("lab-speech-v11");
  const hit=await cache.match(key);
  let blob=await hit?.blob();
  if(!blob){
    window.clearTimeout(idle);
    worker??=new Worker(import.meta.env.BASE_URL+"engine/voice.mjs",{type:"module"});
    try {
      blob=await new Promise<Blob>((resolve,reject)=>{
        const timer=window.setTimeout(()=>{worker?.terminate();worker=undefined;reject(Error("Audio Pending"))},150000);
        worker!.onmessage=e=>{clearTimeout(timer);e.data.blob?resolve(e.data.blob):reject(Error(e.data.error))};
        worker!.onerror=()=>{clearTimeout(timer);worker?.terminate();worker=undefined;reject(Error("Audio Pending"))};
        worker!.postMessage({terms:variants(term),uk});
      });
    } finally {idle=window.setTimeout(()=>{worker?.terminate();worker=undefined},45000)}
    await cache.put(key,new Response(blob));
  }
  voices.set(key,URL.createObjectURL(blob));
 });
 tail=job.catch(()=>{});
 return job;
}
