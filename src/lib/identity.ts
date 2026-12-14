import { normalizeAnswer } from "./domain";
import data from "../data/vocabulary.json";

// Explicit pairs only. Similarity and suffixes never imply identity.
const pairs = [
  ...data.coreVocabulary.map(w=>w.acceptedSpellings).filter(a=>a.length>1),
  ...("harbour harbor|colour color|favourite favorite|neighbour neighbor|behaviour behavior|theatre theater|centre center|metre meter|litre liter|catalogue catalog|travelling traveling|travelled traveled|traveller traveler|cancelled canceled|cancelling canceling|defence defense|honour honor|labour labor|flavour flavor|humour humor|neighbourhood neighborhood|recognise recognize|realise realize|analyse analyze|organised organized|organising organizing|organisations organizations|specialise specialize|specialisation specialization|apologise apologize|customise customize|optimise optimize|emphasise emphasize|prioritise prioritize|favour favor|fibre fiber|grey gray|aeroplane airplane|aluminium aluminum|encyclopaedia encyclopedia|jeweller jeweler|enrol enroll|enrolment enrollment|kilometre kilometer|colours colors|centres centers|harbours harbors|neighbours neighbors|modelling modeling|labelled labeled|sceptical skeptical|behaviours behaviors|labelling labeling|offence offense|artefact artifact|mould mold|odour odor|rumour rumor|vapour vapor|yoghurt yogurt").split("|").map(s=>s.split(" "))
];
const index = new Map<string,string[]>();
for(const pair of pairs) for(const spelling of pair) if(!index.has(spelling))index.set(spelling,pair);
export const variants=(term:string)=>index.get(normalizeAnswer(term)) ?? [normalizeAnswer(term)];
export const identity=(term:string)=>variants(term)[0];
export const coreByKey=new Map(data.coreVocabulary.map(w=>[identity(w.term),w]));
export const referenceTerms=new Map(data.coreVocabulary.flatMap(w=>w.references.parsed)
 .map(term=>[identity(term),term] as const).filter(([k])=>k && !coreByKey.has(k)));
export const unique=(values:string[])=>Array.from(new Set(values.filter(Boolean)));
export const combine=(...values:(string|null|undefined)[])=>unique(values.flatMap(v=>v?.split("\n")??[])).join("\n")||null;
export function stableId(owner:string,term:string){
 const key=identity(term);
 return (referenceTerms.has(key)?"ref:":"word:")+owner+":"+key;
}
