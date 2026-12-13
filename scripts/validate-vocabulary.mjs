import { access, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataPath = path.resolve(here, "../src/data/vocabulary.json");
const vocabulary = JSON.parse(await readFile(dataPath, "utf8"));
const entries = vocabulary.coreVocabulary;
const errors = [];

const assert = (condition, message) => {
  if (!condition) errors.push(message);
};

assert(Array.isArray(entries), "coreVocabulary must be an array");
assert(vocabulary.source?.coreCount === 179, "source.coreCount must equal 179");
assert(entries?.length === 179, `expected 179 entries, received ${entries?.length ?? "none"}`);
assert(vocabulary.referenceVocabularyPolicy?.dailyTrainingEligible === false, "reference vocabulary must be excluded from daily training");
assert(vocabulary.referenceVocabularyPolicy?.countsTowardCoreDenominator === false, "reference vocabulary must not count toward the 179 denominator");

if (Array.isArray(entries)) {
  const ids = new Set();
  const numbers = new Set();
  const terms = new Set();

  for (const [index, entry] of entries.entries()) {
    const expectedNumber = index + 1;
    const expectedId = `core-${String(expectedNumber).padStart(3, "0")}`;
    const expectedPage = expectedNumber <= 25 ? 2 : expectedNumber <= 51 ? 3 : expectedNumber <= 79 ? 4 : expectedNumber <= 107 ? 5 : expectedNumber <= 136 ? 6 : expectedNumber <= 164 ? 7 : 8;

    assert(entry.originalNumber === expectedNumber, `entry ${index} must have originalNumber ${expectedNumber}`);
    assert(entry.id === expectedId, `number ${expectedNumber} must have id ${expectedId}`);
    assert(!ids.has(entry.id), `duplicate id: ${entry.id}`);
    assert(!numbers.has(entry.originalNumber), `duplicate original number: ${entry.originalNumber}`);
    assert(typeof entry.term === "string" && entry.term.trim().length > 0, `${entry.id} must have a term`);
    assert(!terms.has(entry.term.toLocaleLowerCase("en")), `duplicate core term: ${entry.term}`);
    assert(entry.entryType === "core", `${entry.id} must be a core entry`);
    assert(entry.dailyTrainingEligible === true, `${entry.id} must be eligible for core daily training`);
    assert(entry.pdfPage === expectedPage, `${entry.id} must map to PDF page ${expectedPage}`);
    assert(Array.isArray(entry.acceptedSpellings) && entry.acceptedSpellings.includes(entry.term), `${entry.id} acceptedSpellings must include the canonical term`);
    assert(/^\/.+\/$/u.test(entry.ipaUs), `${entry.id} must have readable IPA`);
    assert(entry.audioStatus === "packaged", `${entry.id} must identify its packaged UK audio`);
    assert(entry.audio?.preferredAccent === (entry.audio?.assets?.["en-US"] ? "en-US" : "en-GB"), `${entry.id} must prefer available US audio`);
    const ukAsset = entry.audio?.assets?.["en-GB"];
    const ukLocalPath = ukAsset?.fallbackPath ?? ukAsset?.path;
    assert(typeof ukLocalPath === "string" && ukLocalPath.startsWith("audio/uk/"), `${entry.id} must declare local UK audio`);
    if (typeof ukLocalPath === "string") {
      try { await access(path.resolve(here, "../public", ukLocalPath)); }
      catch { errors.push(`${entry.id} UK asset is missing: ${ukLocalPath}`); }
    }
    const usAsset = entry.audio?.assets?.["en-US"];
    if (usAsset) {
      assert(usAsset.kind === "recording", `${entry.id} US audio must be a human recording`);
      assert(usAsset.path.startsWith("https://upload.wikimedia.org/") || usAsset.path.startsWith("audio/us/"), `${entry.id} US recording must have a valid source`);
      if (usAsset.path.startsWith("audio/us/")) {
        try { await access(path.resolve(here, "../public", usAsset.path)); }
        catch { errors.push(`${entry.id} local US asset is missing: ${usAsset.path}`); }
      }
    }
    assert(typeof entry.spellingSplit === "string" && entry.spellingSplit.length > 0, `${entry.id} must have a spelling split`);
    assert(typeof entry.spellingNote === "string" && entry.spellingNote.length > 0, `${entry.id} must have a spelling note`);
    assert(Array.isArray(entry.correctionNotes), `${entry.id} correctionNotes must be an array`);
    assert(entry.references && typeof entry.references.raw === "string", `${entry.id} must preserve the raw reference cell`);
    assert(Array.isArray(entry.references?.parsed), `${entry.id} references.parsed must be an array`);
    entry.references?.parsed?.forEach((reference, referenceIndex) => {
      assert(typeof reference === "string" && reference.trim().length > 0, `${entry.id} reference ${referenceIndex} must be a non-empty string`);
    });

    ids.add(entry.id);
    numbers.add(entry.originalNumber);
    terms.add(entry.term.toLocaleLowerCase("en"));
  }

  for (let number = 1; number <= 179; number += 1) {
    assert(numbers.has(number), `missing original number: ${number}`);
  }
}

if (errors.length > 0) {
  console.error(`Vocabulary validation failed with ${errors.length} error(s):`);
  errors.forEach((error) => console.error(`- ${error}`));
  process.exitCode = 1;
} else {
  const missingIpa = entries.filter((entry) => entry.ipaRaw === null).length;
  const missingPartOfSpeech = entries.filter((entry) => entry.partOfSpeechRaw === null).length;
  console.log(`Validated ${entries.length} core entries (1..179), unique IDs, and reference exclusion.`);
  console.log(`Source gaps preserved without invention: ${missingIpa} IPA field(s), ${missingPartOfSpeech} part-of-speech field(s).`);
}
