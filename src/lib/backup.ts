import {
  type AttemptEvent,
  type DailyPlan,
  type MasteryEvent,
  type MasteryState,
  type OutboxEntity,
  type PersonalWord,
  type UserSetting,
  type VocabularyKind,
  type AttemptOutcome,
  type AttemptPhase,
  type MasteryAction,
  DictationDatabase,
  db,
  normalizeTerm, mergePersonal,
  rebuildMasteryStatesFromEvents,
} from "./db";

export const BACKUP_SCHEMA_VERSION = 1 as const;

export interface BackupDocument {
  format: "ielts-dictation-lab-backup";
  schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  generatedAt: string;
  appVersion: string;
  ownerKey: string | null;
  data: {
    dailyPlans: DailyPlan[];
    attempts: AttemptEvent[];
    masteryEvents: MasteryEvent[];
    masteryStates: MasteryState[];
    personalWords: PersonalWord[];
    settings: UserSetting[];
  };
}

export interface RestoreOptions {
  mode?: "merge" | "replace";
  /** Limit a replace operation to this owner. Required for replace mode. */
  ownerKey?: string;
  /** Queue restored user-owned records for idempotent cloud upload. */
  enqueueForSync?: boolean;
}

export interface RestoreReport {
  inserted: number;
  updated: number;
  skipped: number;
  conflicts: string[];
}

