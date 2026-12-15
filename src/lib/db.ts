import { identity, coreByKey, combine, unique, variants, stableId } from "./identity";
import Dexie, { type Table } from "dexie";

export const LOCAL_OWNER_KEY = "local";

export type VocabularyKind = "core" | "reference" | "personal";
export type AttemptPhase = "daily" | "review" | "personal";
export type AttemptOutcome = "correct" | "incorrect" | "unknown";
export type MasteryAction = "mastered" | "restore";
export type OutboxEntity =
  | "daily_plan"
  | "attempt"
  | "mastery"
  | "personal_word"
  | "setting";

export interface DailyPlan {
  id: string;
  userId: string | null;
  ownerKey: string;
  trainingDate: string;
  timezone: string;
  seed: string;
  wordOrder: string[];
  createdAt: string;
  updatedAt: string;
}

/**
 * Attempts are append-only business events. `serverCreatedAt` is transport
 * metadata and is the only field that may be enriched after a successful pull.
 */
export interface AttemptEvent {
  id: string;
  userId: string | null;
  ownerKey: string;
  planId: string | null;
  wordId: string;
  vocabularyKind: VocabularyKind;
  trainingDate: string | null;
  phase: AttemptPhase;
  isFirstAttempt: boolean;
  canonicalSlot: string | null;
  answer: string;
  normalizedAnswer: string;
  outcome: AttemptOutcome;
  uncertain: boolean;
  masteredRequested: boolean;
  acceptedVariant: string | null;
  elapsedMs?: number;
  deviceId: string;
  clientCreatedAt: string;
  serverCreatedAt: string | null;
}

/** An immutable state-change event. The materialized state is rebuildable. */
export interface MasteryEvent {
  id: string;
  userId: string | null;
  ownerKey: string;
  wordId: string;
  action: MasteryAction;
  expectedVersion: number;
  resultingVersion: number;
  deviceId: string;
  clientCreatedAt: string;
  serverCreatedAt: string | null;
}

export interface MasteryState {
  id: string;
  userId: string | null;
  ownerKey: string;
  wordId: string;
  isMastered: boolean;
  version: number;
  lastEventId: string;
  updatedAt: string;
}

export interface PersonalWord {
  id: string;
  userId: string | null;
  ownerKey: string;
  term: string;
  normalizedTerm: string;
  canonical?: string;
  aliases?: string[];
  source?: string;
  related?: string[];
  audioKey?: string;
  raw?: string;
  ipa: string | null;
  partOfSpeech: string | null;
  englishDefinition: string | null;
  chineseDefinition: string | null;
  acceptedVariants: string[];
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  version: number;
}

export interface UserSetting {
  id: string;
  userId: string | null;
  ownerKey: string;
  key: string;
  value: unknown;
  updatedAt: string;
}

export interface OutboxItem {
  id: string;
  ownerKey: string;
  entity: OutboxEntity;
  recordId: string;
  payload: unknown;
  createdAt: string;
  attemptCount: number;
  nextAttemptAt: string;
  lastError: string | null;
}

export interface SyncCursor {
  ownerKey: string;
  lastPulledAt: string | null;
  lastSyncedAt: string | null;
  updatedAt: string;
}

export class DictationDatabase extends Dexie {
  dailyPlans: Table<DailyPlan, string>;
  attempts: Table<AttemptEvent, string>;
  masteryEvents: Table<MasteryEvent, string>;
  masteryStates: Table<MasteryState, string>;
  personalWords: Table<PersonalWord, string>;
  settings: Table<UserSetting, string>;
  outbox: Table<OutboxItem, string>;
  syncCursors: Table<SyncCursor, string>;

