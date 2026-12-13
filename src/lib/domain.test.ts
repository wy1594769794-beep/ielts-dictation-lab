import { describe, expect, it } from "vitest";
import {
  calculateDailyMetrics,
  classifyRisk,
  createDailyPlan,
  diffAnswer,
  evaluateAnswer,
  normalizeAnswer,
  partitionAttempts,
  reduceMasteryEvents,
  type AnswerAttempt,
  type VocabularyItem,
} from "./domain";

const makeAttempt = (
  id: string,
  trainingDate: string,
  result: AnswerAttempt["result"],
  overrides: Partial<AnswerAttempt> = {},
): AnswerAttempt => ({
  id,
  wordId: "word-1",
  trainingDate,
  occurredAt: `${trainingDate}T09:00:00.000Z`,
  mode: "daily",
  result,
  uncertain: false,
  ...overrides,
});

describe("answer evaluation", () => {
  it("normalizes harmless typography and whitespace", () => {
    expect(normalizeAnswer("  Mother’s  in–law ")).toBe("mother's in-law");
  });

  it("accepts only explicitly declared spelling variants", () => {
    expect(evaluateAnswer("organisation", "organization", ["organisation"]).isCorrect).toBe(
      true,
    );
    expect(evaluateAnswer("organisation", "organization").isCorrect).toBe(false);
  });

  it("treats a multiword phrase as one complete answer", () => {
    expect(evaluateAnswer("  public   transport ", "public transport").isCorrect).toBe(true);
    expect(evaluateAnswer("transport", "public transport").isCorrect).toBe(false);
  });
});

describe("edit differences", () => {
  it("identifies missing, extra, and substituted letters", () => {
    expect(diffAnswer("acommodation", "accommodation").filter((part) => part.kind !== "match"))
      .toEqual([
        expect.objectContaining({ kind: "missing", expected: "c", actual: "" }),
      ]);
    expect(diffAnswer("accommmodation", "accommodation").filter((part) => part.kind !== "match"))
      .toEqual([
        expect.objectContaining({ kind: "extra", actual: "m", expected: "" }),
      ]);
    expect(diffAnswer("cot", "cat").filter((part) => part.kind !== "match")).toEqual([
      expect.objectContaining({ kind: "substitution", actual: "o", expected: "a" }),
    ]);
  });

  it("reports adjacent reversed letters as a transposition", () => {
    expect(diffAnswer("freind", "friend").filter((part) => part.kind !== "match")).toEqual([
      expect.objectContaining({
        kind: "transposition",
        actual: "ei",
        expected: "ie",
      }),
    ]);
  });
});

describe("daily planning", () => {
  const vocabulary: VocabularyItem[] = [
    ...Array.from({ length: 8 }, (_, index) => ({
      id: `core-${index + 1}`,
      term: `word ${index + 1}`,
      category: "core" as const,
      coreNumber: index + 1,
    })),
    { id: "reference-1", term: "related", category: "reference" },
    { id: "personal-1", term: "mine", category: "personal" },
  ];

  it("includes every unmastered core and personal word exactly once", () => {
    const plan = createDailyPlan({
      trainingDate: "2026-12-13",
      timeZone: "Asia/Singapore",
      vocabulary,
      masteredWordIds: new Set(["core-3", "core-6"]),
    });

    expect(plan.wordIds).toHaveLength(7);
    expect(new Set(plan.wordIds).size).toBe(7);
    expect(new Set(plan.wordIds)).toEqual(
      new Set(["core-1", "core-2", "core-4", "core-5", "core-7", "core-8", "personal-1"]),
    );
  });

  it("is deterministic regardless of source vocabulary order", () => {
    const input = {
      trainingDate: "2026-12-13",
      timeZone: "Asia/Singapore",
      masteredWordIds: ["core-3"],
    } as const;

    const first = createDailyPlan({ ...input, vocabulary });
    const second = createDailyPlan({ ...input, vocabulary: [...vocabulary].reverse() });
    expect(second).toEqual(first);
  });
});

describe("attempt partitioning", () => {
  it("keeps reviews separate from the immutable first result", () => {
    const attempts = [
      makeAttempt("review", "2026-12-13", "correct", {
        occurredAt: "2026-12-13T09:05:00.000Z",
        mode: "review",
      }),
      makeAttempt("first", "2026-12-13", "incorrect"),
      makeAttempt("later-daily", "2026-12-13", "correct", {
        occurredAt: "2026-12-13T09:03:00.000Z",
      }),
      makeAttempt("first", "2026-12-13", "incorrect"),
    ];

    const partitioned = partitionAttempts(attempts);
    expect(partitioned.firstAttempts.map((attempt) => attempt.id)).toEqual(["first"]);
    expect(partitioned.reviewAttempts.map((attempt) => attempt.id)).toEqual([
      "later-daily",
      "review",
    ]);
  });
});

