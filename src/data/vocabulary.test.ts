import { describe, expect, it } from "vitest";
import vocabulary from "./vocabulary.json";

type VocabularyEntry = {
  id: string;
  originalNumber: number;
  term: string;
  entryType: string;
  dailyTrainingEligible: boolean;
  pdfPage: number;
  ipaRaw: string | null;
  ipaUs: string;
  partOfSpeechRaw: string | null;
  chineseRaw: string;
  references: { raw: string; parsed: string[] };
  acceptedSpellings: string[];
  spellingSplit: string;
  spellingNote: string;
  accent: null | { meaningfulContrast: boolean; accents: string[]; note: string };
  audioStatus: string;
  audio: { preferredAccent: string; assets: Record<string, { path: string; voice: string; kind: string; fallbackPath?: string }> };
  correctionNotes: string[];
};

const entries = vocabulary.coreVocabulary as VocabularyEntry[];

describe("production vocabulary data", () => {
  it("contains every original number from 1 through 179 exactly once", () => {
    expect(entries).toHaveLength(179);
    expect(entries.map((entry) => entry.originalNumber)).toEqual(Array.from({ length: 179 }, (_, index) => index + 1));
  });

  it("uses stable, unique core IDs", () => {
    const ids = entries.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(179);
    expect(ids).toEqual(Array.from({ length: 179 }, (_, index) => `core-${String(index + 1).padStart(3, "0")}`));
  });

  it("keeps PDF reference terms outside the daily core denominator", () => {
    expect(vocabulary.referenceVocabularyPolicy.dailyTrainingEligible).toBe(false);
    expect(vocabulary.referenceVocabularyPolicy.countsTowardCoreDenominator).toBe(false);
    expect(entries.every((entry) => entry.entryType === "core" && entry.dailyTrainingEligible)).toBe(true);
    expect(entries.flatMap((entry) => entry.references.parsed).every((reference) => typeof reference === "string" && reference.length > 0)).toBe(true);
  });

  it("preserves source relationships and conservative enrichment fields", () => {
    for (const entry of entries) {
      expect(entry.references.raw).toBe(entry.references.parsed.join(", "));
      expect(entry.acceptedSpellings).toContain(entry.term);
      expect(entry.spellingSplit.length).toBeGreaterThan(0);
      expect(entry.spellingNote.length).toBeGreaterThan(0);
      expect(entry.audioStatus).toBe("packaged");
      expect(entry.ipaUs).toMatch(/^\/.+\/$/u);
      expect(entry.audio.preferredAccent).toBe(entry.audio.assets["en-US"] ? "en-US" : "en-GB");
      expect(entry.audio.assets["en-GB"].fallbackPath ?? entry.audio.assets["en-GB"].path).toBe(`audio/v11/uk-${entry.id}.mp3`);
      expect(entry.audio.assets["en-US"].path).toBe(`audio/v11/us-${entry.id}.mp3`);
      expect(Array.isArray(entry.correctionNotes)).toBe(true);
    }
  });

  it("uses checked pronunciations for the reported problem words", () => {
    const byTerm = new Map(entries.map((entry) => [entry.term, entry]));
    expect(byTerm.get("refurbish")?.ipaUs).toBe("/ˌriːˈfɝː.bɪʃ/");
    expect(byTerm.get("below")?.ipaUs).toBe("/bɪˈloʊ/");
    expect(byTerm.get("remote")?.ipaUs).toBe("/rɪˈmoʊt/");
    expect(byTerm.get("annual")?.ipaUs).toBe("/ˈæn.ju.əl/");
    expect(byTerm.get("fuel")?.ipaUs).toBe("/ˈfjuː.əl/");
    expect(byTerm.get("statue")?.ipaUs).toBe("/ˈstætʃ.uː/");
    expect(byTerm.get("accurately")?.ipaUs).toBe("/ˈæk.jɚ.ət.li/");
  });

  it("records known UK and US spelling variants without accepting arbitrary errors", () => {
    expect(entries[27].acceptedSpellings).toEqual(["jewellery", "jewelry"]);
    expect(entries[130].acceptedSpellings).toEqual(["organization", "organisation"]);
    expect(entries[131].acceptedSpellings).toEqual(["organize", "organise"]);
    expect(entries[150].acceptedSpellings).toEqual(["specialize in", "specialise in"]);
    expect(entries[173].acceptedSpellings).toEqual(["visualize", "visualise"]);
  });
});