  constructor(name = "ielts-dictation-lab") {
    super(name);
    this.version(1).stores({
      dailyPlans:
        "&id, &[ownerKey+trainingDate], ownerKey, trainingDate, updatedAt",
      attempts:
        "&id, canonicalSlot, ownerKey, planId, wordId, trainingDate, phase, clientCreatedAt, serverCreatedAt",
      masteryEvents:
        "&id, [ownerKey+wordId], ownerKey, wordId, resultingVersion, clientCreatedAt, serverCreatedAt",
      masteryStates: "&id, [ownerKey+wordId], ownerKey, wordId, isMastered",
      personalWords:
        "&id, [ownerKey+normalizedTerm], ownerKey, normalizedTerm, updatedAt, deletedAt",
      settings: "&id, [ownerKey+key], ownerKey, key, updatedAt",
      outbox: "&id, ownerKey, entity, recordId, createdAt, nextAttemptAt",
      syncCursors: "&ownerKey, lastPulledAt, lastSyncedAt",
    });

    // An unpopulated unique index lets v1 rows be folded in the same
    // upgrade transaction. Any failure rolls the complete upgrade back.
    this.version(2).stores({
      personalWords: "&id, &[ownerKey+canonical], [ownerKey+normalizedTerm], ownerKey, normalizedTerm, updatedAt, deletedAt",
      migrationBackup: "&table"
    }).upgrade(async tx=>{
      for(const name of ["dailyPlans","personalWords","masteryStates","masteryEvents","attempts","settings","outbox","syncCursors"]) {
        const rows=await tx.table(name).toArray();
        await tx.table("migrationBackup").put({table:name,rows});
        if(name==="personalWords") for(const row of rows) {
          const merged=await mergePersonal(row,this);
          if(merged.id!==row.id) await tx.table(name).delete(row.id);
        }
        if(name==="dailyPlans") for(const row of rows) if(unique(row.wordOrder).length!==row.wordOrder.length)
          await tx.table(name).put({...row,wordOrder:unique(row.wordOrder)});
      }
    });
    this.dailyPlans = this.table("dailyPlans");
    this.attempts = this.table("attempts");
    this.masteryEvents = this.table("masteryEvents");
    this.masteryStates = this.table("masteryStates");
    this.personalWords = this.table("personalWords");
    this.settings = this.table("settings");
    this.outbox = this.table("outbox");
    this.syncCursors = this.table("syncCursors");
  }
}

export const db = new DictationDatabase();

export function ownerKeyFor(userId: string | null | undefined): string {
  return userId || LOCAL_OWNER_KEY;
}

