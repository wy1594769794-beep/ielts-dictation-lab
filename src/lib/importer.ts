import { completeWord } from "./personal";
import {identity,coreByKey,referenceTerms,unique,combine} from "./identity";
import type {PersonalWord} from "./db";
import bank from "../data/voiceBank.json";
export type ImportRow = Partial<PersonalWord> & {term:string;raw:string;star?:boolean;confidence?:number;needs?:boolean;selected?:boolean;warning?:string};
const labels:Record<string,string>={adj:"adjective",n:"noun",v:"verb",adv:"adverb",prep:"preposition",vt:"transitive verb",vi:"intransitive verb"};
const phrases=new Set([...coreByKey.keys(),...referenceTerms.keys(),...Object.keys(bank)].filter(t=>t.includes(" ")));
export function extract(text:string,source="Paste",confidence?:number):ImportRow[]{
 const output:ImportRow[]=[];
 for(const raw of text.normalize("NFKC").split(/\r?\n/).map(s=>s.trim()).filter(Boolean)){
  if(source==="Image"&&/^(?:notes?|edit|back|cancel|done|today|yesterday|search|icloud|all icloud|folders|new note|select|share|untitled|delete|[0-9: ]+(?:am|pm)|.*\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d+\b.*)$/i.test(raw))continue;
  const parts=raw.split(/\s*(?:=|→|↔|—|–)\s*|\s+-\s+|[,;、|\t]+|\s{3,}/);
  const group:ImportRow[]=[];
  for(const part of parts){
   const pos:string[]=[];
   const note=part.match(/[\u3400-\u9fff][\u3400-\u9fff ，、。]*/g)?.join(" ").trim();
   const clean=part.replace(/\b(adj|adv|n|vt|vi|v|prep)\b\.?/gi,(_,v)=>{pos.push(labels[v.toLowerCase()]);return " "});
   const tokens=clean.match(/[a-z]+(?:['’\-][a-z]+)*/ig)??[];
   const split:string[]=[];
   for(let i=0;i<tokens.length;){
    let n=source==="Manual"?tokens.length-i:Math.min(tokens.length-i,7);
    while(n>1 && source!=="Manual" && !phrases.has(identity(tokens.slice(i,i+n).join(" "))) &&
      !/^(in|on|from|to|for|out|take|look|at|by|with|as|of|go|make|come|get|put|up|be|have)\b/i.test(tokens[i]) &&
      !/^(as|on|in|out|to|of|for|up|with|about|from|by|off)$/i.test(tokens[i+1]))n--;
    split.push(tokens.slice(i,i+n).join(" "));i+=n;
   }
   for(const term of split){
    const needs=term.length>110||tokens.length>7||(confidence??100)<80||/[a-z][0-9]|[0-9][a-z]|\?|…|�|□|\.{2,}|[_#]/i.test(part)||source==="Image"&&term.length===1;
    group.push({term,raw,source,star:/[★⭐🌟*☆]/u.test(part),confidence,needs,
      notes:note,partOfSpeech:unique(pos).join(" / ")||undefined});
   }
  }
  if(/=|→|↔|—|–|\s+-\s+/.test(raw))for(const row of group)row.related=unique(group.filter(o=>o!==row).map(o=>o.term));
  output.push(...group);
 }
 return output;
}
export async function enrich(rows:ImportRow[]){
 const candidates:ImportRow[]=[];
 for(const row of rows){
  const core=coreByKey.get(identity(row.term));
  const info=core ? row : await completeWord(row.term,row);
  const warning=!core&&!info.chineseDefinition&&!info.englishDefinition?"词典未收录，核对拼写":"";
  const needs=!!row.needs||!!warning;
  candidates.push({...row,...info,needs,warning,selected:!needs});
 }
 return candidates;
}
export function fold(rows:ImportRow[]){
 const m=new Map<string,ImportRow>();
 for(const r of rows){
  const key=identity(r.term);
  const prior=m.get(key);
  if(!prior){m.set(key,{...r});continue}
  for(const k of ["notes","partOfSpeech","englishDefinition","chineseDefinition"] as const)prior[k]=combine(prior[k],r[k]);
  prior.related=unique([...(prior.related??[]),...(r.related??[])]);
  prior.star||=r.star;
  prior.raw=combine(prior.raw,r.raw)??prior.raw;
 }
 return [...m.values()];
}
interface Line {bbox?:{x0:number;y0:number;x1:number;y1:number};text:string;confidence:number;words?:{confidence:number}[]}
interface WorkerAPI {
 setParameters(p:Record<string,string>):Promise<void>;
 recognize(image:HTMLCanvasElement,p:object,o:object):Promise<{data:{blocks?:{paragraphs:{lines:Line[]}[]}[];text:string;confidence:number}}>;
 terminate():Promise<unknown>;
}
interface OCR {createWorker:(langs:string[],oem:number,opt:object)=>Promise<WorkerAPI>}
export async function scan(files:File[],status:(value:string)=>void){
 const base=new URL(import.meta.env.BASE_URL+"engine/",document.baseURI).href;
 const host=window as Window & {Tesseract?:OCR};
 if(!host.Tesseract)await new Promise<void>((resolve,reject)=>{
  const script=document.createElement("script");script.src=base+"tesseract.min.js";
  script.onload=()=>resolve();script.onerror=()=>reject(Error("OCR 加载失败"));document.head.appendChild(script);
 });
 const worker=await host.Tesseract!.createWorker(["eng","chi_sim"],1,{langPath:base.slice(0,-1),workerPath:base+"worker.min.js",corePath:base+"tesseract-core-lstm.wasm.js",workerBlobURL:false});
 const rows:ImportRow[]=[];
 try{
  await worker.setParameters({tessedit_pageseg_mode:"6",preserve_interword_spaces:"1"});
  for(const [i,file] of files.entries()){
   status("正在识别 "+(i+1)+" / "+files.length);
   const img=new Image(),url=URL.createObjectURL(file);
   try{
    img.src=url;await img.decode();
    const canvas=document.createElement("canvas");
    const scale=Math.min(2,1800/img.width,3900/img.height);
    canvas.width=img.width*scale;canvas.height=img.height*scale;
    const ctx=canvas.getContext("2d")!;
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const {data}=await worker.recognize(canvas,{},{blocks:true,text:true});
    const lines=data.blocks?.flatMap(b=>b.paragraphs.flatMap(p=>p.lines))??[];
    if(!lines.length)rows.push(...extract(data.text,"Image",data.confidence));
    for(const l of lines){
     const confidence=Math.min(l.confidence,...(l.words??[]).map(w=>w.confidence));
     let line=l.text;
     if(l.bbox){
       const {x0,y0,x1,y1}=l.bbox;
       const w=x1-x0,h=y1-y0;
       if(w>2*h && h>12){
         const px=ctx.getImageData(x1-h,y0,h,h).data;
         let gold=0;
         for(let j=0;j<px.length;j+=4)if(px[j]>190 && px[j+1]>125 && px[j+2]<115)gold++;
         // In bilingual notes OCR can read a solid five-point star as 太.
         const rowWidth=(frac:number)=>{
           let n=0;
           for(let j=0;j<h;j++){
             const k=(Math.floor(h*frac)*h+j)*4;
             if(px[k]+px[k+1]+px[k+2]<350)n++;
           }
           return n/h;
         };
         const solid=Math.max(...Array.from({length:28},(_,i)=>rowWidth(.28+i/100)))>.59 && rowWidth(.14)<.38 && rowWidth(.91)<.55;
         const star=gold>h*h*.08||solid&&/\p{Script=Han}\s+太\s*$/u.test(line)&&confidence<80;
         if(star)line=line.replace(/\s+太\s*$/u,"")+" ★";
       }
     }
     rows.push(...extract(line,"Image",confidence));
    }
    canvas.width=0;
   }finally{URL.revokeObjectURL(url)}
  }
 }finally{await worker.terminate()}
 return rows;
}
