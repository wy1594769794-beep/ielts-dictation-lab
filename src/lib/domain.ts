/**
 * Pure domain logic for IELTS Dictation Lab.
 *
 * This module intentionally has no browser, database, or framework dependencies.
 * The UI and sync layers can therefore replay the same immutable events and arrive
 * at the same plan, mastery state, risk level, and daily statistics.
 */

export type VocabularyCategory = "core" | "reference" | "personal";

export interface VocabularyItem {
  id: string;
  term: string;
  category: VocabularyCategory;
  coreNumber?: number;
  acceptedVariants?: readonly string[];
}

export interface AnswerEvaluation {
  isCorrect: boolean;
  normalizedAnswer: string;
  matchedVariant: string | null;
  acceptedAnswers: readonly string[];
}

const APOSTROPHES = /[\u2018\u2019\u201B\u2032\u02BC]/gu;
const DASHES = /[\u2010\u2011\u2012\u2013\u2014\u2212]/gu;

/**
 * Normalizes presentation-only differences without inventing spelling variants.
 * In particular, it does not silently equate forms such as color/colour.
 */
export function normalizeAnswer(value: string): string {
  return value
    .normalize("NFKC")
    .replace(APOSTROPHES, "'")
    .replace(DASHES, "-")
    .trim()
    .replace(/\s+/gu, " ")
    .replace(/\s*-\s*/gu, "-")
    .replace(/\s*'\s*/gu, "'")
    .toLocaleLowerCase("en-US");
}

export function evaluateAnswer(
  answer: string,
  expected: string,
  acceptedVariants: readonly string[] = [],
): AnswerEvaluation {
  const candidates = [expected, ...acceptedVariants];
  const distinctCandidates = candidates.filter(
    (candidate, index) =>
      candidates.findIndex(
        (other) => normalizeAnswer(other) === normalizeAnswer(candidate),
      ) === index,
  );
  const normalizedAnswer = normalizeAnswer(answer);
  const matchedVariant =
    distinctCandidates.find(
      (candidate) => normalizeAnswer(candidate) === normalizedAnswer,
    ) ?? null;

  return {
    isCorrect: matchedVariant !== null,
    normalizedAnswer,
    matchedVariant,
    acceptedAnswers: distinctCandidates,
  };
}

export type DifferenceKind =
  | "match"
  | "missing"
  | "extra"
  | "substitution"
  | "transposition";

export interface EditDifference {
  kind: DifferenceKind;
  /** Zero-based position in the learner's normalized answer. */
  actualIndex: number;
  /** Zero-based position in the expected normalized answer. */
  expectedIndex: number;
  actual: string;
  expected: string;
}

type BacktrackOperation = DifferenceKind | "start";

interface MatrixCell {
  cost: number;
  operation: BacktrackOperation;
  previousActual: number;
  previousExpected: number;
  priority: number;
}

/**
 * Returns a character-level Damerau-Levenshtein alignment. Adjacent reversed
 * letters are represented as one transposition instead of two substitutions.
 */
export function diffAnswer(actualValue: string, expectedValue: string): EditDifference[] {
  const actual = Array.from(normalizeAnswer(actualValue));
  const expected = Array.from(normalizeAnswer(expectedValue));
  const rows = actual.length + 1;
  const columns = expected.length + 1;
  const matrix: MatrixCell[][] = Array.from({ length: rows }, () =>
    Array.from({ length: columns }, () => ({
      cost: Number.POSITIVE_INFINITY,
      operation: "start" as const,
      previousActual: 0,
      previousExpected: 0,
      priority: Number.POSITIVE_INFINITY,
    })),
  );

  matrix[0][0] = {
    cost: 0,
    operation: "start",
    previousActual: 0,
    previousExpected: 0,
    priority: 0,
  };

  for (let actualIndex = 1; actualIndex < rows; actualIndex += 1) {
    matrix[actualIndex][0] = {
      cost: actualIndex,
      operation: "extra",
      previousActual: actualIndex - 1,
      previousExpected: 0,
      priority: 4,
    };
  }

  for (let expectedIndex = 1; expectedIndex < columns; expectedIndex += 1) {
    matrix[0][expectedIndex] = {
      cost: expectedIndex,
      operation: "missing",
      previousActual: 0,
      previousExpected: expectedIndex - 1,
      priority: 3,
    };
  }

  for (let actualIndex = 1; actualIndex < rows; actualIndex += 1) {
    for (let expectedIndex = 1; expectedIndex < columns; expectedIndex += 1) {
      const isMatch = actual[actualIndex - 1] === expected[expectedIndex - 1];
      const candidates: MatrixCell[] = [
        {
          cost: matrix[actualIndex - 1][expectedIndex - 1].cost + (isMatch ? 0 : 1),
          operation: isMatch ? "match" : "substitution",
          previousActual: actualIndex - 1,
          previousExpected: expectedIndex - 1,
          priority: isMatch ? 0 : 2,
        },
        {
          cost: matrix[actualIndex][expectedIndex - 1].cost + 1,
          operation: "missing",
          previousActual: actualIndex,
          previousExpected: expectedIndex - 1,
          priority: 3,
        },
        {
          cost: matrix[actualIndex - 1][expectedIndex].cost + 1,
          operation: "extra",
          previousActual: actualIndex - 1,
          previousExpected: expectedIndex,
          priority: 4,
        },
      ];

      if (
        actualIndex > 1 &&
        expectedIndex > 1 &&
        actual[actualIndex - 2] === expected[expectedIndex - 1] &&
        actual[actualIndex - 1] === expected[expectedIndex - 2]
      ) {
        candidates.push({
          cost: matrix[actualIndex - 2][expectedIndex - 2].cost + 1,
          operation: "transposition",
          previousActual: actualIndex - 2,
          previousExpected: expectedIndex - 2,
          priority: 1,
        });
      }

      candidates.sort(
        (left, right) => left.cost - right.cost || left.priority - right.priority,
      );
      matrix[actualIndex][expectedIndex] = candidates[0];
    }
  }

  const differences: EditDifference[] = [];
  let actualIndex = actual.length;
  let expectedIndex = expected.length;

  while (actualIndex > 0 || expectedIndex > 0) {
    const cell = matrix[actualIndex][expectedIndex];
    switch (cell.operation) {
      case "match":
      case "substitution":
        differences.push({
          kind: cell.operation,
          actualIndex: actualIndex - 1,
          expectedIndex: expectedIndex - 1,
          actual: actual[actualIndex - 1],
          expected: expected[expectedIndex - 1],
        });
        break;
      case "missing":
        differences.push({
          kind: "missing",
          actualIndex,
          expectedIndex: expectedIndex - 1,
          actual: "",
          expected: expected[expectedIndex - 1],
        });
        break;
      case "extra":
        differences.push({
          kind: "extra",
          actualIndex: actualIndex - 1,
          expectedIndex,
          actual: actual[actualIndex - 1],
          expected: "",
        });
        break;
      case "transposition":
        differences.push({
          kind: "transposition",
          actualIndex: actualIndex - 2,
          expectedIndex: expectedIndex - 2,
          actual: actual.slice(actualIndex - 2, actualIndex).join(""),
          expected: expected.slice(expectedIndex - 2, expectedIndex).join(""),
        });
        break;
      case "start":
        actualIndex = 0;
        expectedIndex = 0;
        continue;
    }

    actualIndex = cell.previousActual;
    expectedIndex = cell.previousExpected;
  }

  return differences.reverse();
}

function fnv1a(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export interface DailyPlan {
  id: string;
  trainingDate: string;
  timeZone: string;
  wordIds: readonly string[];
}

export interface CreateDailyPlanInput {
  trainingDate: string;
  vocabulary: readonly VocabularyItem[];
  masteredWordIds?: ReadonlySet<string> | readonly string[];
  timeZone?: string;
}

function asReadonlySet(values: ReadonlySet<string> | readonly string[]): ReadonlySet<string> {
  return values instanceof Set ? values : new Set(values);
}

/**
 * Creates a stable shuffled plan containing every unmastered core word exactly
 * once. Reference and personal vocabulary can never leak into this plan.
 */
export function createDailyPlan({
  trainingDate,
  vocabulary,
  masteredWordIds = [],
  timeZone = "UTC",
}: CreateDailyPlanInput): DailyPlan {
  const mastered = asReadonlySet(masteredWordIds);
  const uniqueCore = new Map<string, VocabularyItem>();

  for (const item of vocabulary) {
    if (item.category === "core" && !mastered.has(item.id) && !uniqueCore.has(item.id)) {
      uniqueCore.set(item.id, item);
    }
  }

  const wordIds = [...uniqueCore.values()]
    .sort(
      (left, right) =>
        (left.coreNumber ?? Number.MAX_SAFE_INTEGER) -
          (right.coreNumber ?? Number.MAX_SAFE_INTEGER) ||
        left.id.localeCompare(right.id),
    )
    .map((item) => item.id);
  const canonicalIds = [...wordIds].sort();
  const seedMaterial = `${trainingDate}|${timeZone}|${canonicalIds.join("|")}`;
  const random = mulberry32(fnv1a(seedMaterial));

  for (let index = wordIds.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [wordIds[index], wordIds[target]] = [wordIds[target], wordIds[index]];
  }

  return {
    id: `daily-${trainingDate}-${fnv1a(seedMaterial).toString(16).padStart(8, "0")}`,
    trainingDate,
    timeZone,
    wordIds,
  };
}

export type AnswerResult = "correct" | "incorrect" | "unknown";
export type AttemptMode = "daily" | "review";

export interface AnswerAttempt {
  id: string;
  wordId: string;
  trainingDate: string;
  occurredAt: string;
  mode: AttemptMode;
  result: AnswerResult;
  uncertain: boolean;
  elapsedMs?: number;
  submittedAnswer?: string;
  expectedAnswer?: string;
}

export interface AttemptPartition {
  firstAttempts: readonly AnswerAttempt[];
  reviewAttempts: readonly AnswerAttempt[];
}

function compareEvents(
  left: Pick<AnswerAttempt, "occurredAt" | "id">,
  right: Pick<AnswerAttempt, "occurredAt" | "id">,
): number {
  return left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id);
}

/**
 * De-duplicates immutable records by ID and keeps one daily first attempt per
 * word/date. Explicit reviews and any later same-day daily submissions remain
 * review attempts and cannot rewrite the first-attempt result.
 */
export function partitionAttempts(attempts: readonly AnswerAttempt[]): AttemptPartition {
  const sorted = [...attempts].sort(compareEvents);
  const seenIds = new Set<string>();
  const seenDailyKeys = new Set<string>();
  const firstAttempts: AnswerAttempt[] = [];
  const reviewAttempts: AnswerAttempt[] = [];

  for (const attempt of sorted) {
    if (seenIds.has(attempt.id)) continue;
    seenIds.add(attempt.id);

    const dailyKey = `${attempt.trainingDate}\u0000${attempt.wordId}`;
    if (attempt.mode === "daily" && !seenDailyKeys.has(dailyKey)) {
      seenDailyKeys.add(dailyKey);
      firstAttempts.push(attempt);
    } else {
      reviewAttempts.push(attempt);
    }
  }

  return { firstAttempts, reviewAttempts };
}

export type RiskLevel =
  | "critical"
  | "high"
  | "unstable"
  | "stable"
  | "mastered"
  | "untested";

export interface RiskAssessment {
  level: RiskLevel;
  recentFirstAttempts: readonly AnswerAttempt[];
  recentErrorLikeCount: number;
  consecutiveCertainCorrectDays: number;
}

export interface ClassifyRiskInput {
  wordId: string;
  attempts: readonly AnswerAttempt[];
  mastered: boolean;
}

function isErrorLike(attempt: AnswerAttempt): boolean {
  return attempt.result === "incorrect" || attempt.result === "unknown";
}

/** Applies the required risk precedence using only daily first attempts. */
export function classifyRisk({
  wordId,
  attempts,
  mastered,
}: ClassifyRiskInput): RiskAssessment {
  if (mastered) {
    return {
      level: "mastered",
      recentFirstAttempts: [],
      recentErrorLikeCount: 0,
      consecutiveCertainCorrectDays: 0,
    };
  }

  const firstAttempts = partitionAttempts(attempts).firstAttempts
    .filter((attempt) => attempt.wordId === wordId)
    .sort(
      (left, right) =>
        right.trainingDate.localeCompare(left.trainingDate) || compareEvents(right, left),
    );

  if (firstAttempts.length === 0) {
    return {
      level: "untested",
      recentFirstAttempts: [],
      recentErrorLikeCount: 0,
      consecutiveCertainCorrectDays: 0,
    };
  }

  const recentFirstAttempts = firstAttempts.slice(0, 5);
  const recentErrorLikeCount = recentFirstAttempts.filter(isErrorLike).length;
  let consecutiveCertainCorrectDays = 0;
  for (const attempt of firstAttempts) {
    if (attempt.result !== "correct" || attempt.uncertain) break;
    consecutiveCertainCorrectDays += 1;
  }

  const twoMostRecentAreErrors =
    recentFirstAttempts.length >= 2 &&
    isErrorLike(recentFirstAttempts[0]) &&
    isErrorLike(recentFirstAttempts[1]);

  let level: RiskLevel;
  if (twoMostRecentAreErrors || recentErrorLikeCount >= 3) {
    level = "critical";
  } else if (recentErrorLikeCount >= 2) {
    level = "high";
  } else if (
    recentErrorLikeCount >= 1 ||
    recentFirstAttempts.some((attempt) => attempt.uncertain) ||
    consecutiveCertainCorrectDays < 3
  ) {
    level = "unstable";
  } else {
    level = "stable";
  }

  return {
    level,
    recentFirstAttempts,
    recentErrorLikeCount,
    consecutiveCertainCorrectDays,
  };
}

export interface DailyMetrics {
  plannedCount: number;
  completedCount: number;
  remainingCount: number;
  firstCorrectCount: number;
  certainCorrectCount: number;
  incorrectCount: number;
  unknownCount: number;
  uncertainCount: number;
  reviewAttemptCount: number;
  firstAttemptAccuracy: number | null;
  certainAccuracy: number | null;
  coverageRate: number;
  elapsedMs: number;
  dailyTrainingCompleted: boolean;
}

export interface CalculateDailyMetricsInput {
  trainingDate: string;
  plannedWordIds: readonly string[];
  attempts: readonly AnswerAttempt[];
}

export function calculateDailyMetrics({
  trainingDate,
  plannedWordIds,
  attempts,
}: CalculateDailyMetricsInput): DailyMetrics {
  const planned = new Set(plannedWordIds);
  const relevantAttempts = attempts.filter(
    (attempt) => attempt.trainingDate === trainingDate && planned.has(attempt.wordId),
  );
  const { firstAttempts, reviewAttempts } = partitionAttempts(relevantAttempts);
  const completedCount = firstAttempts.length;
  const firstCorrectCount = firstAttempts.filter(
    (attempt) => attempt.result === "correct",
  ).length;
  const certainCorrectCount = firstAttempts.filter(
    (attempt) => attempt.result === "correct" && !attempt.uncertain,
  ).length;
  const plannedCount = planned.size;
  const elapsedMs = [...firstAttempts, ...reviewAttempts].reduce(
    (total, attempt) => total + Math.max(0, attempt.elapsedMs ?? 0),
    0,
  );

  return {
    plannedCount,
    completedCount,
    remainingCount: Math.max(0, plannedCount - completedCount),
    firstCorrectCount,
    certainCorrectCount,
    incorrectCount: firstAttempts.filter((attempt) => attempt.result === "incorrect").length,
    unknownCount: firstAttempts.filter((attempt) => attempt.result === "unknown").length,
    uncertainCount: firstAttempts.filter((attempt) => attempt.uncertain).length,
    reviewAttemptCount: reviewAttempts.length,
    firstAttemptAccuracy:
      completedCount === 0 ? null : firstCorrectCount / completedCount,
    certainAccuracy:
      completedCount === 0 ? null : certainCorrectCount / completedCount,
    coverageRate: plannedCount === 0 ? 1 : completedCount / plannedCount,
    elapsedMs,
    dailyTrainingCompleted: completedCount >= plannedCount,
  };
}

export type MasteryEventType = "master" | "restore";

export interface MasteryEvent {
  id: string;
  wordId: string;
  type: MasteryEventType;
  occurredAt: string;
  /** Required for master events; restore events do not need an answer. */
  answeredCorrectly?: boolean;
}

export interface WordMasteryState {
  mastered: boolean;
  changedAt: string;
  eventId: string;
}

export interface MasteryReduction {
  byWordId: ReadonlyMap<string, WordMasteryState>;
  masteredWordIds: ReadonlySet<string>;
  ignoredEventIds: readonly string[];
}

/**
 * Replays mastery changes deterministically. A master action is valid only when
 * attached to a correct answer; restore is the auditable undo operation.
 */
export function reduceMasteryEvents(events: readonly MasteryEvent[]): MasteryReduction {
  const sorted = [...events].sort(
    (left, right) =>
      left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id),
  );
  const seenIds = new Set<string>();
  const byWordId = new Map<string, WordMasteryState>();
  const ignoredEventIds: string[] = [];

  for (const event of sorted) {
    if (seenIds.has(event.id)) continue;
    seenIds.add(event.id);

    if (event.type === "master" && event.answeredCorrectly !== true) {
      ignoredEventIds.push(event.id);
      continue;
    }

    byWordId.set(event.wordId, {
      mastered: event.type === "master",
      changedAt: event.occurredAt,
      eventId: event.id,
    });
  }

  return {
    byWordId,
    masteredWordIds: new Set(
      [...byWordId.entries()]
        .filter(([, state]) => state.mastered)
        .map(([wordId]) => wordId),
    ),
    ignoredEventIds,
  };
}