export function createUuid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  // The fallback is only for older browsers. It still supplies enough entropy
  // for a local event id; modern supported browsers use crypto.randomUUID().
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (token) => {
    const random = Math.floor(Math.random() * 16);
    const value = token === "x" ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

export function normalizeTerm(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase("en")
    .replace(/[\t\n\r ]+/g, " ");
}

export function dailyPlanId(
  userId: string | null | undefined,
  trainingDate: string,
): string {
  return `plan:${encodeURIComponent(ownerKeyFor(userId))}:${trainingDate}`;
}

export function masteryStateId(
  userId: string | null | undefined,
  wordId: string,
): string {
  return `mastery:${encodeURIComponent(ownerKeyFor(userId))}:${encodeURIComponent(wordId)}`;
}

export function settingId(
  userId: string | null | undefined,
  key: string,
): string {
  return `setting:${encodeURIComponent(ownerKeyFor(userId))}:${encodeURIComponent(key)}`;
}

function canonicalSlotFor(input: {
  ownerKey: string;
  planId: string | null;
  wordId: string;
  phase: AttemptPhase;
  isFirstAttempt: boolean;
}): string | null {
  if (
    input.phase !== "daily" ||
    !input.isFirstAttempt ||
    input.planId === null
  ) {
    return null;
  }
  return `${input.ownerKey}|${input.planId}|${input.wordId}|daily-first`;
}

export function outboxItem(
  ownerKey: string,
  entity: OutboxEntity,
  recordId: string,
  payload: unknown,
  createdAt: string,
): OutboxItem {
  return {
    id: `${entity}:${recordId}`,
    ownerKey,
    entity,
    recordId,
    payload,
    createdAt,
    attemptCount: 0,
    nextAttemptAt: createdAt,
    lastError: null,
  };
}

async function queueIfAuthenticated(
  database: DictationDatabase,
  userId: string | null,
  entity: OutboxEntity,
  recordId: string,
  payload: unknown,
  createdAt: string,
): Promise<void> {
  if (!userId) return;
  await database.outbox.put(
    outboxItem(ownerKeyFor(userId), entity, recordId, payload, createdAt),
  );
}

export interface CreateDailyPlanInput {
  id?: string;
  userId?: string | null;
  trainingDate: string;
  timezone: string;
  seed: string;
  wordOrder: string[];
  createdAt?: string;
}

export async function getOrCreateDailyPlan(
  input: CreateDailyPlanInput,
  database: DictationDatabase = db,
): Promise<DailyPlan> {
  const userId = input.userId ?? null;
  const ownerKey = ownerKeyFor(userId);
  const existing = await database.dailyPlans
    .where("[ownerKey+trainingDate]")
    .equals([ownerKey, input.trainingDate])
    .first();
  if (existing) return existing;

  const createdAt = input.createdAt ?? new Date().toISOString();
  const plan: DailyPlan = {
    id: input.id ?? dailyPlanId(userId, input.trainingDate),
    userId,
    ownerKey,
    trainingDate: input.trainingDate,
    timezone: input.timezone,
    seed: input.seed,
    wordOrder: unique(input.wordOrder),
    createdAt,
    updatedAt: createdAt,
  };

  return database.transaction(
    "rw",
    [database.dailyPlans, database.outbox],
    async () => {
      const raced = await database.dailyPlans
        .where("[ownerKey+trainingDate]")
        .equals([ownerKey, input.trainingDate])
        .first();
      if (raced) return raced;
      await database.dailyPlans.add(plan);
      await queueIfAuthenticated(
        database,
        userId,
        "daily_plan",
        plan.id,
        plan,
        createdAt,
      );
      return plan;
    },
  );
}

export interface RecordAttemptInput {
  id?: string;
  userId?: string | null;
  planId?: string | null;
  wordId: string;
  vocabularyKind?: VocabularyKind;
  trainingDate?: string | null;
  phase?: AttemptPhase;
  isFirstAttempt?: boolean;
  answer: string;
  normalizedAnswer?: string;
  outcome: AttemptOutcome;
  uncertain?: boolean;
  masteredRequested?: boolean;
  acceptedVariant?: string | null;
  elapsedMs?: number;
  deviceId: string;
  clientCreatedAt?: string;
}

export interface RecordAttemptResult {
  attempt: AttemptEvent;
  duplicate: boolean;
  masteryEvent: MasteryEvent | null;
}

export class VersionConflictError extends Error {
  readonly expected: number;
  readonly actual: number;

  constructor(expected: number, actual: number) {
    super(`State version conflict: expected ${expected}, found ${actual}`);
    this.name = "VersionConflictError";
    this.expected = expected;
    this.actual = actual;
  }
}

export async function recordAttempt(
  input: RecordAttemptInput,
  database: DictationDatabase = db,
): Promise<RecordAttemptResult> {
  const userId = input.userId ?? null;
  const ownerKey = ownerKeyFor(userId);
  const phase = input.phase ?? "daily";
  const isFirstAttempt = input.isFirstAttempt ?? phase === "daily";
  const planId = input.planId ?? null;
  const createdAt = input.clientCreatedAt ?? new Date().toISOString();
  const canonicalSlot = canonicalSlotFor({
    ownerKey,
    planId,
    wordId: input.wordId,
    phase,
    isFirstAttempt,
  });
  const attempt: AttemptEvent = {
    id: input.id ?? createUuid(),
    userId,
    ownerKey,
    planId,
    wordId: input.wordId,
    vocabularyKind: input.vocabularyKind ?? "core",
    trainingDate: input.trainingDate ?? null,
    phase,
    isFirstAttempt,
    canonicalSlot,
    answer: input.answer,
    normalizedAnswer: input.normalizedAnswer ?? normalizeTerm(input.answer),
    outcome: input.outcome,
    uncertain: input.uncertain ?? false,
    masteredRequested: Boolean(input.masteredRequested && input.outcome === "correct" && !input.uncertain && input.answer.trim()),
    acceptedVariant: input.acceptedVariant ?? null,
    elapsedMs: Math.max(0, Math.round(input.elapsedMs ?? 0)),
    deviceId: input.deviceId,
    clientCreatedAt: createdAt,
    serverCreatedAt: null,
  };

  return database.transaction(
    "rw",
    [
      database.attempts,
      database.settings,
      database.masteryEvents,
      database.masteryStates,
      database.outbox,
    ],
    async () => {
      if (canonicalSlot) {
        const invalid = new Set((await database.settings.where("ownerKey").equals(ownerKey).toArray()).filter(s=>s.key.startsWith("invalid:")).map(s=>s.key.slice(8)));
        const prior = await database.attempts
          .where("canonicalSlot")
          .equals(canonicalSlot)
          .filter(a=>!invalid.has(a.id)).first();
        if (prior) {
          return { attempt: prior, duplicate: true, masteryEvent: null };
        }
      }

      await database.attempts.add(attempt);
      await queueIfAuthenticated(
        database,
        userId,
        "attempt",
        attempt.id,
        attempt,
        createdAt,
      );

      let masteryEvent: MasteryEvent | null = null;
      if (attempt.masteredRequested && attempt.outcome === "correct") {
        masteryEvent = await appendMasteryEventInTransaction(
          {
            userId,
            wordId: attempt.wordId,
            action: "mastered",
            deviceId: attempt.deviceId,
            clientCreatedAt: createdAt,
          },
          database,
        );
      }

      return { attempt, duplicate: false, masteryEvent };
    },
  );
}

export interface AppendMasteryEventInput {
  id?: string;
  userId?: string | null;
  wordId: string;
  action: MasteryAction;
  expectedVersion?: number;
  deviceId: string;
  clientCreatedAt?: string;
}

async function appendMasteryEventInTransaction(
  input: AppendMasteryEventInput,
  database: DictationDatabase,
): Promise<MasteryEvent> {
  const userId = input.userId ?? null;
  const ownerKey = ownerKeyFor(userId);
  const stateId = masteryStateId(userId, input.wordId);
  const current = await database.masteryStates.get(stateId);
  const currentVersion = current?.version ?? 0;
  if (
    input.expectedVersion !== undefined &&
    input.expectedVersion !== currentVersion
  ) {
    throw new VersionConflictError(input.expectedVersion, currentVersion);
  }

  const createdAt = input.clientCreatedAt ?? new Date().toISOString();
  const event: MasteryEvent = {
    id: input.id ?? createUuid(),
    userId,
    ownerKey,
    wordId: input.wordId,
    action: input.action,
    expectedVersion: currentVersion,
    resultingVersion: currentVersion + 1,
    deviceId: input.deviceId,
    clientCreatedAt: createdAt,
    serverCreatedAt: null,
  };
  const state: MasteryState = {
    id: stateId,
    userId,
    ownerKey,
    wordId: input.wordId,
    isMastered: input.action === "mastered",
    version: event.resultingVersion,
    lastEventId: event.id,
    updatedAt: createdAt,
  };

  await database.masteryEvents.add(event);
  await database.masteryStates.put(state);
  await queueIfAuthenticated(
    database,
    userId,
    "mastery",
    event.id,
    event,
    createdAt,
  );
  return event;
}

export async function appendMasteryEvent(
  input: AppendMasteryEventInput,
  database: DictationDatabase = db,
): Promise<MasteryEvent> {
  return database.transaction(
    "rw",
    [database.masteryEvents, database.masteryStates, database.outbox],
    () => appendMasteryEventInTransaction(input, database),
  );
}

export async function mergePersonal(incoming:PersonalWord,database:DictationDatabase=db) {
  const canonical=identity(incoming.term);
  const existing=await database.personalWords.where("[ownerKey+canonical]").equals([incoming.ownerKey,canonical]).first();
  const prior=existing;
  if(prior && prior.id===incoming.id && prior.updatedAt>incoming.updatedAt && incoming.version!==1)return prior;
  const incomingWins=!prior || prior.updatedAt < incoming.updatedAt ||
    (prior.updatedAt === incoming.updatedAt && JSON.stringify(prior.term)<JSON.stringify(incoming.term));
  const latest=incomingWins ? incoming : prior!;
  const other=incomingWins ? prior : incoming;
  const id=existing?.id ?? incoming.id;
  const merged:PersonalWord={...latest,id,canonical,normalizedTerm:canonical,
    acceptedVariants:unique([...variants(canonical),...latest.acceptedVariants,...other?.acceptedVariants??[]]),
    aliases:unique([...(latest.aliases??[]),...(other?.aliases??[]),incoming.id]).filter(a=>a!==id),
    related:unique([...(latest.related??[]),...(other?.related??[])]),
    audioKey:latest.audioKey||other?.audioKey};
  if(other && (other.id!==latest.id || other.createdAt!==latest.createdAt && latest.version===1)){
    for(const k of ["notes","chineseDefinition","englishDefinition","partOfSpeech"] as const)
      merged[k]=combine(latest[k],other[k]);
  }
  if(JSON.stringify(existing)!==JSON.stringify(merged))await database.personalWords.put(merged);
  return merged;
}

export interface UpsertPersonalWordInput {
  source?:string;
  related?:string[];
  raw?:string;
  audioKey?:string;
  id?: string;
  userId?: string | null;
  term: string;
  ipa?: string | null;
  partOfSpeech?: string | null;
  englishDefinition?: string | null;
  chineseDefinition?: string | null;
  acceptedVariants?: string[];
  notes?: string | null;
  deletedAt?: string | null;
  updatedAt?: string;
}

export async function upsertPersonalWord(
  input: UpsertPersonalWordInput,
  database: DictationDatabase = db,
): Promise<PersonalWord> {
  const userId = input.userId ?? null;
  const ownerKey = ownerKeyFor(userId);
  const now = input.updatedAt ?? new Date().toISOString();
  const canonical=identity(input.term);
  if (!canonical || coreByKey.has(canonical)) throw new Error("Already in core vocabulary");
  return database.transaction(
    "rw",
    [database.personalWords, database.outbox],
    async () => {
      const match = await database.personalWords.where("[ownerKey+canonical]").equals([ownerKey,canonical]).first();
      const id=match?.id ?? input.id ?? stableId(userId??createUuid(),canonical);
      if(input.id && input.id!==id) throw new Error("已存在相同词条");
      const previous=match ?? await database.personalWords.get(id);
      if(previous && previous.ownerKey!==ownerKey) throw new Error("Owner mismatch");
      const word: PersonalWord = {
        id,
        userId,
        ownerKey,
        term: input.term.trim(),
        normalizedTerm: canonical, canonical,
        aliases:previous?.aliases, source:input.source??previous?.source,
        related:input.related??previous?.related,raw:input.raw??previous?.raw,
        audioKey:input.audioKey??previous?.audioKey,
        ipa: input.ipa ?? null,
        partOfSpeech: input.partOfSpeech ?? null,
        englishDefinition: input.englishDefinition ?? null,
        chineseDefinition: input.chineseDefinition ?? null,
        acceptedVariants: unique([...variants(canonical),...(input.acceptedVariants ?? []).map(normalizeTerm)]),
        notes: input.notes ?? null,
        createdAt: previous?.createdAt ?? now,
        updatedAt: now,
        deletedAt: input.deletedAt ?? null,
        version: (previous?.version ?? 0) + 1,
      };
      await database.personalWords.put(word);
      await queueIfAuthenticated(
        database,
        userId,
        "personal_word",
        word.id,
        word,
        now,
      );
      return word;
    },
  );
}

export async function putSetting(
  key: string,
  value: unknown,
  userId: string | null = null,
  database: DictationDatabase = db,
): Promise<UserSetting> {
  const ownerKey = ownerKeyFor(userId);
  const updatedAt = new Date().toISOString();
  const setting: UserSetting = {
    id: settingId(userId, key),
    userId,
    ownerKey,
    key,
    value,
    updatedAt,
  };
  await database.transaction(
    "rw",
    [database.settings, database.outbox],
    async () => {
      await database.settings.put(setting);
      await queueIfAuthenticated(
        database,
        userId,
        "setting",
        setting.id,
        setting,
        updatedAt,
      );
    },
  );
  return setting;
}

export interface ClaimLocalDataReport {
  plans: number;
  attempts: number;
  masteryEvents: number;
  personalWords: number;
  settings: number;
}

/**
 * One-time ownership migration used after a guest signs in. Call it after the
 * first cloud pull so an existing server plan remains authoritative. Nothing
 * is sent until the normal sync engine drains the generated outbox records.
 */
export async function claimLocalDataForUser(
  userId: string,
  database: DictationDatabase = db,
  sourceOwner = LOCAL_OWNER_KEY,
): Promise<ClaimLocalDataReport> {
  if (!userId) throw new Error("A user id is required to claim local data.");
  const report: ClaimLocalDataReport = {
    plans: 0,
    attempts: 0,
    masteryEvents: 0,
    personalWords: 0,
    settings: 0,
  };
  await database.transaction(
    "rw",
    [
      database.dailyPlans,
      database.attempts,
      database.masteryEvents,
      database.masteryStates,
      database.personalWords,
      database.settings,
      database.outbox,
    ],
    async () => {
      if (sourceOwner === userId) return;
      if (sourceOwner !== LOCAL_OWNER_KEY) await database.outbox.where("ownerKey").equals(sourceOwner).delete();
      const planIdMap = new Map<string, string>();
      const localPlans = await database.dailyPlans
        .where("ownerKey")
        .equals(sourceOwner)
        .toArray();
      for (const plan of localPlans) {
        const targetId = dailyPlanId(userId, plan.trainingDate);
        const existing = await database.dailyPlans
          .where("[ownerKey+trainingDate]")
          .equals([userId, plan.trainingDate])
          .first();
        const claimed: DailyPlan = existing ?? {
          ...plan,
          id: targetId,
          userId,
          ownerKey: userId,
          updatedAt: new Date().toISOString(),
        };
        if (!existing) await database.dailyPlans.add(claimed);
        planIdMap.set(plan.id, claimed.id);
        await database.dailyPlans.delete(plan.id);
        await queueIfAuthenticated(
          database,
          userId,
          "daily_plan",
          claimed.id,
          claimed,
          claimed.createdAt,
        );
        report.plans += 1;
      }

      const localAttempts = await database.attempts
        .where("ownerKey")
        .equals(sourceOwner)
        .toArray();
      for (const attempt of localAttempts) {
        const planId = attempt.planId
          ? (planIdMap.get(attempt.planId) ?? attempt.planId)
          : null;
        const claimed: AttemptEvent = {
          ...attempt,
          userId,
          ownerKey: userId,
          planId,
          canonicalSlot: canonicalSlotFor({
            ownerKey: userId,
            planId,
            wordId: attempt.wordId,
            phase: attempt.phase,
            isFirstAttempt: attempt.isFirstAttempt,
          }),
        };
        await database.attempts.put(claimed);
        await queueIfAuthenticated(
          database,
          userId,
          "attempt",
          claimed.id,
          claimed,
          claimed.clientCreatedAt,
        );
        report.attempts += 1;
      }

      const localMastery = await database.masteryEvents
        .where("ownerKey")
        .equals(sourceOwner)
        .toArray();
      for (const event of localMastery) {
        const claimed: MasteryEvent = {
          ...event,
          userId,
          ownerKey: userId,
        };
        await database.masteryEvents.put(claimed);
        await queueIfAuthenticated(
          database,
          userId,
          "mastery",
          claimed.id,
          claimed,
          claimed.clientCreatedAt,
        );
        report.masteryEvents += 1;
      }
      await database.masteryStates
        .where("ownerKey")
        .equals(sourceOwner)
        .delete();
      if (localMastery.length) {
        const userEvents = await database.masteryEvents
          .where("ownerKey")
          .equals(userId)
          .toArray();
        const states = rebuildMasteryStatesFromEvents(userEvents);
        await database.masteryStates.where("ownerKey").equals(userId).delete();
        if (states.length) await database.masteryStates.bulkAdd(states);
      }

      const localWords = await database.personalWords
        .where("ownerKey")
        .equals(sourceOwner)
        .toArray();
      for (const word of localWords) {
        const claimed = await mergePersonal({ ...word, userId, ownerKey: userId },database);
        if(claimed.id!==word.id) await database.personalWords.delete(word.id);
        await queueIfAuthenticated(
          database,
          userId,
          "personal_word",
          claimed.id,
          claimed,
          claimed.updatedAt,
        );
        report.personalWords += 1;
      }

      const localSettings = await database.settings
        .where("ownerKey")
        .equals(sourceOwner)
        .toArray();
      for (const setting of localSettings) {
        const claimed: UserSetting = {
          ...setting,
          id: settingId(userId, setting.key),
          userId,
          ownerKey: userId,
        };
        await database.settings.delete(setting.id);
        const existing = await database.settings.get(claimed.id);
        if (!existing || existing.updatedAt <= claimed.updatedAt) {
          await database.settings.put(claimed);
        }
        await queueIfAuthenticated(
          database,
          userId,
          "setting",
          claimed.id,
          claimed,
          claimed.updatedAt,
        );
        report.settings += 1;
      }
    },
  );
  return report;
}

/**
 * Returns one scoring attempt for each daily-first slot. A server-confirmed
 * event wins; otherwise the earliest local event wins. Superseded concurrent
 * events remain in the immutable audit log but do not affect statistics.
 */
export function selectCanonicalAttempts(
  attempts: readonly AttemptEvent[],
): AttemptEvent[] {
  const grouped = new Map<string, AttemptEvent>();
  const ungrouped: AttemptEvent[] = [];
  for (const attempt of attempts) {
    if (!attempt.canonicalSlot) {
      ungrouped.push(attempt);
      continue;
    }
    const current = grouped.get(attempt.canonicalSlot);
    if (!current || compareCanonicalAttempt(attempt, current) < 0) {
      grouped.set(attempt.canonicalSlot, attempt);
    }
  }
  return [...grouped.values(), ...ungrouped].sort((left, right) =>
    left.clientCreatedAt.localeCompare(right.clientCreatedAt),
  );
}

function compareCanonicalAttempt(left: AttemptEvent, right: AttemptEvent): number {
  const leftConfirmed = left.serverCreatedAt !== null;
  const rightConfirmed = right.serverCreatedAt !== null;
  if (leftConfirmed !== rightConfirmed) return leftConfirmed ? -1 : 1;
  const leftTime = left.serverCreatedAt ?? left.clientCreatedAt;
  const rightTime = right.serverCreatedAt ?? right.clientCreatedAt;
  const timeOrder = leftTime.localeCompare(rightTime);
  return timeOrder || left.id.localeCompare(right.id);
}

export function rebuildMasteryStatesFromEvents(
  events: readonly MasteryEvent[],
): MasteryState[] {
  const latest = new Map<string, MasteryEvent>();
  for (const event of events) {
    const key = `${event.ownerKey}|${event.wordId}`;
    const current = latest.get(key);
    if (!current || compareMasteryEvent(event, current) > 0) {
      latest.set(key, event);
    }
  }
  return [...latest.values()].map((event) => ({
    id: masteryStateId(event.userId, event.wordId),
    userId: event.userId,
    ownerKey: event.ownerKey,
    wordId: event.wordId,
    isMastered: event.action === "mastered",
    version: event.resultingVersion,
    lastEventId: event.id,
    updatedAt: event.serverCreatedAt ?? event.clientCreatedAt,
  }));
}

function compareMasteryEvent(left: MasteryEvent, right: MasteryEvent): number {
  if (left.resultingVersion !== right.resultingVersion) {
    return left.resultingVersion - right.resultingVersion;
  }
  const leftTime = left.serverCreatedAt ?? left.clientCreatedAt;
  const rightTime = right.serverCreatedAt ?? right.clientCreatedAt;
  return leftTime.localeCompare(rightTime) || left.id.localeCompare(right.id);
}