describe("risk classification", () => {
  it("gives mastered and untested states precedence", () => {
    expect(classifyRisk({ wordId: "word-1", attempts: [], mastered: true }).level).toBe(
      "mastered",
    );
    expect(classifyRisk({ wordId: "word-1", attempts: [], mastered: false }).level).toBe(
      "untested",
    );
  });

  it("marks two most recent error-like days critical", () => {
    const attempts = [
      makeAttempt("a", "2026-12-12", "incorrect"),
      makeAttempt("b", "2026-12-13", "unknown"),
      makeAttempt("c", "2026-12-11", "correct"),
    ];
    expect(classifyRisk({ wordId: "word-1", attempts, mastered: false }).level).toBe(
      "critical",
    );
  });

  it("applies high, unstable, and stable thresholds in order", () => {
    const high = [
      makeAttempt("a", "2026-12-09", "incorrect"),
      makeAttempt("b", "2026-12-10", "correct"),
      makeAttempt("c", "2026-12-11", "incorrect"),
      makeAttempt("d", "2026-12-12", "correct"),
      makeAttempt("e", "2026-12-13", "correct"),
    ];
    expect(classifyRisk({ wordId: "word-1", attempts: high, mastered: false }).level).toBe(
      "high",
    );

    const unstable = [
      makeAttempt("u1", "2026-12-11", "correct"),
      makeAttempt("u2", "2026-12-12", "correct", { uncertain: true }),
      makeAttempt("u3", "2026-12-13", "correct"),
    ];
    expect(
      classifyRisk({ wordId: "word-1", attempts: unstable, mastered: false }).level,
    ).toBe("unstable");

    const stable = [
      makeAttempt("old-error", "2026-12-01", "incorrect"),
      makeAttempt("s1", "2026-12-09", "correct"),
      makeAttempt("s2", "2026-12-10", "correct"),
      makeAttempt("s3", "2026-12-11", "correct"),
      makeAttempt("s4", "2026-12-12", "correct"),
      makeAttempt("s5", "2026-12-13", "correct"),
    ];
    const assessment = classifyRisk({
      wordId: "word-1",
      attempts: stable,
      mastered: false,
    });
    expect(assessment.level).toBe("stable");
    expect(assessment.consecutiveCertainCorrectDays).toBe(5);
  });

  it("ignores successful reviews when classifying first-attempt risk", () => {
    const attempts = [
      makeAttempt("first", "2026-12-13", "incorrect"),
      makeAttempt("review", "2026-12-13", "correct", {
        occurredAt: "2026-12-13T10:00:00.000Z",
        mode: "review",
      }),
    ];
    const assessment = classifyRisk({
      wordId: "word-1",
      attempts,
      mastered: false,
    });
    expect(assessment.level).toBe("unstable");
    expect(assessment.recentErrorLikeCount).toBe(1);
  });
});

describe("daily metrics", () => {
  it("uses only first attempts for accuracy while retaining review time", () => {
    const attempts = [
      makeAttempt("one", "2026-12-13", "correct", {
        wordId: "one",
        elapsedMs: 1_000,
      }),
      makeAttempt("two", "2026-12-13", "correct", {
        wordId: "two",
        uncertain: true,
        elapsedMs: 2_000,
      }),
      makeAttempt("three", "2026-12-13", "unknown", {
        wordId: "three",
        elapsedMs: 3_000,
      }),
      makeAttempt("three-review", "2026-12-13", "correct", {
        wordId: "three",
        mode: "review",
        occurredAt: "2026-12-13T10:00:00.000Z",
        elapsedMs: 500,
      }),
      makeAttempt("outside-plan", "2026-12-13", "correct", {
        wordId: "other",
        elapsedMs: 9_000,
      }),
    ];

    expect(
      calculateDailyMetrics({
        trainingDate: "2026-12-13",
        plannedWordIds: ["one", "two", "three"],
        attempts,
      }),
    ).toEqual({
      plannedCount: 3,
      completedCount: 3,
      remainingCount: 0,
      firstCorrectCount: 2,
      certainCorrectCount: 1,
      incorrectCount: 0,
      unknownCount: 1,
      uncertainCount: 1,
      reviewAttemptCount: 1,
      firstAttemptAccuracy: 2 / 3,
      certainAccuracy: 1 / 3,
      coverageRate: 1,
      elapsedMs: 6_500,
      dailyTrainingCompleted: true,
    });
  });

  it("does not fabricate accuracy before testing begins", () => {
    const metrics = calculateDailyMetrics({
      trainingDate: "2026-12-13",
      plannedWordIds: ["one"],
      attempts: [],
    });
    expect(metrics.firstAttemptAccuracy).toBeNull();
    expect(metrics.certainAccuracy).toBeNull();
    expect(metrics.dailyTrainingCompleted).toBe(false);
  });
});

describe("mastery event reduction", () => {
  it("requires a correct answer, supports restore, and is order-independent", () => {
    const events = [
      {
        id: "master-again",
        wordId: "word-1",
        type: "master" as const,
        answeredCorrectly: true,
        occurredAt: "2026-12-13T09:03:00.000Z",
      },
      {
        id: "invalid-master",
        wordId: "word-2",
        type: "master" as const,
        answeredCorrectly: false,
        occurredAt: "2026-12-13T09:00:00.000Z",
      },
      {
        id: "restore",
        wordId: "word-1",
        type: "restore" as const,
        occurredAt: "2026-12-13T09:02:00.000Z",
      },
      {
        id: "first-master",
        wordId: "word-1",
        type: "master" as const,
        answeredCorrectly: true,
        occurredAt: "2026-12-13T09:01:00.000Z",
      },
      {
        id: "first-master",
        wordId: "word-1",
        type: "master" as const,
        answeredCorrectly: true,
        occurredAt: "2026-12-13T09:01:00.000Z",
      },
    ];

    const reduction = reduceMasteryEvents(events);
    expect(reduction.masteredWordIds).toEqual(new Set(["word-1"]));
    expect(reduction.byWordId.get("word-1")).toEqual({
      mastered: true,
      changedAt: "2026-12-13T09:03:00.000Z",
      eventId: "master-again",
    });
    expect(reduction.masteredWordIds.has("word-2")).toBe(false);
    expect(reduction.ignoredEventIds).toEqual(["invalid-master"]);
  });
});
