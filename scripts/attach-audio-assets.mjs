import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const vocabularyPath = resolve(root, "src/data/vocabulary.json");
const audioRoot = resolve(root, "public/audio");
const document = JSON.parse(readFileSync(vocabularyPath, "utf8"));

document.audioDefaults = {
  preferredAccent: "en-US",
  status: "packaged",
  fallback: "Web Speech API",
  provenance: {
    "en-US": "Microsoft Zira Desktop system speech, generated locally during development",
    "en-GB": "Microsoft Hazel OneCore system speech, generated locally for reviewed accent contrasts"
  },
  note: "Packaged system speech keeps daily training offline. Web Speech is used only when an asset cannot be decoded."
};

for (const entry of document.coreVocabulary) {
  const usRelative = `audio/us/${entry.id}.wav`;
  const usAbsolute = resolve(audioRoot, "us", `${entry.id}.wav`);
  if (!existsSync(usAbsolute)) throw new Error(`Missing US asset: ${entry.id}`);

  const assets = {
    "en-US": {
      path: usRelative,
      label: "US",
      voice: "Microsoft Zira Desktop",
      kind: "packaged-system-tts"
    }
  };

  if (entry.accent?.meaningfulContrast) {
    const ukRelative = `audio/uk/${entry.id}.wav`;
    const ukAbsolute = resolve(audioRoot, "uk", `${entry.id}.wav`);
    if (!existsSync(ukAbsolute)) throw new Error(`Missing UK asset: ${entry.id}`);
    assets["en-GB"] = {
      path: ukRelative,
      label: "UK",
      voice: "Microsoft Hazel",
      kind: "packaged-system-tts"
    };
  }

  entry.audioStatus = "packaged";
  entry.audio = {
    preferredAccent: "en-US",
    assets,
    fallback: {
      kind: "web-speech",
      requiresInstalledVoice: true
    }
  };
}

writeFileSync(vocabularyPath, `${JSON.stringify(document, null, 2)}\n`, "utf8");
console.log(`Attached packaged audio metadata to ${document.coreVocabulary.length} entries.`);
