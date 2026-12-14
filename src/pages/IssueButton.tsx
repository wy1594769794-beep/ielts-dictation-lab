import {useState} from "react";
import type {useLabState} from "../lib/useLabState";
import {availableAccents,type AccentCode} from "../lib/audio";
import type {CoreVocabularyEntry} from "../types";
export const reasons=["Incorrect Stress","Incorrect Vowel","Incorrect Consonant","Unnatural Pronunciation","Incorrect Accent","Other"];
export function IssueButton({lab,word,attemptId,onInvalid,initial="en-US"}:{lab:ReturnType<typeof useLabState>;word:CoreVocabularyEntry;attemptId?:string;onInvalid?:()=>void;initial?:AccentCode}){
 const [open,toggle]=useState(false),[accent,pick]=useState(initial),[kind,choose]=useState(reasons[0]),[note,set]=useState(""),[invalid,flag]=useState(false),[message,show]=useState("");
 return <div className="issue-form">
 <button className="ghost-button" onClick={()=>{toggle(!open);pick(initial)}}>Report Pronunciation Issue</button>
 {open&&<form className="stack" onSubmit={async e=>{e.preventDefault();try{
 await lab.reportIssue(word.id,accent,kind,note,invalid?attemptId:undefined);
 toggle(false);show("已保存到 Words · Audio Issues");if(invalid)onInvalid?.();
 }catch{show("保存失败，请重试")}}}>
 <select aria-label="Accent" className="select-input" value={accent} onChange={e=>pick(e.target.value as AccentCode)}>{availableAccents(word.audio).map(a=><option key={a}>{a}</option>)}</select>
 <select className="select-input" aria-label="Issue" value={kind} onChange={e=>choose(e.target.value)}>{reasons.map(r=><option key={r}>{r}</option>)}</select>
 <input className="text-input" placeholder="备注（选填）" maxLength={350} value={note} onChange={e=>set(e.target.value)}/>
 {attemptId&&<label><input type="checkbox" checked={invalid} onChange={e=>flag(e.target.checked)}/> Invalid Audio · 撤销本次计分并重测</label>}
 <button className="secondary-button">保存反馈</button></form>}
 {message&&<p role="status">{message}</p>}</div>
}