import {useState,useEffect,useRef} from "react";
import {X,FileUp,Star} from "lucide-react";
import type {useLabState} from "../lib/useLabState";
import {fileTypes,readFiles} from "../lib/documents";
import {extract,enrich,fold,type ImportRow} from "../lib/importer";
import {identity,coreByKey,referenceTerms,variants} from "../lib/identity";
import type {PersonalWord} from "../lib/db";
import {completeWord} from "../lib/personal";
type Lab=ReturnType<typeof useLabState>;
type Props={lab:Lab; close:()=>void; done:(message:string)=>void;files:File[]};
const fields={partOfSpeech:"词性",ipa:"IPA",chineseDefinition:"中文释义",englishDefinition:"English definition",notes:"个人备注"};
export function Fields({row,patch}:{row:Partial<PersonalWord>;patch:(r:Partial<PersonalWord>)=>void}){
 return <div className="field-grid">{(Object.keys(fields) as (keyof typeof fields)[]).map(k=><label key={k}>{fields[k]}<textarea rows={2} className="text-input" value={row[k]||""} placeholder="待补充" onChange={e=>patch({[k]:e.target.value})}/></label>)}</div>
}
export function ImportPanel({lab,close,done,files}:Props){
 const [mode,select]=useState("Manual"),[input,type]=useState("");
 const [rows,set]=useState<ImportRow[]>([]),[busy,wait]=useState(""),[error,show]=useState("");
 const [detected,count]=useState(0);
 const file=useRef<HTMLInputElement>(null),gallery=useRef<HTMLInputElement>(null);
 const launched=useRef(false);
 const [page,turn]=useState(0);
 const size=40;
 const offset=Math.min(page,Math.max(0,Math.ceil(rows.length/size)-1))*size;
 const jump=(next:number)=>{turn(next);document.querySelector(".import-panel")?.scrollTo(0,0)};
 const existing=(term:string)=>coreByKey.get(identity(term))??lab.personalWords.find(w=>identity(w.term)===identity(term));
 const build=async(job:()=>Promise<ImportRow[]>)=>{
  show("");wait("正在整理词汇…");
  try{
   const values=await job();
   if(!values.length)throw Error("没有识别到英文词汇，请检查内容或手动补充。");
   count(values.length);wait("正在查询词典…");set(await enrich(values));turn(0);
  }catch(e){show(String(e))}finally{wait("")}
 };
 const filesIn=(items:File[])=>{
   if(items.length&&!busy&&!rows.length)void build(()=>readFiles(items,wait,show))
 };
 useEffect(()=>{
  if(files.length&&!launched.current){launched.current=true;filesIn(files)}
 },[files]);
 useEffect(()=>{
  const paste=(e:ClipboardEvent)=>{const items=Array.from(e.clipboardData?.files??[]);if(items.length){e.preventDefault();filesIn(items)}};
  const drop=(e:DragEvent)=>{e.preventDefault();filesIn(Array.from(e.dataTransfer?.files??[]))};
  window.addEventListener("paste",paste);window.addEventListener("drop",drop);
  return ()=>{window.removeEventListener("paste",paste);window.removeEventListener("drop",drop)};
 });
 const patch=(idx:number,changes:Partial<ImportRow>)=>set(r=>r.map((v,i)=>idx===i?{...v,...changes}:v));
 const submit=async(reliable=false)=>{
  show("");wait("正在保存…");
  let added=0,updated=0,training=0;
  try{
   const chosen=rows.filter(r=>r.term.trim()&&(reliable?!r.needs:r.selected));
   const merged=fold(chosen);
   if(!merged.length)throw Error("请先勾选需要导入的词。");
   for(const row of merged){
    if(row.term.trim().length>110||!/^[a-z][a-z ’'-]*$/i.test(row.term.trim()))throw Error("请核对拼写 · "+row.term);
   }
   for(const row of merged){
    const result=await lab.addPersonalWord(row.term.trim(),row);
    if(row.star&&!lab.favoriteIds.has(result.id))await lab.setFavorite(result.id,true);
    if(result.status==="added")added++;
    if(result.status==="updated" || (result.status==="skipped"&&row.star&&!lab.favoriteIds.has(result.id)))updated++;
    if(result.ready)training++;
   }
   void lab.synchronize();
   done("Detected "+detected+" · Added "+added+" · Duplicates Skipped "+(chosen.length-added-updated)+" · Existing Words Updated "+updated+" · Added to Training "+training+" · Needs Review "+rows.filter(r=>r.needs&&(!r.selected||reliable)).length);
  }catch(e){show(String(e))}finally{wait("")}
 };
 const seen=new Set(rows.slice(0,offset).map(r=>identity(r.term)));
 return <div className="previous-overlay"><section role="dialog" aria-label="Add Words" className="previous-card card import-panel stack">
 <div className="card-title-row"><h2>{rows.length?"Import Preview":"Add Words"}</h2><button className="icon-button" disabled={!!busy} onClick={close} aria-label="Close"><X size={18}/></button></div>
 {(busy||error)&&<p role="status" className="notice">{busy||error}</p>}
 {!rows.length?<><div className="import-modes">{[["Manual","手动输入"],["Paste","批量粘贴"]].map(([m,label])=><button key={m} aria-pressed={mode===m} onClick={()=>select(m)}>{label}</button>)}</div>
 <textarea className="textarea-input" aria-label="Words to add" placeholder={mode==="Manual"?"输入单词或短语，例如 in advance":"pollution\\nrelative (adj+n)\\nimage 形象 🌟"} value={input} onChange={e=>type(e.target.value)}/>
 <button className="primary-button" disabled={!!busy||!input.trim()} onClick={()=>void build(async()=>extract(input,mode))}>Preview</button>
 <input ref={file} aria-label="导入文档" type="file" accept={fileTypes} multiple hidden onChange={e=>{filesIn(Array.from(e.target.files??[]));e.target.value=""}}/>
 <input ref={gallery} aria-label="从相册选图" type="file" accept="image/*" multiple hidden onChange={e=>{filesIn(Array.from(e.target.files??[]));e.target.value=""}}/>
 <div className="drop-zone">
 <FileUp aria-hidden="true"/>
 <strong>拖入文件，或粘贴截图</strong>
 <span>PDF（含扫描件）、Word、图片、TXT、CSV、JSON</span>
 <div className="row-wrap"><button className="secondary-button" disabled={!!busy} onClick={()=>file.current?.click()}>选择文件</button><button className="secondary-button" disabled={!!busy} onClick={()=>gallery.current?.click()}>从相册选择</button></div>
 </div>
 <p className="card-kicker">文件仅在本机识别。核对预览并确认后才会加入词库。未预制的词首次生成语音需下载约 92 MB 模型。</p>
 </>:<>
 <div className="row-wrap"><button className="secondary-button" onClick={()=>set(rows.map(r=>({...r,selected:true})))}>全选</button><button className="ghost-button" onClick={()=>set(rows.map(r=>({...r,selected:false})))}>取消全选</button>
 <span>{rows.filter(r=>r.selected).length} / {rows.length} 已选</span></div>
 {rows.length>size&&<div className="row-wrap"><button className="secondary-button" disabled={!offset} onClick={()=>jump(offset/size-1)}>上一页</button>{offset/size+1} / {Math.ceil(rows.length/size)}<button className="secondary-button" disabled={offset+size>=rows.length} onClick={()=>jump(offset/size+1)}>下一页</button></div>}
 {rows.slice(offset,offset+size).map((r,index)=>{
 const i=offset+index;
 const key=identity(r.term),prior=existing(r.term),duplicate=seen.has(key);seen.add(key);
 return <article className="preview-item stack" key={i}>
 <small>{r.raw} {r.confidence!=null&&" · OCR "+Math.round(r.confidence)+"%"}</small>
 <div className="row-wrap"><input aria-label={"选择 "+r.term} type="checkbox" checked={!!r.selected} onChange={e=>patch(i,{selected:e.target.checked})}/>
 <input className="text-input term-edit" aria-label="词汇" value={r.term} onChange={e=>patch(i,{term:e.target.value,needs:true,selected:false,warning:"修改后请核对词义并勾选",ipa:null,chineseDefinition:null,englishDefinition:null})} onBlur={async e=>{const value=e.target.value.trim();if(value!==r.term||!r.ipa&&!prior){const d=await completeWord(value);patch(i,{...d,partOfSpeech:r.partOfSpeech||d.partOfSpeech})}}}/>
 <button className="icon-button" aria-label="重点词" onClick={()=>patch(i,{star:!r.star})}><Star size={17} fill={r.star?"#f2bf40":"none"}/></button>
 <button className="icon-button" aria-label="删除" onClick={()=>set(rows.filter((_,j)=>j!==i))}><X size={16}/></button></div>
 <div className="card-kicker">{r.needs?"Needs Review · "+(r.warning||"请核对后勾选"):"Ready"} · {duplicate?"批次内重复":prior?"已在词库":referenceTerms.has(key)?"参考词转个人词":"新词"} {variants(key).length>1&&variants(key).join(" / ")}</div>
 {prior&&lab.masteredIds.has(prior.id)&&<button className="secondary-button" onClick={()=>void lab.restoreWord(prior.id)}>Already Mastered · Restore to Training?</button>}
 <details><summary>{[r.partOfSpeech,r.notes,r.chineseDefinition?.slice(0,55),r.related?.join(" · ")].filter(Boolean).join(" · ")||"释义和备注"} · 编辑</summary><Fields row={r} patch={v=>patch(i,v)}/></details></article>
 })}
 <button className="ghost-button" onClick={()=>{set([...rows,{raw:"手动补充",term:"",source:"Manual",needs:true}]);count(detected+1);turn(Math.floor(rows.length/size))}}>+ 补充遗漏词</button>
 <footer className="row-wrap"><button className="secondary-button" disabled={!!busy} onClick={()=>void submit(true)}>导入全部可靠词汇</button><button className="primary-button" disabled={!!busy} onClick={()=>void submit()}>确认导入所选词</button></footer>
 </>}

 </section></div>
}
