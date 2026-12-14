import {useState,useEffect,useRef} from "react";
import {X,FileUp,Star} from "lucide-react";
import type {useLabState} from "../lib/useLabState";
import {parsePersonalWordImport} from "../lib/backup";
import {extract,enrich,fold,scan,type ImportRow} from "../lib/importer";
import {identity,coreByKey,referenceTerms,variants} from "../lib/identity";
import type {PersonalWord} from "../lib/db";
import {completeWord} from "../lib/personal";
type Lab=ReturnType<typeof useLabState>;
type Props={lab:Lab; close:()=>void; done:(message:string)=>void;initial?:ImportRow[]};
const fields={partOfSpeech:"词性",ipa:"IPA",chineseDefinition:"中文释义",englishDefinition:"English definition",notes:"个人备注"};
export function Fields({row,patch}:{row:Partial<PersonalWord>;patch:(r:Partial<PersonalWord>)=>void}){
 return <div className="field-grid">{(Object.keys(fields) as (keyof typeof fields)[]).map(k=><label key={k}>{fields[k]}<textarea rows={2} className="text-input" value={row[k]||""} placeholder="待补充" onChange={e=>patch({[k]:e.target.value})}/></label>)}</div>
}
export function ImportPanel({lab,close,done}:Props){
 const [mode,select]=useState("Manual"),[input,type]=useState("");
 const [rows,set]=useState<ImportRow[]>([]),[busy,wait]=useState(""),[error,show]=useState("");
 const [detected,count]=useState(0);
 const file=useRef<HTMLInputElement>(null);
 const existing=(term:string)=>coreByKey.get(identity(term))??lab.personalWords.find(w=>identity(w.term)===identity(term));
 const build=async(job:()=>Promise<ImportRow[]>)=>{
  show("");wait("正在整理词汇…");
  try{
   const values=await job();
   if(!values.length)throw Error("没有识别到英文词汇，请检查内容或手动补充。");
   count(values.length);set(await enrich(values));
  }catch(e){show(String(e))}finally{wait("")}
 };
 const images=(files:File[])=>{if(files.length&&!busy)void build(()=>scan(files,wait))};
 useEffect(()=>{
  const paste=(e:ClipboardEvent)=>{const files=Array.from(e.clipboardData?.files??[]).filter(f=>f.type.startsWith("image/"));if(files.length){e.preventDefault();images(files)}};
  window.addEventListener("paste",paste);return ()=>window.removeEventListener("paste",paste);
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
 const seen=new Set<string>();
 return <div className="previous-overlay"><section role="dialog" aria-label="Add Words" className="previous-card card import-panel stack">
 <div className="card-title-row"><h2>{rows.length?"Import Preview":"Add Words"}</h2><button className="icon-button" disabled={!!busy} onClick={close} aria-label="Close"><X size={18}/></button></div>
 <p className="card-kicker">截图仅在本机识别。未预制的词首次需要下载约 92 MB 语音模型，准备好后自动加入训练。</p>
 {!rows.length?<><div className="row-wrap">{[["Manual","Add Manually"],["Paste","Paste Word List"],["Image","Import from Image"]].map(([m,label])=><button key={m} className={mode===m?"primary-button":"secondary-button"} onClick={()=>select(m)}>{label}</button>)}</div>
 {mode!=="Image"?<><textarea className="textarea-input" aria-label="Words to add" placeholder={mode==="Manual"?"Enter a word or phrase":"pollution\nrelative (adj+n)\nimage 形象 🌟"} value={input} onChange={e=>type(e.target.value)}/>
 <button className="primary-button" disabled={!!busy||!input.trim()} onClick={()=>void build(async()=>extract(input,mode))}>Preview</button></>:<>
 <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={e=>{images(Array.from(e.target.files??[]));e.target.value=""}}/>
 <button className="drop-zone" disabled={!!busy} onClick={()=>file.current?.click()} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();images(Array.from(e.dataTransfer.files))}}><FileUp/> 选择相册截图、拖入或粘贴图片<br/>PNG · JPG · JPEG · 可多选</button></>}
 <label className="ghost-button">Import CSV / JSON<input hidden type="file" accept=".csv,.json" onChange={e=>{const f=e.target.files?.[0];if(f)void build(async()=>parsePersonalWordImport(await f.text(),f.name.endsWith(".json")?"json":"csv",true).map(r=>({...r,raw:r.term,source:"File"})))}}/></label>
 </>:<>
 <div className="row-wrap"><button className="secondary-button" onClick={()=>set(rows.map(r=>({...r,selected:true})))}>全选</button><button className="ghost-button" onClick={()=>set(rows.map(r=>({...r,selected:false})))}>取消全选</button>
 <span>{rows.filter(r=>r.selected).length} / {rows.length} 已选</span></div>
 {rows.map((r,i)=>{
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
 <button className="ghost-button" onClick={()=>{set([...rows,{raw:"手动补充",term:"",source:"Manual",needs:true}]);count(detected+1)}}>+ 补充遗漏词</button>
 <footer className="row-wrap"><button className="secondary-button" disabled={!!busy} onClick={()=>void submit(true)}>导入全部可靠词汇</button><button className="primary-button" disabled={!!busy} onClick={()=>void submit()}>确认导入所选词</button></footer>
 </>}
 {(busy||error)&&<p role="status" className="notice">{busy||error}</p>}
 </section></div>
}