export class BackupValidationError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid IELTS Dictation Lab backup:\n${issues.join("\n")}`);
    this.name = "BackupValidationError";
    this.issues = issues;
  }
}

export async function createBackup(
  database: DictationDatabase = db,
  ownerKey: string | null = null,
): Promise<BackupDocument> {
  const filter = <T extends { ownerKey: string }>(records: T[]): T[] =>
    ownerKey === null
      ? records
      : records.filter((record) => record.ownerKey === ownerKey);

  const [dailyPlans, attempts, masteryEvents, masteryStates, personalWords, settings] =
    await Promise.all([
      database.dailyPlans.toArray(),
      database.attempts.toArray(),
      database.masteryEvents.toArray(),
      database.masteryStates.toArray(),
      database.personalWords.toArray(),
      database.settings.toArray(),
    ]);

  return {
    format: "ielts-dictation-lab-backup",
    schemaVersion: BACKUP_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    appVersion: "1.0.0",
    ownerKey,
    data: {
      dailyPlans: filter(dailyPlans),
      attempts: filter(attempts),
      masteryEvents: filter(masteryEvents),
      masteryStates: filter(masteryStates),
      personalWords: filter(personalWords),
      settings: filter(settings),
    },
  };
}

export function stringifyBackup(document: BackupDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

export function downloadBackup(
  document: BackupDocument,
  filename = `ielts-dictation-lab-${document.generatedAt.slice(0, 10)}.json`,
): void {
  downloadText(stringifyBackup(document), filename, "application/json");
}

export function parseBackup(input: string | unknown): BackupDocument {
  let value: unknown = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input) as unknown;
    } catch {
      throw new BackupValidationError(["The file is not valid JSON."]);
    }
  }

  const issues: string[] = [];
  if (!isObject(value)) {
    throw new BackupValidationError(["The backup root must be an object."]);
  }
  if (value.format !== "ielts-dictation-lab-backup") {
    issues.push("format must be 'ielts-dictation-lab-backup'.");
  }
  if (value.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    issues.push(
      `schemaVersion must be ${BACKUP_SCHEMA_VERSION}; received ${String(value.schemaVersion)}.`,
    );
  }
  requireIso(value.generatedAt, "generatedAt", issues);
  if (typeof value.appVersion !== "string") {
    issues.push("appVersion must be a string.");
  }
  if (!(value.ownerKey === null || typeof value.ownerKey === "string")) {
    issues.push("ownerKey must be a string or null.");
  }
  if (!isObject(value.data)) {
    issues.push("data must be an object.");
    throw new BackupValidationError(issues);
  }

  const dailyPlans = validateArray(value.data.dailyPlans, "data.dailyPlans", issues, validatePlan);
  const attempts = validateArray(value.data.attempts, "data.attempts", issues, validateAttempt);
  const masteryEvents = validateArray(
    value.data.masteryEvents,
    "data.masteryEvents",
    issues,
    validateMasteryEvent,
  );
  const masteryStates = validateArray(
    value.data.masteryStates,
    "data.masteryStates",
    issues,
    validateMasteryState,
  );
  const personalWords = validateArray(
    value.data.personalWords,
    "data.personalWords",
    issues,
    validatePersonalWord,
  );
  const settings = validateArray(value.data.settings, "data.settings", issues, validateSetting);

  checkUnique(dailyPlans, "data.dailyPlans", issues);
  checkUnique(attempts, "data.attempts", issues);
  checkUnique(masteryEvents, "data.masteryEvents", issues);
  checkUnique(masteryStates, "data.masteryStates", issues);
  checkUnique(personalWords, "data.personalWords", issues);
  checkUnique(settings, "data.settings", issues);

  if (issues.length) throw new BackupValidationError(issues);

  return {
    format: "ielts-dictation-lab-backup",
    schemaVersion: BACKUP_SCHEMA_VERSION,
    generatedAt: value.generatedAt as string,
    appVersion: value.appVersion as string,
    ownerKey: value.ownerKey as string | null,
    data: {
      dailyPlans: dailyPlans as DailyPlan[],
      attempts: attempts as AttemptEvent[],
      masteryEvents: masteryEvents as MasteryEvent[],
      masteryStates: masteryStates as MasteryState[],
      personalWords: personalWords as PersonalWord[],
      settings: settings as UserSetting[],
    },
  };
}

export async function restoreBackup(
  input: string | unknown,
  options: RestoreOptions = {},
  database: DictationDatabase = db,
): Promise<RestoreReport> {
  const document = parseBackup(input);
  const mode = options.mode ?? "merge";
  if (mode === "replace" && !options.ownerKey) {
    throw new Error("Replace restore requires an explicit ownerKey.");
  }
  if (
    options.ownerKey &&
    [
      ...document.data.dailyPlans,
      ...document.data.attempts,
      ...document.data.masteryEvents,
      ...document.data.masteryStates,
      ...document.data.personalWords,
      ...document.data.settings,
    ].some((record) => record.ownerKey !== options.ownerKey)
  ) {
    throw new Error("Backup contains records owned by a different ownerKey.");
  }

  const report: RestoreReport = {
    inserted: 0,
    updated: 0,
    skipped: 0,
    conflicts: [],
  };
  const conflictedOutboxIds = new Set<string>();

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
      if (mode === "replace") {
        const ownerKey = options.ownerKey as string;
        await Promise.all([
          database.dailyPlans.where("ownerKey").equals(ownerKey).delete(),
          database.attempts.where("ownerKey").equals(ownerKey).delete(),
          database.masteryEvents.where("ownerKey").equals(ownerKey).delete(),
          database.masteryStates.where("ownerKey").equals(ownerKey).delete(),
          database.personalWords.where("ownerKey").equals(ownerKey).delete(),
          database.settings.where("ownerKey").equals(ownerKey).delete(),
          database.outbox.where("ownerKey").equals(ownerKey).delete(),
        ]);
      }

      for (const id of await mergeImmutableRecords(
        database.dailyPlans,
        document.data.dailyPlans.map(plan=>({...plan,wordOrder:[...new Set(plan.wordOrder)]})),
        report,
        "daily plan",
      )) conflictedOutboxIds.add(`daily_plan:${id}`);
      for (const id of await mergeImmutableRecords(
        database.attempts,
        document.data.attempts,
        report,
        "attempt",
        ["serverCreatedAt"],
      )) conflictedOutboxIds.add(`attempt:${id}`);
      for (const id of await mergeImmutableRecords(
        database.masteryEvents,
        document.data.masteryEvents,
        report,
        "mastery event",
        ["serverCreatedAt"],
      )) conflictedOutboxIds.add(`mastery:${id}`);

      for (const word of document.data.personalWords) {
        const existing = await database.personalWords.get(word.id);
        if (!existing) {
          await mergePersonal(word,database);
          report.inserted += 1;
        } else if (word.updatedAt > existing.updatedAt) {
          await mergePersonal(word,database);
          report.updated += 1;
        } else {
          report.skipped += 1;
        }
      }
      for (const setting of document.data.settings) {
        const existing = await database.settings.get(setting.id);
        if (!existing) {
          await database.settings.add(setting);
          report.inserted += 1;
        } else if (setting.updatedAt > existing.updatedAt) {
          await database.settings.put(setting);
          report.updated += 1;
        } else {
          report.skipped += 1;
        }
      }

      const affectedOwners = new Set(
        document.data.masteryEvents.map((event) => event.ownerKey),
      );
      for (const ownerKey of affectedOwners) {
        const events = await database.masteryEvents
          .where("ownerKey")
          .equals(ownerKey)
          .toArray();
        const rebuilt = rebuildMasteryStatesFromEvents(events);
        await database.masteryStates
          .where("ownerKey")
          .equals(ownerKey)
          .delete();
        if (rebuilt.length) await database.masteryStates.bulkAdd(rebuilt);
      }

      if (options.enqueueForSync ?? true) {
        const records: Array<{
          entity: OutboxEntity;
          record: DailyPlan | AttemptEvent | MasteryEvent | PersonalWord | UserSetting;
          timestamp: string;
        }> = [
          ...document.data.dailyPlans.map((record) => ({
            entity: "daily_plan" as const,
            record,
            timestamp: record.createdAt,
          })),
          ...document.data.attempts.map((record) => ({
            entity: "attempt" as const,
            record,
            timestamp: record.clientCreatedAt,
          })),
          ...document.data.masteryEvents.map((record) => ({
            entity: "mastery" as const,
            record,
            timestamp: record.clientCreatedAt,
          })),
          ...document.data.personalWords.map((record) => ({
            entity: "personal_word" as const,
            record,
            timestamp: record.updatedAt,
          })),
          ...document.data.settings.map((record) => ({
            entity: "setting" as const,
            record,
            timestamp: record.updatedAt,
          })),
        ];
        for (const { entity, record, timestamp } of records) {
          if (!record.userId) continue;
          if (conflictedOutboxIds.has(`${entity}:${record.id}`)) continue;
          await database.outbox.put({
            id: `${entity}:${record.id}`,
            ownerKey: record.ownerKey,
            entity,
            recordId: record.id,
            payload: record,
            createdAt: timestamp,
            attemptCount: 0,
            nextAttemptAt: timestamp,
            lastError: null,
          });
        }
      }
    },
  );

  return report;
}

export function exportMistakesCsv(attempts: readonly AttemptEvent[]): string {
  const rows = attempts
    .filter((attempt) => attempt.outcome !== "correct")
    .map((attempt) => [
      attempt.clientCreatedAt,
      attempt.trainingDate ?? "",
      attempt.wordId,
      attempt.outcome,
      attempt.answer,
      attempt.phase,
      attempt.uncertain ? "true" : "false",
    ]);
  return [
    ["timestamp", "training_date", "word_id", "outcome", "answer", "phase", "uncertain"],
    ...rows,
  ]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
}

export function downloadMistakesCsv(
  attempts: readonly AttemptEvent[],
  filename = "ielts-dictation-mistakes.csv",
): void {
  downloadText(exportMistakesCsv(attempts), filename, "text/csv;charset=utf-8");
}

export interface PersonalWordImportRow {
  term: string;
  ipa: string | null;
  partOfSpeech: string | null;
  englishDefinition: string | null;
  chineseDefinition: string | null;
  acceptedVariants: string[];
  notes: string | null;
}

/** Parses a JSON array or CSV personal-word file and deduplicates by term. */
export function parsePersonalWordImport(
  input: string,
  format: "json" | "csv",
  keepDuplicates=false,
): PersonalWordImportRow[] {
  const rawRows: unknown[] =
    format === "json" ? parsePersonalJson(input) : parsePersonalCsv(input);
  if(keepDuplicates)return rawRows.map(personalRowFromUnknown);
  const unique = new Map<string, PersonalWordImportRow>();

  rawRows.forEach((raw, index) => {
    const row = personalRowFromUnknown(raw, index);
    const key = normalizeTerm(row.term);
    if (!key) throw new Error(`Personal word row ${index + 1} has an empty term.`);
    const previous = unique.get(key);
    if (!previous) {
      unique.set(key, row);
      return;
    }
    unique.set(key, {
      ...previous,
      ipa: previous.ipa ?? row.ipa,
      partOfSpeech: previous.partOfSpeech ?? row.partOfSpeech,
      englishDefinition: previous.englishDefinition ?? row.englishDefinition,
      chineseDefinition: previous.chineseDefinition ?? row.chineseDefinition,
      notes: previous.notes ?? row.notes,
      acceptedVariants: [...new Set([...previous.acceptedVariants, ...row.acceptedVariants])],
    });
  });
  return [...unique.values()];
}

function parsePersonalJson(input: string): unknown[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input) as unknown;
  } catch {
    throw new Error("Personal vocabulary JSON is invalid.");
  }
  if (!Array.isArray(parsed)) {
    throw new Error("Personal vocabulary JSON must be an array.");
  }
  return parsed;
}

function parsePersonalCsv(input: string): unknown[] {
  const rows = parseCsv(input);
  if (!rows.length) return [];
  const headers = rows[0].map((header) => normalizeTerm(header).replace(/ /g, "_"));
  return rows.slice(1).filter((row) => row.some(Boolean)).map((row) =>
    Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ""])),
  );
}

function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (char === '"') {
      if (quoted && input[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      row.push(cell.trim());
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && input[index + 1] === "\n") index += 1;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error("CSV contains an unterminated quoted field.");
  if (cell || row.length) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows;
}

function personalRowFromUnknown(raw: unknown, index: number): PersonalWordImportRow {
  if (typeof raw === "string") {
    return {
      term: raw.trim(),
      ipa: null,
      partOfSpeech: null,
      englishDefinition: null,
      chineseDefinition: null,
      acceptedVariants: [],
      notes: null,
    };
  }
  if (!isObject(raw)) throw new Error(`Personal word row ${index + 1} must be an object.`);
  const term = firstString(raw.term, raw.word, raw.phrase);
  if (!term) throw new Error(`Personal word row ${index + 1} is missing term.`);
  const variantsValue = raw.acceptedVariants ?? raw.accepted_variants ?? raw.variants;
  const variants = Array.isArray(variantsValue)
    ? variantsValue.filter((value): value is string => typeof value === "string")
    : typeof variantsValue === "string"
      ? variantsValue.split(/[;|]/).map((value) => value.trim()).filter(Boolean)
      : [];
  return {
    term: term.trim(),
    ipa: nullableString(raw.ipa),
    partOfSpeech: nullableString(raw.partOfSpeech ?? raw.part_of_speech ?? raw.pos),
    englishDefinition: nullableString(
      raw.englishDefinition ?? raw.english_definition ?? raw.definition,
    ),
    chineseDefinition: nullableString(
      raw.chineseDefinition ?? raw.chinese_definition ?? raw.chinese,
    ),
    acceptedVariants: [...new Set(variants.map(normalizeTerm))],
    notes: nullableString(raw.notes),
  };
}

async function mergeImmutableRecords<T extends { id: string }>(
  table: { get: (id: string) => Promise<T | undefined>; add: (record: T) => Promise<unknown> },
  records: readonly T[],
  report: RestoreReport,
  label: string,
  ignoredKeys: string[] = [],
): Promise<string[]> {
  const conflicts: string[] = [];
  for (const record of records) {
    const existing = await table.get(record.id);
    if (!existing) {
      await table.add(record);
      report.inserted += 1;
    } else if (stableJson(existing, ignoredKeys) === stableJson(record, ignoredKeys)) {
      report.skipped += 1;
    } else {
      report.conflicts.push(`${label} ${record.id} has different immutable data.`);
      conflicts.push(record.id);
      report.skipped += 1;
    }
  }
  return conflicts;
}

function stableJson(value: object, ignoredKeys: string[]): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !ignoredKeys.includes(key))
        .sort(([left], [right]) => left.localeCompare(right)),
    ),
  );
}

function validatePlan(value: unknown, path: string, issues: string[]): value is DailyPlan {
  if (!baseOwnedRecord(value, path, issues)) return false;
  requireString(value.trainingDate, `${path}.trainingDate`, issues);
  requireString(value.timezone, `${path}.timezone`, issues);
  requireString(value.seed, `${path}.seed`, issues);
  requireStringArray(value.wordOrder, `${path}.wordOrder`, issues);
  requireIso(value.createdAt, `${path}.createdAt`, issues);
  requireIso(value.updatedAt, `${path}.updatedAt`, issues);
  return true;
}

function validateAttempt(value: unknown, path: string, issues: string[]): value is AttemptEvent {
  if (!baseOwnedRecord(value, path, issues)) return false;
  requireNullableString(value.planId, `${path}.planId`, issues);
  requireString(value.wordId, `${path}.wordId`, issues);
  requireEnum<VocabularyKind>(value.vocabularyKind, ["core", "reference", "personal"], `${path}.vocabularyKind`, issues);
  requireNullableString(value.trainingDate, `${path}.trainingDate`, issues);
  requireEnum<AttemptPhase>(value.phase, ["daily", "review", "personal"], `${path}.phase`, issues);
  requireBoolean(value.isFirstAttempt, `${path}.isFirstAttempt`, issues);
  requireNullableString(value.canonicalSlot, `${path}.canonicalSlot`, issues);
  requireString(value.answer, `${path}.answer`, issues);
  requireString(value.normalizedAnswer, `${path}.normalizedAnswer`, issues);
  requireEnum<AttemptOutcome>(value.outcome, ["correct", "incorrect", "unknown"], `${path}.outcome`, issues);
  requireBoolean(value.uncertain, `${path}.uncertain`, issues);
  requireBoolean(value.masteredRequested, `${path}.masteredRequested`, issues);
  requireNullableString(value.acceptedVariant, `${path}.acceptedVariant`, issues);
  if (value.elapsedMs !== undefined) requireNonNegativeInteger(value.elapsedMs, `${path}.elapsedMs`, issues);
  requireString(value.deviceId, `${path}.deviceId`, issues);
  requireIso(value.clientCreatedAt, `${path}.clientCreatedAt`, issues);
  requireNullableIso(value.serverCreatedAt, `${path}.serverCreatedAt`, issues);
  return true;
}

function validateMasteryEvent(value: unknown, path: string, issues: string[]): value is MasteryEvent {
  if (!baseOwnedRecord(value, path, issues)) return false;
  requireString(value.wordId, `${path}.wordId`, issues);
  requireEnum<MasteryAction>(value.action, ["mastered", "restore"], `${path}.action`, issues);
  requireNonNegativeInteger(value.expectedVersion, `${path}.expectedVersion`, issues);
  requireNonNegativeInteger(value.resultingVersion, `${path}.resultingVersion`, issues);
  requireString(value.deviceId, `${path}.deviceId`, issues);
  requireIso(value.clientCreatedAt, `${path}.clientCreatedAt`, issues);
  requireNullableIso(value.serverCreatedAt, `${path}.serverCreatedAt`, issues);
  return true;
}

function validateMasteryState(value: unknown, path: string, issues: string[]): value is MasteryState {
  if (!baseOwnedRecord(value, path, issues)) return false;
  requireString(value.wordId, `${path}.wordId`, issues);
  requireBoolean(value.isMastered, `${path}.isMastered`, issues);
  requireNonNegativeInteger(value.version, `${path}.version`, issues);
  requireString(value.lastEventId, `${path}.lastEventId`, issues);
  requireIso(value.updatedAt, `${path}.updatedAt`, issues);
  return true;
}

function validatePersonalWord(value: unknown, path: string, issues: string[]): value is PersonalWord {
  if (!baseOwnedRecord(value, path, issues)) return false;
  requireString(value.term, `${path}.term`, issues);
  requireString(value.normalizedTerm, `${path}.normalizedTerm`, issues);
  requireNullableString(value.ipa, `${path}.ipa`, issues);
  requireNullableString(value.partOfSpeech, `${path}.partOfSpeech`, issues);
  requireNullableString(value.englishDefinition, `${path}.englishDefinition`, issues);
  requireNullableString(value.chineseDefinition, `${path}.chineseDefinition`, issues);
  requireStringArray(value.acceptedVariants, `${path}.acceptedVariants`, issues);
  requireNullableString(value.notes, `${path}.notes`, issues);
  requireIso(value.createdAt, `${path}.createdAt`, issues);
  requireIso(value.updatedAt, `${path}.updatedAt`, issues);
  requireNullableIso(value.deletedAt, `${path}.deletedAt`, issues);
  requireNonNegativeInteger(value.version, `${path}.version`, issues);
  return true;
}

function validateSetting(value: unknown, path: string, issues: string[]): value is UserSetting {
  if (!baseOwnedRecord(value, path, issues)) return false;
  requireString(value.key, `${path}.key`, issues);
  if (!("value" in value)) issues.push(`${path}.value is required.`);
  requireIso(value.updatedAt, `${path}.updatedAt`, issues);
  return true;
}

function baseOwnedRecord(
  value: unknown,
  path: string,
  issues: string[],
): value is Record<string, unknown> & { id: string; ownerKey: string } {
  if (!isObject(value)) {
    issues.push(`${path} must be an object.`);
    return false;
  }
  requireString(value.id, `${path}.id`, issues);
  requireString(value.ownerKey, `${path}.ownerKey`, issues);
  requireNullableString(value.userId, `${path}.userId`, issues);
  return true;
}

function validateArray<T>(
  value: unknown,
  path: string,
  issues: string[],
  validate: (item: unknown, itemPath: string, itemIssues: string[]) => item is T,
): T[] {
  if (!Array.isArray(value)) {
    issues.push(`${path} must be an array.`);
    return [];
  }
  return value.filter((item, index): item is T =>
    validate(item, `${path}[${index}]`, issues),
  );
}

function checkUnique(
  records: readonly { id: string }[],
  path: string,
  issues: string[],
): void {
  const seen = new Set<string>();
  for (const record of records) {
    if (seen.has(record.id)) issues.push(`${path} contains duplicate id ${record.id}.`);
    seen.add(record.id);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, path: string, issues: string[]): void {
  if (typeof value !== "string" || !value.length) issues.push(`${path} must be a non-empty string.`);
}

function requireNullableString(value: unknown, path: string, issues: string[]): void {
  if (!(value === null || typeof value === "string")) issues.push(`${path} must be a string or null.`);
}

function requireStringArray(value: unknown, path: string, issues: string[]): void {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    issues.push(`${path} must be an array of strings.`);
  }
}

function requireBoolean(value: unknown, path: string, issues: string[]): void {
  if (typeof value !== "boolean") issues.push(`${path} must be a boolean.`);
}

function requireNonNegativeInteger(value: unknown, path: string, issues: string[]): void {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    issues.push(`${path} must be a non-negative integer.`);
  }
}

function requireIso(value: unknown, path: string, issues: string[]): void {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    issues.push(`${path} must be an ISO date-time string.`);
  }
}

function requireNullableIso(value: unknown, path: string, issues: string[]): void {
  if (value !== null) requireIso(value, path, issues);
}

function requireEnum<T extends string>(
  value: unknown,
  accepted: readonly T[],
  path: string,
  issues: string[],
): void {
  if (typeof value !== "string" || !accepted.includes(value as T)) {
    issues.push(`${path} must be one of: ${accepted.join(", ")}.`);
  }
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function firstString(...values: unknown[]): string | null {
  return values.find((value): value is string => typeof value === "string" && value.trim().length > 0) ?? null;
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function downloadText(content: string, filename: string, type: string): void {
  if (typeof document === "undefined") throw new Error("Downloads require a browser context.");
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
