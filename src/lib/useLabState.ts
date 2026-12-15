import {identity,combine,coreByKey,unique,variants,referenceTerms} from "./identity";
import {makeVoice,voiceFor} from "./voice";
import { completeWord, personalEntry } from "./personal";
import { liveQuery } from "dexie";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import vocabularyJson from "../data/vocabulary.json";
import type { CoreVocabularyEntry, VocabularyDocument } from "../types";
import {
  evaluateAnswer,
  calculateDailyMetrics,
  classifyRisk,
  createDailyPlan,
  type AnswerAttempt,
  type DailyMetrics,
  type RiskAssessment,
} from "./domain";
import {
  appendMasteryEvent,
  createUuid,
  db,
  getOrCreateDailyPlan,
  ownerKeyFor,
  putSetting,
  recordAttempt,
  selectCanonicalAttempts,
  upsertPersonalWord,
  type AttemptEvent,
  type DailyPlan,
  type MasteryState,
  type PersonalWord,
  type UserSetting,
} from "./db";
import type { SyncSnapshot } from "./sync";
import { pairSync, pairedDevice, deviceEvent, studyKey } from "./pairSync";
import type { PersonalWordImportRow } from "./backup";

const vocabularyDocument = vocabularyJson as VocabularyDocument;
export const coreVocabulary = vocabularyDocument.coreVocabulary;
const builtIn = coreVocabulary;

const syncEngine = pairSync;

function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

