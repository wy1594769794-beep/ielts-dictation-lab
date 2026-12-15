import { useMemo, useState } from "react";
import { AlertTriangle, ArrowUpDown, Headphones, RotateCcw, Search, ShieldAlert, X } from "lucide-react";
import type { CoreVocabularyEntry } from "../types";
import type { WordProgress, useLabState } from "../lib/useLabState";

type LabState = ReturnType<typeof useLabState>;

const LEVEL_RANK = { critical: 0, high: 1, unstable: 2, untested: 3, stable: 4, mastered: 5 } as const;

function levelLabel(level: WordProgress["risk"]["level"]): string {
  if (level === "high") return "High risk";
  return level[0].toUpperCase() + level.slice(1);
}

export function RiskPage({ lab, onStartReview }: { lab: LabState; onStartReview: (words: CoreVocabularyEntry[], title: string) => void }) {
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("all");
  const [sort, setSort] = useState("risk");
  const [selected, setSelected] = useState<WordProgress | null>(null);

  const rows = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("en");
    return lab.wordProgress
      .filter((item) => level === "all" || item.risk.level === level)
      .filter((item) => !normalized || item.word.term.toLocaleLowerCase("en").includes(normalized))
      .sort((a, b) => {
        if (sort === "errors") return (b.incorrect + b.unknown) - (a.incorrect + a.unknown) || a.word.originalNumber - b.word.originalNumber;
        if (sort === "accuracy") return (a.accuracy ?? -1) - (b.accuracy ?? -1);
        if (sort === "recent") return (b.lastErrorDate ?? "").localeCompare(a.lastErrorDate ?? "");
        if (sort === "uncertain") return b.uncertain - a.uncertain;
        return LEVEL_RANK[a.risk.level] - LEVEL_RANK[b.risk.level] || (b.incorrect + b.unknown) - (a.incorrect + a.unknown);
      });
  }, [lab.wordProgress, level, query, sort]);

  const critical = lab.wordProgress.filter((item) => item.risk.level === "critical").map((item) => item.word);
  const mistakes = lab.wordProgress.filter((item) => (item.incorrect + item.unknown + item.uncertain > 0 || item.unfamiliar) && item.risk.level !== "mastered").map((item) => item.word);

  return (
    <div className="page risk-page">
      <header className="page-header">
        <div><p className="eyebrow">Vocabulary Risk Monitor</p><h1 className="page-title">Know exactly what is fragile.</h1><p className="page-subtitle">Risk comes from recent daily first attempts. Old mistakes remain visible without trapping a recovered word forever.</p></div>
        <div className="header-actions">
          <button className="secondary-button" disabled={!mistakes.length} onClick={() => onStartReview(mistakes, "Mistake review")}><Headphones size={16} /> Review Mistakes</button>
          <button className="primary-button" disabled={!critical.length} onClick={() => onStartReview(critical, "Critical words")}><ShieldAlert size={16} /> Review Critical</button>
        </div>
      </header>

      <div className="stats-grid" style={{ marginBottom: 16, marginTop: 0 }}>
        {(["critical", "high", "unstable", "stable"] as const).map((risk) => (
          <button key={risk} className="stat-card card" style={{ textAlign: "left", cursor: "pointer" }} onClick={() => setLevel(risk)}>
            <div className="stat-top"><span className={`badge badge-${risk === "high" ? "high" : risk}`}>{levelLabel(risk)}</span></div>
            <p className="stat-value">{lab.wordProgress.filter((item) => item.risk.level === risk).length}</p>
            <p className="stat-label">{risk === "stable" ? "Confident across 3+ days" : "Core words"}</p>
          </button>
        ))}
      </div>

      <div className="toolbar">
        <label className="search-box"><Search size={17} /><span className="sr-only">Search words</span><input className="search-input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search vocabulary…" /></label>
        <label><span className="sr-only">Filter risk</span><select className="select-input" value={level} onChange={(event) => setLevel(event.target.value)}><option value="all">All risk levels</option><option value="critical">Critical</option><option value="high">High risk</option><option value="unstable">Unstable</option><option value="stable">Stable</option><option value="mastered">Mastered</option><option value="untested">Untested</option></select></label>
        <label><span className="sr-only">Sort words</span><select className="select-input" value={sort} onChange={(event) => setSort(event.target.value)}><option value="risk">Risk priority</option><option value="errors">Error count</option><option value="accuracy">Lowest accuracy</option><option value="recent">Recent error</option><option value="uncertain">Uncertain count</option></select></label>
      </div>

      <section className="card table-wrap">
        <table className="data-table">
          <thead><tr><th>Word</th><th>Risk</th><th>Tests</th><th>Missed</th><th>Uncertain</th><th>Accuracy</th><th>Recent five</th><th><span className="sr-only">Action</span></th></tr></thead>
          <tbody>
            {rows.map((item) => (
              <tr key={item.word.id}>
                <td><button className="word-button" onClick={() => setSelected(item)}>{item.word.term}</button><div className="subline">#{item.word.originalNumber} · {item.word.chineseRaw}</div></td>
                <td><span className={`badge badge-${item.risk.level === "high" ? "high" : item.risk.level}`}>{levelLabel(item.risk.level)}</span></td>
                <td data-label="Tests" className="mini-metric">{item.tests}</td>
                <td data-label="Missed" className="mini-metric">{item.incorrect + item.unknown}</td>
                <td data-label="Uncertain" className="mini-metric">{item.uncertain}</td>
                <td data-label="Accuracy" className="mini-metric">{item.accuracy === null ? "—" : `${Math.round(item.accuracy * 100)}%`}</td>
                <td><div className="risk-history">{[...item.recent].reverse().map((attempt) => <span key={attempt.id} title={`${attempt.trainingDate}: ${attempt.result}${attempt.uncertain ? " uncertain" : ""}`} className={`history-dot ${attempt.result === "correct" ? attempt.uncertain ? "uncertain" : "correct" : "incorrect"}`} />)}</div></td>
                <td>{item.risk.level === "mastered" && <button className="ghost-button" onClick={() => void lab.restoreWord(item.word.id)}><RotateCcw size={14} /> Restore</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <div className="empty-state"><div className="empty-state-icon"><ArrowUpDown /></div><h3>No words match</h3><p>Try a different risk filter or search term.</p></div>}
      </section>

      {selected && (
        <div className="toast" style={{ display: "block", background: "var(--surface)", color: "var(--ink)", width: "min(420px, calc(100vw - 32px))" }} role="dialog" aria-label={`${selected.word.term} history`}>
          <button className="icon-button" style={{ float: "right" }} onClick={() => setSelected(null)} aria-label="Close"><X size={16} /></button>
          <p className="eyebrow">#{selected.word.originalNumber} · {levelLabel(selected.risk.level)}</p>
          <h2 className="card-title" style={{ fontSize: "1.25rem" }}>{selected.word.term}</h2>
          <p className="page-subtitle" style={{ fontSize: ".82rem" }}>{selected.word.chineseRaw} · {selected.word.spellingNote}</p>
          <div className="notice" style={{ marginTop: 14 }}>
            <strong>Recent trend:</strong> {selected.risk.consecutiveCertainCorrectDays} consecutive certain-correct day{selected.risk.consecutiveCertainCorrectDays === 1 ? "" : "s"}.<br />
            <strong>Last error:</strong> {selected.lastErrorDate ?? "None recorded"}.
          </div>
          {selected.errorSpellings.length > 0 && <div style={{ marginTop: 14 }}><strong style={{ fontSize: ".76rem" }}>Saved misspellings</strong>{[...new Set(selected.errorSpellings)].map((spelling) => <div className="diff-chip" style={{ marginTop: 7, width: "fit-content" }} key={spelling}>{spelling} → {selected.word.term}</div>)}</div>}
          {selected.word.correctionNotes.length > 0 && <div className="notice" style={{ marginTop: 14 }}><AlertTriangle size={14} style={{ verticalAlign: "text-bottom", marginRight: 6 }} />{selected.word.correctionNotes.join(" ")}</div>}
        </div>
      )}
    </div>
  );
}
