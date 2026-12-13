import type { PersonalWord } from "./db";
import type { CoreVocabularyEntry } from "../types";

type Entries = Record<string, [string,string,string]>;
const cache = new Map<string,Promise<Entries>>();
async function lookup(term:string) {
  const key = term.toLowerCase();
  const letter = key[0];
  if (!/^[a-z]$/.test(letter)) return;
  if (!cache.has(letter)) cache.set(letter, fetch(import.meta.env.BASE_URL+"lexicon/"+letter+".bin")
    .then(response => {
      if (!response.ok || !response.body) throw new Error("Dictionary unavailable");
      return new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).json();
    }).catch(() => {cache.delete(letter); return {};}));
  const entries = await cache.get(letter)!;
  if (Object.hasOwn(entries,key)) return entries[key];
}

export async function completeWord(term:string, fields:Partial<PersonalWord> = {}) {
  const entry = fields.ipa && fields.chineseDefinition ? undefined : await lookup(term);
  const ipa = fields.ipa?.trim() || entry?.[0];
  const chineseDefinition = fields.chineseDefinition?.trim() || entry?.[1];
  if (!ipa || !chineseDefinition) throw new Error("词典未收录或未加载，请补填音标和中文释义：" + term);
  return {...fields,term,ipa,chineseDefinition,
    englishDefinition: fields.englishDefinition || entry?.[2] || null};
}

export function personalEntry(word: PersonalWord, index:number): CoreVocabularyEntry {
  const letters = Array.from(word.term);
  const repeats = [...new Set(word.term.match(/([a-z])\1/gi) || [])];
  return {
    id:word.id, originalNumber:index+180, term:word.term, entryType:"personal",
    dailyTrainingEligible:true, pdfPage:0, ipaRaw:null, ipaUs:word.ipa || "",
    partOfSpeechRaw:word.partOfSpeech, chineseRaw:word.chineseDefinition || "",
    englishDefinition:word.englishDefinition || undefined,
    references:{raw:"",parsed:[]}, acceptedSpellings:[word.term,...word.acceptedVariants],
    spellingSplit:letters.join(" · "),
    spellingNote:word.notes || (repeats.length ? "注意双写 " + repeats.join("、") : "共 " + word.term.replace(/[^a-z]/gi,"").length + " 个字母，注意结尾 " + word.term.slice(-3)),
    audioStatus:"fallback", accent:null, correctionNotes:[],
    audio:{preferredAccent:"en-US",assets:{},fallback:{kind:"web-speech",requiresInstalledVoice:true}}
  };
}