export function localDateKey(timeZone: string, date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function getDeviceId(): string {
  const key = "ielts-dictation-device-id";
  const stored = localStorage.getItem(key);
  if (stored) return stored;
  const id = createUuid();
  localStorage.setItem(key, id);
  return id;
}

function toDomainAttempt(attempt: AttemptEvent): AnswerAttempt {
  return {
    id: attempt.id,
    wordId: attempt.wordId,
    trainingDate: attempt.trainingDate ?? "",
    occurredAt: attempt.serverCreatedAt ?? attempt.clientCreatedAt,
    mode: attempt.phase === "daily" ? "daily" : "review",
    result: attempt.outcome,
    uncertain: attempt.uncertain,
    elapsedMs: attempt.elapsedMs,
    submittedAnswer: attempt.answer,
  };
}

export interface WordProgress {
  word: CoreVocabularyEntry;
  risk: RiskAssessment;
  tests: number;
  incorrect: number;
  unknown: number;
  uncertain: number;
  accuracy: number | null;
  lastErrorDate: string | null;
  recent: AnswerAttempt[];
  errorSpellings: string[];
  unfamiliar: boolean;
}

interface LabSnapshot {
  plans: DailyPlan[];
  attempts: AttemptEvent[];
  masteryStates: MasteryState[];
  personalWords: PersonalWord[];
  settings: UserSetting[];
}

const EMPTY_SNAPSHOT: LabSnapshot = {
  plans: [],
  attempts: [],
  masteryStates: [],
  personalWords: [],
  settings: [],
};

export interface SubmitAnswerInput {
  word: CoreVocabularyEntry;
  answer: string;
  outcome: "correct" | "incorrect" | "unknown";
  uncertain: boolean;
  masteredRequested: boolean;
  acceptedVariant: string | null;
  elapsedMs: number;
  phase?: "daily" | "review";
}

function correctlySpelled(word: CoreVocabularyEntry, attempt: Pick<AttemptEvent,"outcome"|"answer"|"uncertain">) {
  return attempt.outcome === "correct" && !attempt.uncertain &&
    evaluateAnswer(attempt.answer, word.term, word.acceptedSpellings).isCorrect;
}

export function useLabState() {
  const [userId, setUserId] = useState<string | null>(() => pairedDevice()?.groupId ?? null);
  const [timeZone, setTimeZone] = useState(() => localStorage.getItem("ielts-timezone") || browserTimeZone());
  const [snapshot, setSnapshot] = useState<LabSnapshot>(EMPTY_SNAPSHOT);
  const [sync, setSync] = useState<SyncSnapshot>(() => syncEngine.getSnapshot());
  const [ready, setReady] = useState(false);
  const [dbError, setDbError] = useState(false);

  useEffect(() => syncEngine.subscribe(setSync), []);

  useEffect(() => {
    const groupId = pairedDevice()?.groupId;
    if (groupId) void syncEngine.synchronize(groupId);
  }, []);

  const ownerKey = ownerKeyFor(userId);
  const writing = useRef(new Map<string, symbol>());
  const saveStudy = useCallback((key: string, value: string | null) => {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key,value);
    if (!userId && key.startsWith("ielts-dictation-")) return;
    const token = Symbol();
    writing.current.set(key,token);
    void putSetting(studyKey(key,ownerKey),value,userId).catch(() => setDbError(true)).finally(() => {
      if (writing.current.get(key) === token) writing.current.delete(key);
    });
  },[ownerKey,userId]);
  useEffect(() => {
    const refresh = () => setUserId(pairedDevice()?.groupId ?? null);
    window.addEventListener(deviceEvent,refresh);
    window.addEventListener("storage",refresh);
    return () => {
      window.removeEventListener(deviceEvent,refresh);
      window.removeEventListener("storage",refresh);
    };
  },[]);
  useEffect(() => {
    setReady(false);
    const observable = liveQuery(async () => {
      const [plans, attempts, masteryStates, personalWords, settings] = await Promise.all([
        db.dailyPlans.where("ownerKey").equals(ownerKey).toArray(),
        db.attempts.where("ownerKey").equals(ownerKey).toArray(),
        db.masteryStates.where("ownerKey").equals(ownerKey).toArray(),
        db.personalWords.where("ownerKey").equals(ownerKey).toArray(),
        db.settings.where("ownerKey").equals(ownerKey).toArray(),
      ]);
      const aliases=new Map<string,string>();
      for(const w of personalWords){
        const id=coreByKey.get(identity(w.term))?.id??w.id;
        for(const alias of [w.id,...w.aliases??[]])aliases.set(alias,id);
      }
      const resolve=(id:string)=>aliases.get(id)??id;
      const invalid=new Set(settings.filter(s=>s.key.startsWith("invalid:")).map(s=>s.key.slice(8)));
      const scoring=attempts.filter(a=>!invalid.has(a.id)).map(a=>({
        ...a,wordId:resolve(a.wordId),
        canonicalSlot:a.canonicalSlot ? [a.trainingDate,resolve(a.wordId),"daily"].join("|"):null
      }));
      const states=masteryStates.sort((a,b)=>a.updatedAt.localeCompare(b.updatedAt));
      const mapped=settings.map(s=>s.key.startsWith("issue:") && s.value && typeof s.value==="object" && "wordId" in s.value?{...s,value:{...s.value,wordId:resolve(String(s.value.wordId))}}:s).sort((a,b)=>a.updatedAt.localeCompare(b.updatedAt)).map(s=>({...s,key:s.key.replace(/^(favorite:|unfamiliar:)(.+)$/u,(_,prefix,id)=>prefix+resolve(id))}));
      return { plans:plans.map(p=>({...p,wordOrder:unique(p.wordOrder.map(resolve))})),
        attempts:selectCanonicalAttempts(scoring), masteryStates:[...new Map(states.map(m=>[resolve(m.wordId),{...m,wordId:resolve(m.wordId)}])).values()],
        personalWords, settings:[...new Map(mapped.map(s=>[s.key,s])).values()] };
    });
    const subscription = observable.subscribe({
      next: (value) => {
        for (const setting of value.settings) {
          if (!userId && setting.key.startsWith("ielts-dictation-")) continue;
          const key = setting.key.replace(":@:", ":" + ownerKey + ":");
          if (!/^ielts-dictation-(review|pending|previous):@:\d{4}-\d{2}-\d{2}$/.test(setting.key)
              && !["ielts-timezone","ielts-review-mistakes","ielts-theme"].includes(key)) continue;
          if (writing.current.has(key)) continue;
          const data = setting.value;
          if (typeof data === "string") {
            if (key === "ielts-timezone") {
              try { localDateKey(data); } catch { continue; }
              setTimeZone(data);
            }
            if (localStorage.getItem(key) !== data) localStorage.setItem(key,data);
          } else if (data === null) localStorage.removeItem(key);
        }
        setSnapshot(value);
        setReady(true);
      },
      error: () => {setReady(false);setDbError(true)},
    });
    return () => subscription.unsubscribe();
  }, [ownerKey]);

  const trainingDate = localDateKey(timeZone);
  const personalWords = useMemo(() => {
    const seen = new Set(coreByKey.keys());
    return snapshot.personalWords.filter(word => {
      if (word.deletedAt || seen.has(word.normalizedTerm)) return false;
      seen.add(word.normalizedTerm);
      return true;
    });
  }, [snapshot.personalWords]);
  const [audioVersion,refreshAudio]=useState(0);
  const [onlineVersion,retryAudio]=useState(0);
  const personalEntries=useMemo(()=>personalWords.map(personalEntry),[personalWords,audioVersion]);
  const coreVocabulary = useMemo(() => [...builtIn,...personalEntries.filter(w=>w.audioStatus==="packaged")], [personalEntries]);
  const pendingEntries=personalEntries.filter(w=>w.audioStatus==="missing");
  const audioIssues=snapshot.settings.filter(s=>s.key.startsWith("issue:")).map(s=>s.value as {wordId:string;accent:string;kind:string;note:string;invalid?:boolean;date:string}).filter(v=>v?.wordId);
  const notesFor=(id:string)=>snapshot.settings.filter(s=>s.key.startsWith("note:"+id+":")).map(s=>String(s.value)).join("\n");
  const reportIssue=async(wordId:string,accent:string,kind:string,note:string,attemptId?:string)=>{
    const date=new Date().toISOString();
    await db.transaction("rw",[db.settings,db.outbox],async()=>{
      if(attemptId)await putSetting("invalid:"+attemptId,true,userId);
      await putSetting("issue:"+createUuid(),{wordId,accent,kind,note,date,invalid:!!attemptId,attemptId,version:11},userId);
    });
    if(userId)void syncEngine.synchronize(userId);
  };
  useEffect(()=>{
    const online=()=>retryAudio(v=>v+1);
    window.addEventListener("online",online);
    return ()=>window.removeEventListener("online",online);
  },[]);
  const processing=useRef(new Set<string>());
  useEffect(()=>{
    if(!ready)return;
    for(const word of personalWords){
      if(processing.current.has(word.id)||voiceFor(word.term).assets["en-GB"])continue;
      processing.current.add(word.id);
      void makeVoice(word.term).then(async()=>{
        refreshAudio(n=>n+1);
        const latest=await db.personalWords.get(word.id);
        if(latest&&!latest.deletedAt && latest.ownerKey===ownerKey && !latest.audioKey && latest.term===word.term)
          await upsertPersonalWord({...latest,audioKey:"kokoro-v11/"+identity(word.term),updatedAt:new Date().toISOString()});
        await makeVoice(word.term,1);refreshAudio(n=>n+1);
      }).catch(()=>{}).finally(()=>processing.current.delete(word.id));
    }
  },[personalWords,onlineVersion,ready,ownerKey]);
  const attempts = useMemo(() => {
    const corrections = new Set(snapshot.settings.filter(s=>s.key.startsWith("mistake:") && s.value).map(s=>s.key.slice(8)));
    return snapshot.attempts.map(a=>a.uncertain || corrections.has(a.id) ? {...a,outcome:"incorrect" as const,acceptedVariant:null} : a);
  },[snapshot.attempts,snapshot.settings]);
  const pendingKey = localStorage.getItem(`ielts-dictation-pending:${userId ?? "local"}:${trainingDate}`);
  const pendingWordId=coreVocabulary.some(w=>w.id===pendingKey) && attempts.some(a=>a.trainingDate===trainingDate && a.wordId===pendingKey && a.phase==="daily") ? pendingKey : null;
  const masteredIds = useMemo(
    () => new Set(snapshot.masteryStates.filter((state) => state.isMastered).map((state) => state.wordId)),
    [snapshot.masteryStates],
  );
  const unfamiliarIds = useMemo(() => new Set(
    snapshot.settings.filter((setting) => setting.key.startsWith("unfamiliar:") && setting.value === true)
      .map((setting) => setting.key.slice("unfamiliar:".length)),
  ), [snapshot.settings]);
  const favoriteIds = useMemo(() => new Set(
    snapshot.settings.filter((setting) => setting.key.startsWith("favorite:") && setting.value === true)
      .map((setting) => setting.key.slice("favorite:".length)),
  ), [snapshot.settings]);

  useEffect(() => {
    if (userId !== (pairedDevice()?.groupId ?? null) || !ready || snapshot.plans.some(plan=>plan.trainingDate===trainingDate && plan.ownerKey===ownerKey)) return;
    const generated = createDailyPlan({
      trainingDate,
      timeZone,
      masteredWordIds: masteredIds,
      vocabulary: coreVocabulary.map((entry) => ({
        id: entry.id,
        term: entry.term,
        category: entry.entryType,
        coreNumber: entry.originalNumber,
        acceptedVariants: entry.acceptedSpellings,
      })),
    });
    void getOrCreateDailyPlan({
      userId,
      trainingDate,
      timezone: timeZone,
      seed: generated.id,
      wordOrder: [...generated.wordIds],
    }).then(() => {
      if (userId && pairedDevice()?.groupId === userId) void syncEngine.synchronize(userId);
    });
  }, [masteredIds, ready, timeZone, trainingDate, userId, coreVocabulary, snapshot.plans, ownerKey]);

  useEffect(() => {
    if (!userId) return;
    const online = () => {
      if (userId === pairedDevice()?.groupId && document.visibilityState !== "hidden") void syncEngine.synchronize(userId);
    };
    const timer = window.setInterval(online, 10_000);
    const onHide = () => {
      if (document.hidden && pairedDevice()?.groupId === userId) void syncEngine.synchronize(userId);
      else online();
    };
    const events = ["focus","online","offline","pageshow"];
    events.forEach(name => window.addEventListener(name,online));
    document.addEventListener("visibilitychange",onHide);
    // Covers bulk imports and plan edits as well as interactive changes.
    let wake: number | undefined;
    const subscription = liveQuery(() => db.outbox.where("ownerKey").equals(userId).count()).subscribe(count => {
      window.clearTimeout(wake);
      if (count && syncEngine.getSnapshot().status !== "syncing") wake = window.setTimeout(online,150);
    });
    return () => {
      subscription.unsubscribe();
      window.clearTimeout(wake);
      window.clearInterval(timer);
      events.forEach(name => window.removeEventListener(name,online));
      document.removeEventListener("visibilitychange",onHide);
    };
  }, [userId]);

  const todayPlan = snapshot.plans.find((plan) => plan.trainingDate === trainingDate) ?? null;
  const activeWordOrder = useMemo(
    () => {
      if (!todayPlan) return [];
      const available = new Set(coreVocabulary.map(w=>w.id));
      const done = new Set(attempts.filter(a=>a.phase==="daily" && a.trainingDate===trainingDate).map(a=>a.wordId));
      const order = todayPlan.wordOrder.filter(id=>available.has(id));
      const included = new Set(order);
      for (const w of coreVocabulary) {
        if (!included.has(w.id) && (!masteredIds.has(w.id) || done.has(w.id))) order.push(w.id);
      }
      return order.filter(id=>!masteredIds.has(id) || done.has(id));
    }, [todayPlan, masteredIds, coreVocabulary, attempts, trainingDate],
  );
  useEffect(()=>{
    if(!todayPlan || !ready || todayPlan.ownerKey!==ownerKey)return;
    const additions=activeWordOrder.filter(id=>!todayPlan.wordOrder.includes(id));
    if(!additions.length)return;
    void db.transaction("rw",[db.dailyPlans,db.outbox],async()=>{
      const plan=await db.dailyPlans.get(todayPlan.id);
      if(!plan)return;
      const now=new Date().toISOString();
      const next={...plan,wordOrder:unique([...plan.wordOrder,...additions]),updatedAt:now};
      await db.dailyPlans.put(next);
      if(userId)await db.outbox.put({id:"daily_plan:"+next.id,ownerKey,entity:"daily_plan",payload:next,recordId:next.id,createdAt:now,attemptCount:0,nextAttemptAt:now,lastError:null});
    });
  },[todayPlan,activeWordOrder,userId,ownerKey,ready]);
  const domainAttempts = useMemo(() => attempts.map(toDomainAttempt), [attempts]);
  const todayMetrics: DailyMetrics = useMemo(
    () => calculateDailyMetrics({ trainingDate, plannedWordIds: activeWordOrder, attempts: domainAttempts }),
    [trainingDate, activeWordOrder, domainAttempts],
  );
  const completedToday = useMemo(
    () => new Set(
      snapshot.attempts
        .filter((attempt) => attempt.trainingDate === trainingDate && attempt.phase === "daily" && attempt.isFirstAttempt)
        .map((attempt) => attempt.wordId),
    ),
    [snapshot.attempts, trainingDate],
  );
  const nextWordId = activeWordOrder.find((wordId) => !completedToday.has(wordId)) ?? null;
  const nextWord = coreVocabulary.find((word) => word.id === nextWordId) ?? null;

  const wordProgress = useMemo<WordProgress[]>(() => coreVocabulary.map((word) => {
    const wordAttempts = domainAttempts.filter((attempt) => attempt.wordId === word.id);
    const first = wordAttempts.filter((attempt) => attempt.mode === "daily");
    const incorrect = first.filter((attempt) => attempt.result === "incorrect").length;
    const unknown = first.filter((attempt) => attempt.result === "unknown").length;
    const correct = first.filter((attempt) => attempt.result === "correct").length;
    const recent = [...first].sort((a, b) => b.trainingDate.localeCompare(a.trainingDate)).slice(0, 5);
    const unfamiliar = unfamiliarIds.has(word.id);
    const baseRisk = classifyRisk({ wordId: word.id, attempts: domainAttempts, mastered: masteredIds.has(word.id) });
    return {
      word,
      risk: unfamiliar && (baseRisk.level === "stable" || baseRisk.level === "untested") ? { ...baseRisk, level: "unstable" } : baseRisk,
      unfamiliar,
      tests: first.length,
      incorrect,
      unknown,
      uncertain: first.filter((attempt) => attempt.uncertain).length,
      accuracy: first.length ? correct / first.length : null,
      lastErrorDate: recent.find((attempt) => attempt.result !== "correct")?.trainingDate ?? null,
      recent,
      errorSpellings: attempts
        .filter((attempt) => attempt.wordId === word.id && attempt.outcome === "incorrect" && attempt.answer)
        .map((attempt) => attempt.answer),
    };
  }), [domainAttempts, masteredIds, attempts, unfamiliarIds, coreVocabulary]);

  const dayNumber = Math.max(1, new Set(snapshot.plans.map((plan) => plan.trainingDate)).size);
  const referenceCount = useMemo(
    () => referenceTerms.size,
    [],
  );

  const submitAnswer = useCallback(async (input: SubmitAnswerInput) => {
    if (!todayPlan) throw new Error("Today's plan is still loading.");
    const canMaster = input.masteredRequested && correctlySpelled(input.word,input);
    const result = await recordAttempt({
      userId,
      planId: todayPlan.id,
      wordId: input.word.id,
      vocabularyKind: input.word.entryType,
      trainingDate,
      phase: input.phase ?? "daily",
      isFirstAttempt: (input.phase ?? "daily") === "daily",
      answer: input.answer,
      outcome: input.outcome,
      uncertain: input.uncertain,
      masteredRequested: canMaster,
      acceptedVariant: input.acceptedVariant,
      elapsedMs: input.elapsedMs,
      deviceId: getDeviceId(),
      clientCreatedAt: new Date().toISOString(),
    });
    if (result.masteryEvent && unfamiliarIds.has(input.word.id)) {
      await putSetting("unfamiliar:"+input.word.id,false,userId);
    }
    // The outbox observer coalesces the answer with its retry and review state.
    return result;
  }, [todayPlan, trainingDate, userId, unfamiliarIds]);

  const restoreWord = useCallback(async (wordId: string) => {
    const state = snapshot.masteryStates.find((item) => item.wordId === wordId);
    await appendMasteryEvent({
      userId,
      wordId,
      action: "restore",
      expectedVersion: state?.version ?? 0,
      deviceId: getDeviceId(),
    });
    if (userId) void syncEngine.synchronize(userId);
  }, [snapshot.masteryStates, userId]);

  const addPersonalWord = async (term:string,fields:Partial<PersonalWord>={},editing=false) => {
    term=term.trim().replace(/\s+/g," ");
    const key=identity(term);
    if(!key||key.length>110)throw Error("请检查单词或短语长度");
    const core=coreByKey.get(key);
    const prior=await db.personalWords.where("[ownerKey+canonical]").equals([ownerKey,key]).first();
    if(editing && (core || prior && fields.id!==prior.id))throw Error("词库中已有该词，不能覆盖。");
    const supplement=combine(fields.notes,fields.raw && fields.raw!==term?fields.raw:null,fields.related?.join(" · "),fields.partOfSpeech,fields.chineseDefinition,fields.englishDefinition);
    if(core){
      if(!supplement)return {id:core.id,status:"skipped",ready:false};
      const k="note:"+core.id+":"+Array.from(supplement).reduce((n,c)=>Math.imul(n^c.charCodeAt(0),16777619)>>>0,2166136261);
      if(snapshot.settings.some(s=>s.key===k))return {id:core.id,status:"skipped",ready:false};
      await putSetting(k,supplement,userId);
      return {id:core.id,status:"updated",ready:false};
    }
    const changedTerm=editing&&fields.id&&!prior;
    const info=await completeWord(editing?term:prior?.term??term,editing?fields:{
      ...prior,ipa:prior?.ipa||fields.ipa,notes:combine(prior?.notes,fields.notes),
      raw:combine(prior?.raw,fields.raw)??undefined,related:unique([...(prior?.related??[]),...(fields.related??[])]),
      source:combine(prior?.source,fields.source)??undefined,partOfSpeech:combine(prior?.partOfSpeech,fields.partOfSpeech),
      chineseDefinition:combine(prior?.chineseDefinition,fields.chineseDefinition),
      englishDefinition:combine(prior?.englishDefinition,fields.englishDefinition),
      acceptedVariants:unique([...variants(key),...prior?.acceptedVariants??[],...fields.acceptedVariants??[]])
    });
    const available=!!voiceFor(info.term).assets["en-US"];
    if(!editing && prior&&!prior.deletedAt && ["notes","raw","related","source","partOfSpeech","chineseDefinition","englishDefinition","ipa","acceptedVariants"].every(k=>JSON.stringify(prior[k as keyof PersonalWord]??null)===JSON.stringify(info[k as keyof PersonalWord]??null)))return {id:prior.id,status:"skipped",ready:false};
    const word=await upsertPersonalWord({...info,id:editing?fields.id:prior?.id,userId,deletedAt:null,
      audioKey:available?"kokoro-v11/"+key:changedTerm?"":prior?.audioKey,updatedAt:new Date().toISOString()});
    return {id:word.id,status:prior?"updated":"added",ready:available&&(!prior||!!prior.deletedAt)&&!masteredIds.has(word.id)};
  };
  const removePersonal=async(word:PersonalWord)=>{
    const now=new Date().toISOString();
    await upsertPersonalWord({...word,deletedAt:now,updatedAt:now});
    if(userId)void syncEngine.synchronize(userId);
  };
  const importPersonalWords=async(rows:PersonalWordImportRow[])=>{
    for(const row of rows)await addPersonalWord(row.term,row);
    if(userId)void syncEngine.synchronize(userId);
  };
  const coreMastered=builtIn.filter(w=>masteredIds.has(w.id)).length;
  const personalMastered=personalWords.filter(w=>masteredIds.has(w.id)).length;
  const personalTested=personalWords.filter(w=>attempts.some(a=>a.wordId===w.id&&a.phase==="daily")).length;

  const changeTimeZone = useCallback((value: string) => {
    saveStudy("ielts-timezone", value);
    setTimeZone(value);
  }, [saveStudy]);

  const todayReviewWords = coreVocabulary.filter(w=>!masteredIds.has(w.id) && (
    attempts.some(a=>a.wordId===w.id && a.trainingDate===trainingDate && a.outcome!=="correct")));

  const setUnfamiliar = useCallback(async (wordId: string, value: boolean) => {
    const daily = snapshot.attempts.find(a=>a.trainingDate===trainingDate && a.wordId===wordId && a.phase==="daily");
    const target = daily ?? snapshot.attempts.filter(a=>a.trainingDate===trainingDate && a.wordId===wordId)
      .sort((a,b)=>b.clientCreatedAt.localeCompare(a.clientCreatedAt))[0];
    if (target) await putSetting("mistake:"+target.id,value,userId);
    if (value && masteredIds.has(wordId)) await restoreWord(wordId);
    await putSetting("unfamiliar:"+wordId, value, userId);
    if (userId) void syncEngine.synchronize(userId);
  }, [userId,snapshot.attempts,trainingDate,masteredIds,restoreWord]);

  const canMasterPrevious = (word: CoreVocabularyEntry) => {
    const latest = [...attempts].reverse().find(a => a.trainingDate === trainingDate && a.wordId === word.id);
    return !!latest && correctlySpelled(word,latest);
  };
  const masterPrevious = async (word:CoreVocabularyEntry) => {
    if (!canMasterPrevious(word) || masteredIds.has(word.id)) return;
    const state = snapshot.masteryStates.find(item => item.wordId === word.id);
    await appendMasteryEvent({userId, wordId:word.id, action:"mastered", expectedVersion:state?.version ?? 0, deviceId:getDeviceId()});
    if (unfamiliarIds.has(word.id)) await putSetting("unfamiliar:"+word.id,false,userId);
    if (userId) void syncEngine.synchronize(userId);
  };

  const setFavorite = useCallback(async (wordId: string, value: boolean) => {
    await putSetting(`favorite:${wordId}`, value, userId);
    if (userId) void syncEngine.synchronize(userId);
  }, [userId]);

  return {
    dbError,vocabularyDocument,coreMastered,personalMastered,personalTested,personalEntries,pendingEntries,
    removePersonal,reportIssue,audioIssues,notesFor,retryAudio:()=>retryAudio(v=>v+1),
    coreVocabulary,
    ready,
    userId,
    generatePairCode: async () => {
      const result = await syncEngine.generateCode();
      setUserId(pairedDevice()?.groupId ?? null);
      return result;
    },
    joinPairCode: async (code: string) => {
      try { await syncEngine.joinCode(code); }
      finally { setUserId(pairedDevice()?.groupId ?? null); }
    },
    sync, saveStudy,
    reconcile: () => userId ? syncEngine.reconcile(userId) : Promise.resolve(null),
    synchronize: () => userId ? syncEngine.synchronize(userId) : Promise.resolve(null),
    timeZone,
    changeTimeZone,
    trainingDate,
    pendingWordId,
    dayNumber,
    todayPlan,
    todayMetrics,
    nextWord,
    activeWordOrder,
    completedToday,
    masteredIds,
    unfamiliarIds,
    setUnfamiliar,
    canMasterPrevious,
    masterPrevious,
    favoriteIds,
    setFavorite,
    wordProgress,
    referenceCount,
    personalWords,
    allAttempts: attempts,
    todayReviewWords,
    plans: snapshot.plans,
    submitAnswer,
    restoreWord,
    addPersonalWord,
    importPersonalWords,
  };
}
