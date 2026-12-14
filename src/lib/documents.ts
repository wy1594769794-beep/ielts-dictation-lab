import {extract,scan,type ImportRow} from "./importer";
import {parsePersonalWordImport} from "./backup";

type Status=(message:string)=>void;
const readers=new Map<string,Promise<void>>();
const path=(file:string)=>new URL(import.meta.env.BASE_URL+"readers/"+file,document.baseURI).href;
function loadScript(file:string){
 if(!readers.has(file))readers.set(file,new Promise((ok,fail)=>{
  const script=document.createElement("script");
  script.src=path(file);script.onload=()=>ok();
  script.onerror=()=>{readers.delete(file);fail(Error("文档组件加载失败，请联网后重试。"))};
  document.head.append(script);
 }));
 return readers.get(file)!;
}
export function decodeText(bytes:Uint8Array){
 const encoding=bytes[0]===255&&bytes[1]===254?"utf-16le":bytes[0]===254&&bytes[1]===255?"utf-16be":"utf-8";
 try{return new TextDecoder(encoding,{fatal:true}).decode(bytes)}
 catch{return new TextDecoder("gb18030").decode(bytes)}
}

export function wordXml(xml:string){
 const doc=new DOMParser().parseFromString(xml,"application/xml");
 if(doc.querySelector("parsererror"))throw Error("Word 文档格式有误");
 return Array.from(doc.getElementsByTagNameNS("*","p"),p=>
  Array.from(p.getElementsByTagNameNS("*","*"),el=>
    el.localName==="t"?el.textContent:el.localName==="tab"?"\t":/^(br|cr)$/.test(el.localName)?"\n":""
  ).join("")).join("\n");
}
type Zip={unzipSync:(bytes:Uint8Array,options:{filter:(v:{name:string;originalSize:number})=>boolean})=>Record<string,Uint8Array>};
async function docx(bytes:Uint8Array,status:Status){
 await loadScript("fflate.js");
 const zip=(window as unknown as {fflate:Zip}).fflate;
 let size=0;
 const files=zip.unzipSync(bytes,{filter:f=>{
  if(!/^word\/(document\.xml|media\/[^/]+\.(?:png|jpe?g|webp))$/i.test(f.name))return false;
  size+=f.originalSize;
  if(size>64*1024*1024)throw Error("文档展开后过大，请分成较小的文件。");
  return true;
 }});
 if(!files["word/document.xml"])throw Error("未找到 Word 正文，请另存为 DOCX。");
 const rows=extract(wordXml(decodeText(files["word/document.xml"])),"Word");
 const images=Object.entries(files).filter(([key])=>key.startsWith("word/media/"))
  .map(([name,data])=>new File([new Uint8Array(data)],name,{type:"image/"+name.split(".").pop()!.replace(/^jpg$/i,"jpeg")}));
 if(images.length)rows.push(...await scan(images,status));
 return rows;
}

type Cfb={read:(data:Uint8Array,options:object)=>unknown;find:(f:unknown,n:string)=>{content:Uint8Array}|null};
// Word 97–2003 text is stored as mixed-encoding pieces in the CLX table.
async function doc(bytes:Uint8Array){
 await loadScript("cfb.min.js");
 const cfb=(window as unknown as {CFB:Cfb}).CFB;
 const file=cfb.read(bytes,{type:"array"});
 const stream=(n:string)=>new Uint8Array(cfb.find(file,n)?.content??[]);
 const word=stream("WordDocument"),fib=new DataView(word.buffer);
 const fail=()=>Error("此 DOC 已加密或格式不支持，请另存为 DOCX 后选择。");
 if(word.length<426||fib.getUint16(0,true)!==0xa5ec||(fib.getUint16(10,true)&0x100))throw fail();
 const table=stream(fib.getUint16(10,true)&512?"1Table":"0Table");
 const view=new DataView(table.buffer);
 let start=fib.getUint32(418,true);
 while(table[start]===1)start+=3+view.getUint16(start+1,true);
 if(table[start]!==2)throw fail();
 const count=(view.getUint32(start+1,true)-4)/12;
 if(!Number.isInteger(count)||count<1||count>100000)throw fail();
 const max=fib.getUint32(76,true);
 start+=5;
 const pieces=[];
 for(let i=0;i<count;i++){
  const cp=view.getUint32(start+i*4,true);
  if(cp>=max)break;
  const n=Math.min(view.getUint32(start+i*4+4,true),max)-cp;
  const pos=view.getUint32(start+4*(count+1)+8*i+2,true);
  const compressed=!!(pos&0x40000000);
  const offset=(pos&0x3fffffff)/(compressed?2:1);
  const end=offset+n*(compressed?1:2);
  if(n<0||end>word.length)throw fail();
  pieces.push(new TextDecoder(compressed?"windows-1252":"utf-16le").decode(word.subarray(offset,end)));
 }
 return extract(pieces.join("").replace(/\x13[^\x14\x15]*[\x14\x15]/g,"").replace(/[\x07\x0b\x0c\r]/g,"\n"),"Word");
}

