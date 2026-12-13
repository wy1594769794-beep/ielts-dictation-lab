import { describe, expect, it } from "vitest";
import {
  BACKUP_SCHEMA_VERSION,
  BackupValidationError,
  exportMistakesCsv,
  parseBackup,
  parsePersonalWordImport,
  stringifyBackup,
  type BackupDocument,
} from "./backup";
import {
  type AttemptEvent,
  type MasteryEvent,
  rebuildMasteryStatesFromEvents,
  selectCanonicalAttempts,
} from "./db";

const timestamp = "2026-12-13T08:00:00.000Z";

function attempt(overrides: Partial<AttemptEvent> = {}): AttemptEvent {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    userId: "22222222-2222-4222-8222-222222222222",
    ownerKey: "22222222-2222-4222-8222-222222222222",
    planId: "plan:user:2026-12-13",
    wordId: "core-001",
    vocabularyKind: "core",
    trainingDate: "2026-12-13",
    phase: "daily",
    isFirstAttempt: true,
    canonicalSlot: "user|plan|core-001|daily-first",
    answer: "accomodation",
    normalizedAnswer: "accomodation",
    outcome: "incorrect",
    uncertain: false,
    masteredRequested: false,
    acceptedVariant: null,
    deviceId: "device-a",
    clientCreatedAt: timestamp,
    serverCreatedAt: null,
    ...overrides,
  };
}

function emptyBackup(): BackupDocument {
  return {
    format: "ielts-dictation-lab-backup",
    schemaVersion: BACKUP_SCHEMA_VERSION,
    generatedAt: timestamp,
    appVersion: "1.0.0",
    ownerKey: null,
    data: {
      dailyPlans: [],
      attempts: [],
      masteryEvents: [],
      masteryStates: [],
      personalWords: [],
      settings: [],
    },
  };
}

describe("backup validation", () => {
  it("round-trips a valid backup", () => {
    const backup = emptyBackup();
    backup.data.attempts.push(attempt());
    expect(parseBackup(stringifyBackup(backup))).toEqual(backup);
  });

  it("rejects duplicate immutable event ids", () => {
    const backup = emptyBackup();
    backup.data.attempts.push(attempt(), attempt());
    expect(() => parseBackup(backup)).toThrow(BackupValidationError);
  });
});

describe("canonical first attempts", () => {
  it("counts the server-confirmed concurrent attempt once", () => {
    const local = attempt({ id: "local", clientCreatedAt: "2026-12-13T08:00:00.000Z" });
    const remote = attempt({
      id: "remote",
      answer: "accommodation",
      normalizedAnswer: "accommodation",
      outcome: "correct",
      clientCreatedAt: "2026-12-13T08:00:01.000Z",
      serverCreatedAt: "2026-12-13T08:00:02.000Z",
    });
    const selected = selectCanonicalAttempts([local, remote]);
    expect(selected).toHaveLength(1);
    expect(selected[0].id).toBe("remote");
  });

  it("keeps review attempts separate from the daily canonical slot", () => {
    const daily = attempt();
    const review = attempt({
      id: "review",
      phase: "review",
      isFirstAttempt: false,
      canonicalSlot: null,
    });
    expect(selectCanonicalAttempts([daily, review])).toHaveLength(2);
  });
});

describe("mastery event materialization", () => {
  it("uses the highest accepted version", () => {
    const base: MasteryEvent = {
      id: "master-1",
      userId: "user",
      ownerKey: "user",
      wordId: "core-001",
      action: "mastered",
      expectedVersion: 0,
      resultingVersion: 1,
      deviceId: "device",
      clientCreatedAt: timestamp,
      serverCreatedAt: timestamp,
    };
    const restore: MasteryEvent = {
      ...base,
      id: "restore-2",
      action: "restore",
      expectedVersion: 1,
      resultingVersion: 2,
      clientCreatedAt: "2026-12-14T08:00:00.000Z",
      serverCreatedAt: "2026-12-14T08:00:01.000Z",
    };
    expect(rebuildMasteryStatesFromEvents([restore, base])[0]).toMatchObject({
      isMastered: false,
      version: 2,
      lastEventId: "restore-2",
    });
  });
});

describe("portable imports and exports", () => {
  it("escapes mistake answers in CSV", () => {
    const csv = exportMistakesCsv([attempt({ answer: 'wrong, "quoted"' })]);
    expect(csv).toContain('"wrong, ""quoted"""');
  });

  it("deduplicates personal words while preserving variants", () => {
    const rows = parsePersonalWordImport(
      JSON.stringify([
        { term: "Colour", acceptedVariants: ["color"] },
        { term: " colour ", ipa: "/ˈkʌlə/", variants: "colour | color" },
      ]),
      "json",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ term: "Colour", ipa: "/ˈkʌlə/" });
    expect(rows[0].acceptedVariants).toEqual(["color", "colour"]);
  });

  it("parses quoted CSV fields", () => {
    const rows = parsePersonalWordImport(
      'term,english_definition,notes\r\n"field trip","a school visit","comma, kept"',
      "csv",
    );
    expect(rows[0]).toMatchObject({
      term: "field trip",
      englishDefinition: "a school visit",
      notes: "comma, kept",
    });
  });
});
