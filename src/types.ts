import type { WordAudio } from "./lib/audio";

export interface AccentMetadata {
  meaningfulContrast: boolean;
  accents: string[];
  note: string;
}

export interface CoreVocabularyEntry {
  id: string;
  originalNumber: number;
  term: string;
  entryType: "core" | "personal";
  englishDefinition?: string;
  dailyTrainingEligible: true;
  pdfPage: number;
  ipaRaw: string | null;
  ipaUs: string;
  ipaUk?: string;
  partOfSpeechRaw: string | null;
  chineseRaw: string;
  references: {
    raw: string;
    parsed: string[];
  };
  acceptedSpellings: string[];
  spellingSplit: string;
  spellingNote: string;
  accent: AccentMetadata | null;
  audioStatus: "packaged" | "fallback" | "missing";
  audio?: WordAudio;
  correctionNotes: string[];
}

export interface VocabularyDocument {
  schemaVersion: number;
  title: string;
  source: {
    document: string;
    coreCount: number;
    pdfPages: number[];
    notes: string;
  };
  audioDefaults: Record<string, unknown>;
  coreVocabulary: CoreVocabularyEntry[];
}

export type AppRoute = "home" | "dictation" | "risk" | "vocabulary" | "progress" | "settings";
