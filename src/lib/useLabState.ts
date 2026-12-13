import { liveQuery } from "dexie";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import vocabularyJson from "../data/vocabulary.json";
import type { CoreVocabularyEntry, VocabularyDocument } from "../types";
import {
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
import { pairSync, pairedDevice } from "./pairSync";
import type { PersonalWordImportRow } from "./backup";

const vocabularyDocument = vocabularyJson as VocabularyDocument;
export const coreVocabulary = vocabularyDocument.coreVocabulary;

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
    if (!ready) return;
    const generated = createDailyPlan({
      trainingDate,
      timeZone,
      masteredWordIds: masteredIds,
      vocabulary: coreVocabulary.map((entry) => ({
        id: entry.id,
        term: entry.term,
        category: "core" as const,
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
  }, [masteredIds, ready, timeZone, trainingDate, userId]);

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
    () => (todayPlan?.wordOrder ?? []).filter((wordId) => !masteredIds.has(wordId)),
    [todayPlan, masteredIds],
  );
  const domainAttempts = useMemo(() => snapshot.attempts.map(toDomainAttempt), [snapshot.attempts]);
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
      errorSpellings: snapshot.attempts
        .filter((attempt) => attempt.wordId === word.id && attempt.outcome === "incorrect" && attempt.answer)
        .map((attempt) => attempt.answer),
    };
  }), [domainAttempts, masteredIds, snapshot.attempts, unfamiliarIds]);

  const dayNumber = Math.max(1, new Set(snapshot.plans.map((plan) => plan.trainingDate)).size);
  const referenceCount = useMemo(
    () => new Set(coreVocabulary.flatMap((word) => word.references.parsed.map((term) => term.toLocaleLowerCase("en")))).size,
    [],
  );

  const submitAnswer = useCallback(async (input: SubmitAnswerInput) => {
    if (!todayPlan) throw new Error("Today's plan is still loading.");
    const result = await recordAttempt({
      userId,
      planId: todayPlan.id,
      wordId: input.word.id,
      vocabularyKind: "core",
      trainingDate,
      phase: input.phase ?? "daily",
      isFirstAttempt: (input.phase ?? "daily") === "daily",
      answer: input.answer,
      outcome: input.outcome,
      uncertain: input.uncertain,
      masteredRequested: input.masteredRequested,
      acceptedVariant: input.acceptedVariant,
      elapsedMs: input.elapsedMs,
      deviceId: getDeviceId(),
      clientCreatedAt: new Date().toISOString(),
    });
    if (userId) void syncEngine.synchronize(userId);
    return result;
  }, [todayPlan, trainingDate, userId]);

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

  const addPersonalWord = useCallback(async (term: string, notes?: string) => {
    const value = term.trim();
    if (!value) return;
    await upsertPersonalWord({ userId, term: value, notes: notes ?? null });
    if (userId) void syncEngine.synchronize(userId);
  }, [userId]);

  const importPersonalWords = useCallback(async (rows: PersonalWordImportRow[]) => {
    for (const row of rows) {
      await upsertPersonalWord({
        userId,
        term: row.term,
        ipa: row.ipa,
        partOfSpeech: row.partOfSpeech,
        englishDefinition: row.englishDefinition,
        chineseDefinition: row.chineseDefinition,
        acceptedVariants: row.acceptedVariants,
        notes: row.notes,
      });
    }
    if (userId) void syncEngine.synchronize(userId);
  }, [userId]);

  const changeTimeZone = useCallback((value: string) => {
    localStorage.setItem("ielts-timezone", value);
    setTimeZone(value);
  }, []);

  const setUnfamiliar = useCallback(async (wordId: string, value: boolean) => {
    await putSetting(`unfamiliar:${wordId}`, value, userId);
    if (userId) void syncEngine.synchronize(userId);
  }, [userId]);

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
    favoriteIds,
    setFavorite,
    wordProgress,
    referenceCount,
    personalWords: snapshot.personalWords.filter((word) => !word.deletedAt),
    allAttempts: snapshot.attempts,
    plans: snapshot.plans,
    submitAnswer,
    restoreWord,
    addPersonalWord,
    importPersonalWords,
  };
}
