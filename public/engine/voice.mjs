// Neural synthesis happens in this worker. Only the same immutable model is downloaded for every user.
import * as ort from "./ort.wasm.min.mjs";
ort.env.wasm.numThreads=1;
ort.env.wasm.wasmPaths=new URL("./",import.meta.url).href;
const engine=new URL("./",import.meta.url);
const modelURL="https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/onnx/model_quantized.onnx";
const get=async path=>{
 const r=await fetch(new URL(path,engine));
 if(!r.ok)throw Error("Resource unavailable");
 return r;
};
async function model(){
 const cache=await caches.open("lab-speech-v11");
 const hit=await cache.match(modelURL);
 const buf=await (hit||await get(modelURL)).arrayBuffer();
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",buf)),v=>v.toString(16).padStart(2,"0")).join("");
 if(hash!=="fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478")throw Error("Model mismatch");
 if(!hit)await cache.put(modelURL,new Response(buf));
 return ort.InferenceSession.create(buf,{executionProviders:["wasm"]});
}
let session,dict,styles=[];
function wav(y){
 let peak=0,first=y.length,last=0;
 for(let i=0;i<y.length;i++){
  const val=Math.abs(y[i]);
  peak=Math.max(peak,val);
  if(val>.003){first=Math.min(first,i);last=i}
 }
 if(!(peak>.02&&last-first>3000&&last-first<240000))throw Error("Check audio");
 const pcm=y.slice(Math.max(0,first-480),last+2400);
 const n=pcm.length+14400;
 const b=new ArrayBuffer(n*2+44),v=new DataView(b);
 const chars=(i,s)=>[...s].forEach((c,j)=>v.setUint8(i+j,c.charCodeAt(0)));
 chars(0,"RIFF");v.setUint32(4,n*2+36,true);chars(8,"WAVEfmt ");v.setUint32(16,16,true);
 v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,24000,true);
 v.setUint32(28,48000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);
 chars(36,"data");v.setUint32(40,n*2,true);
 pcm.forEach((x,i)=>v.setInt16(24044+2*i,x/peak*27000,true));
 return new Blob([b],{type:"audio/wav"});
}
self.onmessage=async({data:{terms,uk}})=>{
 try {
  dict??=await new Response((await get("phones.bin")).body.pipeThrough(new DecompressionStream("gzip"))).json();
  const [vocab,lex]=dict;
  const lookup=term=>Object.hasOwn(lex,term)&&lex[term][uk];
  let phones=terms.map(lookup).find(Boolean);
  if(!phones){
   const parts=terms[0].split(/[ -]/).map(lookup);
   if(!parts.every(Boolean))throw Error("No pronunciation");
   phones=parts.join(" ");
  }
  const ids=[...(phones+(uk?"":" ."))].map(c=>vocab[c]);
  if(ids.length>=130||ids.some(x=>!Number.isInteger(x)))throw Error("No pronunciation");
  styles[uk]??=new Float32Array(await (await get((uk?"bf_emma":"af_sarah")+".bin")).arrayBuffer());
  session??=await model();
  const input_ids=new ort.Tensor("int64",BigInt64Array.from([0,...ids,0],BigInt),[1,ids.length+2]);
  const style=new ort.Tensor("float32",styles[uk].slice(ids.length*256,(ids.length+1)*256),[1,256]);
  const speed=new ort.Tensor("float32",Float32Array.of(1),[1]);
  const result=await session.run({input_ids,style,speed});
  self.postMessage({blob:wav(result[session.outputNames[0]].data)});
 }catch(e){self.postMessage({error:String(e)})}
};
