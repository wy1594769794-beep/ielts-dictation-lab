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
  ownerKeyFor, normalizeTerm,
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
import { pairSync, pairedDevice } from "./pairSync";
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
  const userIdRef = useRef<string | null>(null);
  userIdRef.current = userId;

  useEffect(() => syncEngine.subscribe(setSync), []);

  useEffect(() => {
    const groupId = pairedDevice()?.groupId;
    if (groupId) void syncEngine.synchronize(groupId);
  }, []);

  const ownerKey = ownerKeyFor(userId);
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
      return { plans, attempts: selectCanonicalAttempts(attempts), masteryStates, personalWords, settings };
    });
    const subscription = observable.subscribe({
      next: (value) => {
        setSnapshot(value);
        setReady(true);
      },
      error: () => setReady(true),
    });
    return () => subscription.unsubscribe();
  }, [ownerKey]);

  const trainingDate = localDateKey(timeZone);
  const personalWords = useMemo(() => {
    const seen = new Set(builtIn.map(word=>word.term.toLowerCase()));
    return snapshot.personalWords.filter(word => {
      if (word.deletedAt || seen.has(word.normalizedTerm)) return false;
      seen.add(word.normalizedTerm);
      return true;
    });
  }, [snapshot.personalWords]);
  const coreVocabulary = useMemo(() => [...builtIn,...personalWords.filter(w=>w.ipa && w.chineseDefinition).map(personalEntry)], [personalWords]);
  const attempts = useMemo(() => {
    const corrections = new Set(snapshot.settings.filter(s=>s.key.startsWith("mistake:") && s.value).map(s=>s.key.slice(8)));
    return snapshot.attempts.map(a=>a.uncertain || corrections.has(a.id) ? {...a,outcome:"incorrect" as const,acceptedVariant:null} : a);
  },[snapshot.attempts,snapshot.settings]);
  const pendingWordId = localStorage.getItem(`ielts-dictation-pending:${userId ?? "local"}:${trainingDate}`);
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
    if (!ready || snapshot.plans.some(plan=>plan.trainingDate===trainingDate && plan.ownerKey===ownerKey)) return;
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
      if (userId) void syncEngine.synchronize(userId);
    });
  }, [masteredIds, ready, timeZone, trainingDate, userId, coreVocabulary, snapshot.plans, ownerKey]);

  useEffect(() => {
    const online = () => {
      if (userIdRef.current) void syncEngine.synchronize(userIdRef.current);
    };
    const timer = window.setInterval(online, 30_000);
    window.addEventListener("focus", online);
    window.addEventListener("online", online);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", online); window.removeEventListener("online", online); };
  }, []);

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
    () => new Set(coreVocabulary.flatMap((word) => word.references.parsed.map((term) => term.toLocaleLowerCase("en")))).size,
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
    if (userId) void syncEngine.synchronize(userId);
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

  const addPersonalWord = useCallback(async (term:string, fields:Partial<PersonalWord> = {}) => {
    const key = normalizeTerm(term);
    if (!key || builtIn.some(w=>w.term.toLowerCase()===key)) return;
    const prior = await db.personalWords.where("[ownerKey+normalizedTerm]").equals([ownerKey,key]).first();
    if (prior?.ipa && prior.chineseDefinition && !prior.deletedAt) return;
    const details = await completeWord(term.trim(), {...prior,...fields});
    await upsertPersonalWord({...details,id:prior?.id,userId,deletedAt:null,updatedAt: new Date().toISOString()});
    if (userId) void syncEngine.synchronize(userId);
  }, [userId, ownerKey]);

  const importPersonalWords = useCallback(async (rows: PersonalWordImportRow[]) => {
    for (const row of rows) await addPersonalWord(row.term,row);
  }, [addPersonalWord]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void (async () => {
      for (const word of personalWords) {
        if (cancelled) break;
        if ((!word.ipa || !word.chineseDefinition) && word.ownerKey === ownerKey)
          await addPersonalWord(word.term).catch(()=>undefined);
      }
    })();
    return () => {cancelled=true;};
  }, [personalWords, ownerKey, ready, addPersonalWord]);

  const changeTimeZone = useCallback((value: string) => {
    localStorage.setItem("ielts-timezone", value);
    setTimeZone(value);
  }, []);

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
    const latest = [...attempts].reverse().find(a => a.trainingDate === trainingDate && a.wordId === word.id && a.deviceId === getDeviceId());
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
    vocabularyDocument,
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
    sync,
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
