import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const sourcePath = process.argv[2];
if (!sourcePath) throw new Error("Usage: node scripts/apply-pronunciations.mjs <ipa-dict/data/en_US.txt>");
const dictionary = new Map(readFileSync(resolve(sourcePath), "utf8").trim().split(/\r?\n/).map((line) => line.split("\t")));
const vocabularyPath = resolve("src/data/vocabulary.json");
const document = JSON.parse(readFileSync(vocabularyPath, "utf8"));

// Prefer the American headword reading. These entries need a different
// dictionary variant, have a phrase-level reading, or have an ambiguous part
// of speech that was checked against Cambridge's US pronunciation pages.
const overrides = {
  "core-001": "/rɪˈzɝv/",
  "core-002": "/ɪn ədˈvæns/",
  "core-003": "/hæv tə/",
  "core-004": "/əˈdʒʌst/",
  "core-005": "/ænd/",
  "core-006": "/bət/",
  "core-007": "/bɪˈkəz/",
  "core-009": "/fiː/",
  "core-011": "/trænsˈfɝ/",
  "core-012": "/ˈhæb.ɪ.tæt/",
  // Cambridge lists a first-stress US variant for the verb, while its UK
  // verb reading takes second stress. The PDF entry is explicitly a verb.
  "core-014": "/ˈek.spɔːrt/",
  "core-019": "/fuːd/",
  "core-025": "/ˈɑːn.laɪn/",
  "core-028": "/ˈdʒuəlri/",
  "core-029": "/ˈɑːrt.wɝːk/",
  "core-030": "/ˈstætʃ.uː/",
  "core-031": "/ˈmuː.vi/",
  "core-033": "/ˈkʌn.tri.saɪd/",
  "core-043": "/rɪˈmoʊt/",
  "core-045": "/ˌdɪs.ədˈvæn.tɪdʒ/",
  "core-051": "/ˈstrʌk.tʃɚ/",
  "core-047": "/ˈɔrdəˌnɛri ˈpipəl/",
  "core-052": "/ˈrɛfɚəns məˈtɪriəlz/",
  "core-056": "/əˈsoʊsieɪt/",
  "core-059": "/ɪmˈpruːv/",
  "core-060": "/ˌoʊvɚˈlʊk/",
  "core-067": "/traɪ hɑrd/",
  "core-068": "/ˈfiːd.bæk/",
  "core-070": "/əˈnæl.ɪ.sɪs/",
  "core-071": "/rɪˈzʌlt/",
  "core-074": "/aɪˈdiː.əl/",
  "core-064": "/ˈdɪf.ɪ.kəlt/",
  "core-083": "/ɪˈnɪʃəl/",
  "core-084": "/ˈlɪm.ɪ.tɪd/",
  "core-085": "/ˈʃɔːr.tən/",
  "core-086": "/dɪˈkris/",
  "core-089": "/əˈmaʊnt əv/",
  "core-092": "/mɔr ðæn/",
  "core-091": "/ˈdʌb.əl/",
  "core-093": "/æt ˈprɛzənt/",
  "core-094": "/əpˈdeɪt/",
  "core-097": "/aʊt əv deɪt/",
  "core-095": "/ˈnuː.ɪst/",
  "core-102": "/mɔr ˈɔfən/",
  "core-103": "/ˈæn.ju.əl/",
  "core-104": "/ˈɛvri mʌnθ/",
  "core-105": "/ˈɛvri deɪ/",
  "core-109": "/bɪˈloʊ/",
  "core-161": "/ˌriːˈfɝː.bɪʃ/",
  "core-110": "/bɪˈsaɪd/",
  "core-123": "/rɪˈlaɪ ɑn/",
  "core-125": "/speɪs ˈtrævəl/",
  "core-133": "/prəˈdus/",
  "core-136": "/ɔl ˈeɪdʒɪz/",
  "core-137": "/juːθ/",
  "core-148": "/ʃeɪp laɪk/",
  "core-150": "/ˌwɛlˈnoʊn/",
  "core-151": "/ˈspɛʃəlaɪz ɪn/",
  "core-166": "/ˈdɛm.ən.streɪt/",
  "core-168": "/ˌstreɪtˈfɔːr.wɚd/",
  "core-170": "/ˈdoʊ.neɪt/",
  "core-174": "/ˈvɪʒ.u.əl.aɪz/",
  "core-155": "/ˈæk.jɚ.ət.li/",
  "core-160": "/ˈfjuː.əl/",
  "core-169": "/dɪsˈjuzd/",
};
const ukOverrides = {
  "core-009": "/fiː/",
  "core-012": "/ˈhæb.ɪ.tæt/",
  "core-014": "/ɪkˈspɔːt/",
  "core-029": "/ˈɑːt.wɜːk/",
  "core-030": "/ˈstætʃ.uː/",
  "core-043": "/rɪˈməʊt/",
  "core-085": "/ˈʃɔː.tən/",
  "core-103": "/ˈæn.ju.əl/",
  "core-109": "/bɪˈləʊ/",
  "core-161": "/ˌriːˈfɜː.bɪʃ/",
  "core-137": "/juːθ/",
  "core-155": "/ˈæk.jə.rət.li/",
  "core-160": "/ˈfjuː.əl/",
  "core-168": "/ˌstreɪtˈfɔː.wəd/",
};

function normalise(value) {
  return value.replaceAll("ɫ", "l").replaceAll("ɹ", "r");
}

for (const entry of document.coreVocabulary) {
  let ipa = overrides[entry.id];
  if (!ipa) {
    const raw = dictionary.get(entry.term.toLowerCase());
    if (!raw) throw new Error(`No online US IPA for ${entry.id}: ${entry.term}`);
    ipa = normalise(raw.split(", ")[0]);
  }
  if (!/^\/.+\/$/u.test(ipa) || /[\[\];&JVIQ]/u.test(ipa)) throw new Error(`Invalid IPA: ${entry.id} ${ipa}`);
  entry.ipaUs = ipa;
  if (ukOverrides[entry.id]) entry.ipaUk = ukOverrides[entry.id];
}

document.source.displayPronunciation = {
  accent: "en-US",
  source: "open-dict-data/ipa-dict en_US (MIT); selected entries cross-checked against Cambridge Dictionary and Wiktionary",
  url: "https://github.com/open-dict-data/ipa-dict",
  note: "ipaRaw is retained only for source traceability and is not displayed as IPA."
};
writeFileSync(vocabularyPath, `${JSON.stringify(document, null, 2)}\n`, "utf8");
console.log(`Applied US IPA to ${document.coreVocabulary.length} entries.`);
