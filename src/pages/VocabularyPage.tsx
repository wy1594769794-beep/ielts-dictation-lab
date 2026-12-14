import { useMemo, useEffect, useState } from "react";
import { Star, Headphones, Plus, Search, Volume2, X } from "lucide-react";

import { AudioController, availableAccents } from "../lib/audio";
import {ImportPanel,Fields} from "./ImportPanel";
import {IssueButton} from "./IssueButton";
import {identity,referenceTerms,variants} from "../lib/identity";
import type {PersonalWord} from "../lib/db";
import type { CoreVocabularyEntry } from "../types";
import type { useLabState } from "../lib/useLabState";

type LabState = ReturnType<typeof useLabState>;

export function VocabularyPage({ lab }: { lab: LabState }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("core");
  const [selectedCore, setSelectedCore] = useState<CoreVocabularyEntry | null>(null);
  const [editing,edit]=useState<PersonalWord|null>(null);
  const [showAdd,setShowAdd]=useState(false);
  const [incoming,setIncoming]=useState<File[]>([]);
  const [dragging,setDragging]=useState(false);
  function start(files:File[]=[]){setIncoming(files);setShowAdd(true)}
  useEffect(()=>{
    const over=(e:DragEvent)=>{
      if(!e.dataTransfer?.types.includes("Files"))return;
      e.preventDefault();setDragging(!showAdd&&!selectedCore);
    };
    const leave=(e:DragEvent)=>{if(!e.relatedTarget)setDragging(false)};
    const drop=(e:DragEvent)=>{
      e.preventDefault();setDragging(false);
      if(!showAdd&&!selectedCore&&e.dataTransfer?.files.length)start(Array.from(e.dataTransfer.files));
    };
    window.addEventListener("dragover",over);window.addEventListener("dragleave",leave);window.addEventListener("drop",drop);
    return ()=>{window.removeEventListener("dragover",over);window.removeEventListener("dragleave",leave);window.removeEventListener("drop",drop)};
  },[showAdd,selectedCore]);
  const [message,setMessage]=useState<string|null>(null);
  const audio=useMemo(()=>new AudioController(),[]);
  useEffect(()=>()=>audio.stop(),[audio]);
  const all=[...lab.coreVocabulary,...lab.pendingEntries];
  const issues=new Set(lab.audioIssues.map(i=>i.wordId));
  const progress=new Map(lab.wordProgress.map(p=>[p.word.id,p]));
  const filteredCore=all.filter(w=>{
    const k=progress.get(w.id)?.risk.level;
    const matches=filter==="all"||w.entryType===filter||filter==="active"&&!lab.masteredIds.has(w.id)&&w.audioStatus!=="missing"||
    filter==="mastered"&&lab.masteredIds.has(w.id)||filter==="issues"&&issues.has(w.id)||filter==="pending"&&w.audioStatus==="missing"||filter===k;
    return matches && [w.term,w.chineseRaw,w.references.raw,...variants(w.term)].some(v=>v.toLowerCase().includes(query.toLowerCase().trim()));
  });
  const selected=all.find(w=>w.id===selectedCore?.id);
  const personal=lab.personalWords.find(w=>w.id===selected?.id);
  const stats=selected&&progress.get(selected.id);
  const options={all:"All Words",core:"Core Vocabulary",personal:"Personal Vocabulary",reference:"Reference Vocabulary",active:"Active words",mastered:"Mastered",critical:"Critical",high:"High Risk",unstable:"Unstable",stable:"Stable",untested:"Untested",issues:"Audio Issues",pending:"Audio Pending"};
  const saved=(msg:string)=>{setMessage(msg);setIncoming([]);setShowAdd(false);setFilter("personal");setQuery("")};
  const close=()=>{audio.stop();setSelectedCore(null);edit(null)};
  const alternate:Record<string,string>={export:"noun",transfer:"noun",produce:"noun",entrance:"verb",discount:"verb",decrease:"noun",update:"noun",transport:"verb",associate:"noun"};
  return (
    <div className="page">
      <header className="library-head">
        <div className="library-title"><div><p className="eyebrow">Vocabulary library · v13</p><h1 className="page-title">Words</h1></div>
          <a className="secondary-button" target="_blank" rel="noopener" href={import.meta.env.BASE_URL+"audio/ATTRIBUTIONS.html"}>逐词试听与授权</a>
        </div>
        <div className="word-entry">
          <button className="primary-button" onClick={()=>start()}><Plus size={18}/> Add Words</button>
          <span>手动输入、批量粘贴，或选择 PDF、Word 和图片。也可直接拖到此页。</span>
        </div>
      </header>
      {dragging&&<div className="file-hover">松开文件，识别词汇</div>}
      <section className="stats-grid" style={{ marginTop: 0, marginBottom: 16 }}>
        <article className="stat-card card"><p className="stat-value">179</p><p className="stat-label">Numbered core words</p></article>
        <article className="stat-card card"><p className="stat-value">{lab.referenceCount}</p><p className="stat-label">Deduplicated reference terms</p></article>
        <article className="stat-card card"><p className="stat-value">{lab.personalWords.length}</p><p className="stat-label">Personal words</p><small>覆盖 {lab.personalTested}/{lab.personalWords.length} · 掌握 {lab.personalMastered}/{lab.personalWords.length}</small></article>
        <article className="stat-card card"><p className="stat-value">{lab.coreVocabulary.filter(w=>!lab.masteredIds.has(w.id)).length}</p><p className="stat-label">Active training words</p></article>
      </section>

      <div className="toolbar">
        <label className="search-box"><Search size={17} /><span className="sr-only">Search vocabulary</span><input className="search-input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search term, meaning, or source reference…" /></label>
        <label><span className="sr-only">Vocabulary filter</span><select className="select-input" value={filter} onChange={(event) => setFilter(event.target.value)}>{Object.entries(options).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
      </div>
      {!!lab.pendingEntries.length&&<div className="notice row-wrap"><span>Audio Pending · {lab.pendingEntries.length} 个词等待语音，暂不计分。</span><button className="ghost-button" onClick={()=>setFilter("pending")}>查看</button><button className="ghost-button" onClick={lab.retryAudio}>重新准备</button></div>}
      {filter==="reference"&&<div className="vocab-grid">{Array.from(referenceTerms).filter(([k])=>k.includes(query.toLowerCase())).map(([key,t])=>{
       const prior=all.find(w=>identity(w.term)===key);
       return <article className="vocab-card card" key={key}><h2 className="vocab-term">{t}</h2><p className="vocab-meaning">{lab.vocabularyDocument.coreVocabulary.filter(w=>w.references.parsed.some(v=>identity(v)===key)).map(w=>w.term).join(" · ")}</p>
       <button className="secondary-button" onClick={()=>prior?setSelectedCore(prior):void lab.addPersonalWord(t,{source:"Reference"}).then(()=>{void lab.synchronize();setMessage(t+" 已加入个人词库")}).catch(e=>setMessage(String(e)))}>{prior?"查看个人词":"+ Add to personal"}</button></article>})}</div>}
      {!filteredCore.length&&filter!=="reference"&&<p className="page-subtitle">暂无匹配词汇</p>}
        <section className="vocab-grid">
          {filteredCore.map((word) => (
            <button className="vocab-card card" key={word.id} style={{ textAlign: "left" }} onClick={() => setSelectedCore(word)}>
              <span className="vocab-number">{word.audioStatus==="missing"?"Audio Pending":word.entryType==="personal" ? "个人词" : "#"+word.originalNumber+" · PDF p."+word.pdfPage}</span>
              <h2 className="vocab-term">{word.term}</h2>
              <div className="vocab-meaning">{word.partOfSpeechRaw ?? ""} {word.chineseRaw}</div>
              <div className="vocab-references">{word.entryType === "personal" ? word.ipaUs : "Reference: "+word.references.parsed.slice(0, 4).join(" · ")}{word.references.parsed.length > 4 ? " …" : ""}</div>
            </button>
          ))}
        </section>

      {showAdd&&<ImportPanel lab={lab} files={incoming} close={()=>{setShowAdd(false);setIncoming([])}} done={saved}/>}
      {selected && <div className="previous-overlay">
        <div className="previous-card card word-modal" role="dialog" aria-label={selected.term+" details"}>
         <div className="row-wrap" style={{float:"right"}}>
          <button className="icon-button" aria-label="收藏" onClick={()=>void lab.setFavorite(selected.id,!lab.favoriteIds.has(selected.id))}><Star color="#daa21d" fill={lab.favoriteIds.has(selected.id)?"#f3c341":"none"} size={19}/></button>
          <button className="icon-button" onClick={close} aria-label="Close"><X size={16}/></button></div>
          <p className="eyebrow">{selected.entryType==="personal" ? "个人词" : "Core #"+selected.originalNumber+" · PDF p."+selected.pdfPage}</p>
          <h2 className="page-title" style={{ fontSize: "1.55rem" }}>{selected.term}</h2>
          <p className="page-subtitle">{selected.partOfSpeechRaw ?? ""} {selected.chineseRaw||"待补充"}</p>
          <div className="accent-controls" style={{ justifyContent: "flex-start", margin: "14px 0" }}>
            {availableAccents(selected.audio).map(code => <button key={code} className="accent-button" onClick={() => void audio.play({ term: selected.term, accent: code as "en-US" | "en-GB" | "en-AU", audio: selected.audio }).catch(()=>setMessage("此口音暂时无法播放，请重新点按。"))}><Volume2 size={14} /> {selected.audio?.assets[code]?.label || code+" · 设备语音"}</button>)}
          </div>
          <div className="feedback-grid">
            <div className="feedback-detail"><label>音标 · IPA</label><p>{selected.ipaUs||"待补充"}</p>{selected.ipaUk && <><label>英音音标 · IPA</label><p>{selected.ipaUk}</p></>}</div>
            <div className="feedback-detail"><label>Spelling split</label><p>{selected.spellingSplit}</p></div>
          </div>
          {!selected.term.includes(" ") && <p className="dictionary-reference"><a href={`https://dictionary.cambridge.org/pronunciation/english/${encodeURIComponent(selected.term.toLowerCase())}`} target="_blank" rel="noopener noreferrer">在剑桥词典核对发音</a></p>}
          {selected.englishDefinition && <p>{selected.englishDefinition}</p>}
          <div className="notice">{selected.spellingNote}</div>
          {selected.references.raw && <div className="notice">{selected.references.raw}</div>}
          {selected.accent?.note && <div className="notice" style={{ marginTop: 10 }}><Headphones size={14} style={{ verticalAlign: "text-bottom", marginRight: 6 }} />{selected.accent.note}</div>}
          {selected.correctionNotes.map((note) => <div className="notice" style={{ marginTop: 10 }} key={note}>{note}</div>)}
          {selected.entryType==="core" && Object.hasOwn(alternate,selected.term)&&<button className="secondary-button" onClick={()=>void audio.play({term:selected.term,accent:"en-US",audio:{preferredAccent:"en-US",assets:{"en-US":{kind:"packaged-neural",label:"US",voice:"af_sarah",path:"audio/v11/contrast-"+selected.term+".mp3"}}}}).catch(()=>setMessage("播放失败"))}>辨音 · US · {alternate[selected.term]}</button>}
          {lab.notesFor(selected.id)&&<p className="notice">{lab.notesFor(selected.id)}</p>}
          {selected.audioStatus==="missing"?<p className="notice">Audio Pending · 暂不进入听写</p>:<IssueButton lab={lab} word={selected} attemptId={lab.allAttempts.filter(a=>a.wordId===selected.id&&a.trainingDate===lab.trainingDate&&a.phase==="daily"&&a.outcome!=="correct").at(-1)?.id}/>}
          {lab.audioIssues.filter(a=>a.wordId===selected.id).map(a=><p key={a.date} className="notice">{a.accent} · {a.kind} {a.invalid?" · Invalid Audio":""} {a.note}</p>)}
          {stats&&<p>风险 {stats.risk.level} · 拼错 {stats.incorrect} · 不会 {stats.unknown} · Uncertain {stats.uncertain}<br/>历史错拼 {stats.errorSpellings.join(" · ")||"—"}</p>}
          {lab.masteredIds.has(selected.id)&&<button className="secondary-button" onClick={()=>void lab.restoreWord(selected.id)}>Mastered · Restore to Training</button>}
          {personal&&<div className="stack">
          <p>{personal.createdAt.slice(0,10)} · {personal.source||"Personal"} · {personal.notes||"无备注"}</p>
          <p>{personal.raw} {personal.related?.length?" · 关联词 "+personal.related.join(" · "):""}</p>
          <p>接受拼写 {selected.acceptedSpellings.join(" / ")}</p>
          {editing?<form className="stack" onSubmit={async e=>{e.preventDefault();try{await lab.addPersonalWord(editing.term,editing,true);void lab.synchronize();close()}catch(e){setMessage(String(e))}}}>
          <input className="text-input" required aria-label="Word" value={editing.term} onChange={e=>edit({...editing,term:e.target.value,acceptedVariants:[],ipa:null,chineseDefinition:null,englishDefinition:null,partOfSpeech:null})}/>
          <Fields row={editing} patch={v=>edit({...editing,...v})}/>
          <button className="primary-button">保存修改</button></form>:<div className="row-wrap"><button className="secondary-button" onClick={()=>edit(personal)}>编辑个人词</button>
          <button className="ghost-button" onClick={()=>{if(confirm("从个人词库移除 "+personal.term+"？历史记录将保留。"))void lab.removePersonal(personal).then(close)}}>删除个人词</button></div>}
          </div>}
        </div></div>}
      {message && <div className="toast" role="status"><CheckMessage />{message}<button className="ghost-button" style={{ color: "white", marginLeft: "auto" }} onClick={() => setMessage(null)}>Dismiss</button></div>}
    </div>
  );
}

function CheckMessage() {
  return <span style={{ width: 20, height: 20, borderRadius: "50%", background: "rgba(255,255,255,.15)", display: "grid", placeItems: "center" }}>✓</span>;
}
