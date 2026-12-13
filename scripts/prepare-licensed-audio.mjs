import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const vocabularyPath = resolve('src/data/vocabulary.json');
const document = JSON.parse(readFileSync(vocabularyPath, 'utf8'));
const resolvedPath = resolve('tmp/audio-resolved.json');
const resolved = existsSync(resolvedPath) ? JSON.parse(readFileSync(resolvedPath, 'utf8')) : {};
const downloads = [];
const credits = [];
const accents = [
  { code: 'en-US', path: 'us', marker: /(?:-us|--_us_|en-us)/i },
  { code: 'en-GB', path: 'uk', marker: /(?:-uk|-gb|--_gb_|en-uk|en-gb)/i },
];
const incompatibleReadings = new Set([
  'core-014:en-GB', // export is a verb; this recording is the noun
  'core-056:en-US', // associate recording is the noun/adjective
  'core-086:en-US', // decrease recording lacks a sense label
  'core-094:en-US', // update recording lacks a sense label
  'core-094:en-GB',
  'core-107:en-US', // entrance here is the noun
  'core-142:en-US', // discount recordings are verbs; PDF entry is a noun
  'core-142:en-GB',
  'core-170:en-US', // less typical second-stress variant
]);

for (const entry of document.coreVocabulary) {
  const cached = resolve(`tmp/dictionary-api/${entry.id}.json`);
  const phonetics = existsSync(cached)
    ? JSON.parse(readFileSync(cached, 'utf8')).flatMap((item) => item.phonetics ?? [])
    : [];
  const assets = {};
  for (const { code, path, marker } of accents) {
    const phonetic = !incompatibleReadings.has(`${entry.id}:${code}`) && phonetics.find((item) => item.audio?.endsWith('.mp3') && marker.test(item.audio)
      && (entry.id !== 'core-011' || code !== 'en-US' || item.audio.includes('-verb.'))
      && item.sourceUrl?.startsWith('https://commons.wikimedia.org/') && item.license?.url);
    if (phonetic) {
      const destination = `audio/${path}/${entry.id}.mp3`;
      const pageId = new URL(phonetic.sourceUrl).searchParams.get('curid');
      const remoteUrl = resolved[pageId];
      const localAvailable = existsSync(resolve(`public/${destination}`));
      downloads.push({ sourceUrl: phonetic.sourceUrl, path: `public/${destination}`, id: entry.id, term: entry.term });
      credits.push({ id: entry.id, term: entry.term, accent: code, sourceUrl: phonetic.sourceUrl,
        license: phonetic.license.name, licenseUrl: phonetic.license.url });
      if (localAvailable || remoteUrl) {
        assets[code] = { path: localAvailable ? destination : remoteUrl,
          ...(code === 'en-GB' ? { fallbackPath: `audio/uk/${entry.id}.wav` } : {}),
          label: code === 'en-US' ? 'US · 真人录音' : 'UK · 真人录音',
          voice: 'Wikimedia Commons recording', kind: 'recording' };
      } else if (code === 'en-GB') {
        assets[code] = { path: `audio/uk/${entry.id}.wav`, label: 'UK · 合成语音',
          voice: 'Microsoft Hazel', kind: 'packaged-system-tts' };
      }
    } else if (code === 'en-GB') {
      assets[code] = { path: `audio/uk/${entry.id}.wav`, label: 'UK · 合成语音',
        voice: 'Microsoft Hazel', kind: 'packaged-system-tts' };
    }
  }
  entry.audio = { preferredAccent: assets['en-US'] ? 'en-US' : 'en-GB', assets, fallback: { kind: 'web-speech', requiresInstalledVoice: true } };
}

document.audioDefaults = {
  preferredAccent: 'en-US', status: 'packaged', fallback: 'Web Speech API',
  provenance: {
    'en-GB': 'Wikimedia Commons licensed human recordings where available; Microsoft Hazel OneCore for remaining words',
    'en-US': 'Wikimedia Commons licensed human recordings only',
  },
  note: 'The previous Microsoft Zira recordings are no longer used. Licensed human recordings are loaded from Wikimedia Commons where local downloads are unavailable. Audio source and license details are in public/audio/ATTRIBUTIONS.json.',
};
mkdirSync(resolve('public/audio'), { recursive: true });
writeFileSync(vocabularyPath, `${JSON.stringify(document, null, 2)}\n`);
writeFileSync(resolve('tmp/audio-downloads.json'), `${JSON.stringify(downloads, null, 2)}\n`);
writeFileSync(resolve('public/audio/ATTRIBUTIONS.json'), `${JSON.stringify(credits, null, 2)}\n`);
console.log(`Prepared ${downloads.length} licensed recordings, including ${credits.filter((x) => x.accent === 'en-US').length} US and ${credits.filter((x) => x.accent === 'en-GB').length} UK.`);
