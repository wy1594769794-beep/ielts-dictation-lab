import { useMemo, useRef, useState } from "react";
import { BookOpen, FileUp, Headphones, Plus, Search, Volume2, X } from "lucide-react";
import type { PersonalWord } from "../lib/db";
import { AudioController } from "../lib/audio";
import { parsePersonalWordImport } from "../lib/backup";
import type { CoreVocabularyEntry } from "../types";
import type { useLabState } from "../lib/useLabState";

type LabState = ReturnType<typeof useLabState>;

export function VocabularyPage({ lab }: { lab: LabState }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("core");
  const [selectedCore, setSelectedCore] = useState<CoreVocabularyEntry | null>(null);
  const [selectedPersonal, setSelectedPersonal] = useState<PersonalWord | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [newWords, setNewWords] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const audio = useMemo(() => new AudioController(), []);

  const filteredCore = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("en");
    return lab.coreVocabulary.filter((word) => {
      if (filter === "mastered" && !lab.masteredIds.has(word.id)) return false;
      if (filter === "active" && lab.masteredIds.has(word.id)) return false;
      return !normalized || [word.term, word.chineseRaw, word.references.raw].some((value) => value.toLocaleLowerCase("en").includes(normalized));
    });
  }, [filter, lab.coreVocabulary, lab.masteredIds, query]);

  const referenceCount = lab.referenceCount;

  const addBulk = async () => {
    const terms = [...new Set(newWords.split(/[\n,;]+/u).map((item) => item.trim()).filter(Boolean))];
    for (const term of terms) await lab.addPersonalWord(term);
    setMessage(`${terms.length} personal word${terms.length === 1 ? "" : "s"} saved.`);
    setNewWords("");
    setShowAdd(false);
  };

  const importFile = async (file: File) => {
    const format = file.name.toLocaleLowerCase("en").endsWith(".json") ? "json" : "csv";
    const rows = parsePersonalWordImport(await file.text(), format);
    await lab.importPersonalWords(rows);
    setMessage(`${rows.length} validated personal word${rows.length === 1 ? "" : "s"} imported.`);
  };

  return (
    <div className="page">
      <header className="page-header">
        <div><p className="eyebrow">Vocabulary library</p><h1 className="page-title">The source, kept intact.</h1><p className="page-subtitle">179 numbered core entries from the PDF, with right-column references kept separate from daily training.</p><a href={`${import.meta.env.BASE_URL}audio/ATTRIBUTIONS.html`} target="_blank" rel="noopener noreferrer">音频来源与授权</a></div>
        <div className="header-actions">
          <input ref={fileRef} className="sr-only" type="file" accept=".csv,.json,application/json,text/csv" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importFile(file).catch((error: unknown) => setMessage(error instanceof Error ? error.message : String(error))); event.target.value = ""; }} />
          <button className="secondary-button" onClick={() => fileRef.current?.click()}><FileUp size={16} /> Import CSV / JSON</button>
          <button className="primary-button" onClick={() => setShowAdd(true)}><Plus size={16} /> Add personal words</button>
        </div>
      </header>

      <section className="stats-grid" style={{ marginTop: 0, marginBottom: 16 }}>
        <article className="stat-card card"><p className="stat-value">179</p><p className="stat-label">Numbered core words</p></article>
        <article className="stat-card card"><p className="stat-value">{referenceCount}</p><p className="stat-label">Deduplicated reference terms</p></article>
        <article className="stat-card card"><p className="stat-value">{lab.personalWords.length}</p><p className="stat-label">Personal words</p></article>
        <article className="stat-card card"><p className="stat-value">{179 - lab.masteredIds.size}</p><p className="stat-label">Active daily core words</p></article>
      </section>

      <div className="toolbar">
        <label className="search-box"><Search size={17} /><span className="sr-only">Search vocabulary</span><input className="search-input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search term, meaning, or source reference…" /></label>
        <label><span className="sr-only">Vocabulary filter</span><select className="select-input" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="core">All core words</option><option value="active">Active core</option><option value="mastered">Mastered core</option><option value="personal">Personal words</option></select></label>
      </div>

      {filter === "personal" ? (
        lab.personalWords.length ? <section className="vocab-grid">{lab.personalWords.filter((word) => !query || word.term.toLocaleLowerCase("en").includes(query.toLocaleLowerCase("en"))).map((word) => <button className="vocab-card card" key={word.id} style={{ textAlign: "left" }} onClick={() => setSelectedPersonal(word)}><span className="vocab-number">Personal</span><h2 className="vocab-term">{word.term}</h2><div className="vocab-meaning">{word.chineseDefinition ?? word.englishDefinition ?? word.notes ?? "No note yet"}</div></button>)}</section>
        : <div className="card empty-state"><div className="empty-state-icon"><BookOpen /></div><h3>No personal vocabulary</h3><p>Add one word, paste a list, or import a validated CSV/JSON file.</p><button className="primary-button" onClick={() => setShowAdd(true)}><Plus size={16} /> Add words</button></div>
      ) : (
        <section className="vocab-grid">
          {filteredCore.map((word) => (
            <button className="vocab-card card" key={word.id} style={{ textAlign: "left" }} onClick={() => setSelectedCore(word)}>
              <span className="vocab-number">#{word.originalNumber} · PDF p.{word.pdfPage}</span>
              <h2 className="vocab-term">{word.term}</h2>
              <div className="vocab-meaning">{word.partOfSpeechRaw ?? ""} {word.chineseRaw}</div>
              <div className="vocab-references">Reference: {word.references.parsed.slice(0, 4).join(" · ")}{word.references.parsed.length > 4 ? " …" : ""}</div>
            </button>
          ))}
        </section>
      )}

      {showAdd && (
        <div className="toast" style={{ display: "block", background: "var(--surface)", color: "var(--ink)", width: "min(480px, calc(100vw - 32px))" }} role="dialog" aria-label="Add personal vocabulary">
          <button className="icon-button" style={{ float: "right" }} onClick={() => setShowAdd(false)} aria-label="Close"><X size={16} /></button>
          <p className="eyebrow">Personal library</p><h2 className="card-title" style={{ fontSize: "1.2rem" }}>Paste words or phrases</h2>
          <p className="page-subtitle" style={{ fontSize: ".8rem" }}>Use one per line, or separate them with commas. Personal words never enter the 179-word daily plan.</p>
          <textarea className="textarea-input" value={newWords} onChange={(event) => setNewWords(event.target.value)} placeholder={"lecture hall\nfield trip\naccreditation"} />
          <button className="primary-button" style={{ width: "100%", marginTop: 10 }} onClick={() => void addBulk()} disabled={!newWords.trim()}>Save personal words</button>
        </div>
      )}

      {selectedCore && (
        <div className="toast" style={{ display: "block", background: "var(--surface)", color: "var(--ink)", width: "min(500px, calc(100vw - 32px))" }} role="dialog" aria-label={`${selectedCore.term} details`}>
          <button className="icon-button" style={{ float: "right" }} onClick={() => setSelectedCore(null)} aria-label="Close"><X size={16} /></button>
          <p className="eyebrow">Core #{selectedCore.originalNumber} · PDF p.{selectedCore.pdfPage}</p>
          <h2 className="page-title" style={{ fontSize: "1.55rem" }}>{selectedCore.term}</h2>
          <p className="page-subtitle">{selectedCore.partOfSpeechRaw ?? ""} {selectedCore.chineseRaw}</p>
          <div className="accent-controls" style={{ justifyContent: "flex-start", margin: "14px 0" }}>
            {Object.entries(selectedCore.audio?.assets ?? {}).map(([code, asset]) => asset && <button key={code} className="accent-button" onClick={() => void audio.play({ term: selectedCore.term, accent: code as "en-US" | "en-GB" | "en-AU", audio: selectedCore.audio })}><Volume2 size={14} /> {asset.label}</button>)}
          </div>
          <div className="feedback-grid">
            <div className="feedback-detail"><label>美音音标 · IPA</label><p>{selectedCore.ipaUs}</p>{selectedCore.ipaUk && <><label>英音音标 · IPA</label><p>{selectedCore.ipaUk}</p></>}</div>
            <div className="feedback-detail"><label>Spelling split</label><p>{selectedCore.spellingSplit}</p></div>
          </div>
          {!selectedCore.term.includes(" ") && <p className="dictionary-reference"><a href={`https://dictionary.cambridge.org/pronunciation/english/${encodeURIComponent(selectedCore.term.toLowerCase())}`} target="_blank" rel="noopener noreferrer">在剑桥词典核对发音</a></p>}
          <div className="notice"><strong>References:</strong> {selectedCore.references.parsed.join(", ") || "None"}</div>
          {selectedCore.accent?.note && <div className="notice" style={{ marginTop: 10 }}><Headphones size={14} style={{ verticalAlign: "text-bottom", marginRight: 6 }} />{selectedCore.accent.note}</div>}
          {selectedCore.correctionNotes.map((note) => <div className="notice" style={{ marginTop: 10 }} key={note}>{note}</div>)}
          {lab.masteredIds.has(selectedCore.id) && <button className="secondary-button" style={{ marginTop: 12 }} onClick={() => void lab.restoreWord(selectedCore.id)}>Restore to Training</button>}
        </div>
      )}

      {selectedPersonal && (
        <div className="toast" style={{ display: "block", background: "var(--surface)", color: "var(--ink)", width: "min(420px, calc(100vw - 32px))" }} role="dialog" aria-label={`${selectedPersonal.term} details`}>
          <button className="icon-button" style={{ float: "right" }} onClick={() => setSelectedPersonal(null)} aria-label="Close"><X size={16} /></button>
          <p className="eyebrow">Personal vocabulary</p><h2 className="page-title" style={{ fontSize: "1.45rem" }}>{selectedPersonal.term}</h2>
          <p className="page-subtitle">{selectedPersonal.chineseDefinition ?? selectedPersonal.englishDefinition ?? selectedPersonal.notes ?? "No additional note."}</p>
        </div>
      )}

      {message && <div className="toast" role="status"><CheckMessage />{message}<button className="ghost-button" style={{ color: "white", marginLeft: "auto" }} onClick={() => setMessage(null)}>Dismiss</button></div>}
    </div>
  );
}

function CheckMessage() {
  return <span style={{ width: 20, height: 20, borderRadius: "50%", background: "rgba(255,255,255,.15)", display: "grid", placeItems: "center" }}>✓</span>;
}