type TextItem={str:string;transform:number[];width:number;hasEOL?:boolean};
export function pdfLines(items:TextItem[]){
 let out="",y=NaN,right=NaN;
 for(const item of items){
  if(typeof item.str!=="string")continue;
  const x=item.transform[4],nextY=item.transform[5];
  if(Math.abs(y-nextY)>3)out+="\n";
  else if(x-right>18)out+="\t";
  else if(x-right>1.5)out+=" ";
  out+=item.str;
  y=nextY;right=x+item.width;
  if(item.hasEOL){out+="\n";right=NaN;y=NaN}
 }
 return out;
}
async function pdf(bytes:Uint8Array,status:Status){
 const pdfjs=await import(/* @vite-ignore */ path("pdf.min.mjs"));
 pdfjs.GlobalWorkerOptions.workerSrc=path("pdf.worker.min.mjs");
 const task=pdfjs.getDocument({data:bytes,isEvalSupported:false,useSystemFonts:true,disableFontFace:true});
 const rows:ImportRow[]=[];
 try{
  const documentFile=await task.promise;
  for(let i=1;i<=documentFile.numPages;i++){
   const page=await documentFile.getPage(i);
   const label="PDF 第 "+i+" / "+documentFile.numPages+" 页";
   status(label);
   try{
    const content=await page.getTextContent();
    const text=pdfLines(content.items);
    const typed=extract(text,"PDF");
    if(typed.length&&!/�/.test(text)){rows.push(...typed);continue}
    const original=page.getViewport({scale:1});
    const viewport=page.getViewport({scale:Math.min(2.5,1700/original.width,2450/original.height)});
    const canvas=document.createElement("canvas");
    canvas.width=viewport.width;canvas.height=viewport.height;
    await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
    const blob=await new Promise<Blob>((ok,fail)=>canvas.toBlob(b=>b?ok(b):fail(Error("页面渲染失败"))));
    canvas.width=0;
    const ocr=await scan([new File([blob],"page.png",{type:"image/png"})],()=>status(label+" · 正在识别扫描件"));
    rows.push(...ocr.map(r=>({...r,source:"PDF · OCR"})));
   }finally{page.cleanup()}
  }
  return rows;
 }catch(e){if(e instanceof Error&&e.name==="PasswordException")throw Error("请先解除 PDF 密码保护。");throw e}
 finally{await task.destroy()}
}
export const fileTypes=".pdf,.doc,.docx,.txt,.csv,.json,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/*";
export async function readFiles(files:File[],status:Status,warning:(message:string)=>void){
 const rows:ImportRow[]=[],errors:string[]=[];
 for(const [i,file] of files.entries()){
  const report=(s:string)=>status((i+1)+" / "+files.length+" · "+file.name+" · "+s);
  report("正在读取");
  const ext=file.name.toLowerCase().split(".").at(-1);
  const n=rows.length;
  try{
   if(file.type.startsWith("image/")||/^(jpeg|jpg|png|webp|bmp|heic|gif)$/i.test(ext??"")){
    rows.push(...await scan([file],report));
   }else{
    const bytes=new Uint8Array(await file.arrayBuffer());
    if(ext==="pdf"||file.type==="application/pdf")rows.push(...await pdf(bytes,report));
    else if(ext==="docx"||ext==="doc"&&bytes[0]===80)rows.push(...await docx(bytes,report));
    else if(ext==="doc")rows.push(...await doc(bytes));
    else if(ext==="txt")rows.push(...extract(decodeText(bytes),"TXT"));
    else if(ext==="json"||ext==="csv")rows.push(...parsePersonalWordImport(decodeText(bytes),ext,true).map(r=>({...r,raw:r.term,source:"File"})));
    else throw Error("请选择图片、PDF、Word 或文本词表。");
   }
   if(n===rows.length)throw Error("未识别到英文词汇。");
  }catch(e){errors.push(file.name+" · "+(e instanceof Error?e.message:"读取失败，请检查文件格式。"))}
 }
 if(errors.length&&!rows.length)throw Error(errors.join(" "));
 if(errors.length)warning(errors.join(" "));
 return rows;
}
