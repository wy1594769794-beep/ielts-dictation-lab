import { BarChart3, CalendarDays, CheckCircle2, Clock3, Target } from "lucide-react";
import { useMemo } from "react";
import type { useLabState } from "../lib/useLabState";

type LabState = ReturnType<typeof useLabState>;

function percent(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 100)}%`;
}

export function ProgressPage({ lab }: { lab: LabState }) {
  const days = useMemo(() => lab.plans
    .map((plan) => {
      const attempts = lab.allAttempts.filter((attempt) => attempt.trainingDate === plan.trainingDate && attempt.phase === "daily" && attempt.isFirstAttempt);
      const correct = attempts.filter((attempt) => attempt.outcome === "correct").length;
      const certain = attempts.filter((attempt) => attempt.outcome === "correct" && !attempt.uncertain).length;
      return {
        date: plan.trainingDate,
        planned: plan.trainingDate === lab.trainingDate ? lab.activeWordOrder.length : Math.max(plan.wordOrder.length, attempts.length),
        completed: attempts.length,
        correct,
        accuracy: attempts.length ? correct / attempts.length : null,
        certainAccuracy: attempts.length ? certain / attempts.length : null,
        errors: attempts.filter((attempt) => attempt.outcome === "incorrect").length,
        unknown: attempts.filter((attempt) => attempt.outcome === "unknown").length,
        uncertain: attempts.filter((attempt) => attempt.uncertain).length,
        elapsedMs: attempts.reduce((sum, attempt) => sum + (attempt.elapsedMs ?? 0), 0),
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date)), [lab.allAttempts, lab.plans, lab.activeWordOrder, lab.trainingDate]);
  const chartDays = days.slice(-14);
  const points = chartDays.map((day, index) => {
    const x = chartDays.length <= 1 ? 50 : index / (chartDays.length - 1) * 100;
    const y = 92 - (day.accuracy ?? 0) * 78;
    return `${x},${y}`;
  }).join(" ");
  const completedDays = days.filter((day) => day.completed >= day.planned && day.planned > 0);
  const totalAttempts = days.reduce((sum, day) => sum + day.completed, 0);
  const totalCorrect = days.reduce((sum, day) => sum + day.correct, 0);
  const totalElapsed = days.reduce((sum, day) => sum + day.elapsedMs, 0);
  let streak = 0;
  for (const day of [...days].reverse()) {
    if (day.completed >= day.planned && day.planned > 0) streak += 1;
    else break;
  }
  const riskCounts = (["critical", "high", "unstable", "stable", "mastered", "untested"] as const).map((level) => ({ level, count: lab.wordProgress.filter((item) => item.risk.level === level).length }));
  const maxRisk = Math.max(...riskCounts.map((item) => item.count), 1);
  const calendarDays = Array.from({ length: 28 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - (27 - index));
    const key = date.toISOString().slice(0, 10);
    return { key, day: date.getDate(), data: days.find((item) => item.date === key) };
  });

  return (
    <div className="page progress-page">
      <header className="page-header"><div><p className="eyebrow">Progress Dashboard</p><h1 className="page-title">Evidence, not estimates.</h1><p className="page-subtitle">Every chart is calculated from saved first attempts. Review answers never inflate your daily accuracy.</p></div></header>

      <section className="stats-grid" style={{ marginTop: 0 }}>
        <article className="stat-card card"><div className="stat-top"><span className="stat-icon"><Target size={18} /></span></div><p className="stat-value">{percent(totalAttempts ? totalCorrect / totalAttempts : null)}</p><p className="stat-label">Historical first-attempt accuracy</p></article>
        <article className="stat-card card"><div className="stat-top"><span className="stat-icon"><CheckCircle2 size={18} /></span></div><p className="stat-value">{lab.coreVocabulary.length - lab.wordProgress.filter((item) => item.risk.level === "untested").length}/{lab.coreVocabulary.length}</p><p className="stat-label">Vocabulary coverage</p></article>
        <article className="stat-card card"><div className="stat-top"><span className="stat-icon"><CalendarDays size={18} /></span></div><p className="stat-value">{streak}</p><p className="stat-label">Full-training day streak</p></article>
        <article className="stat-card card"><div className="stat-top"><span className="stat-icon"><Clock3 size={18} /></span></div><p className="stat-value">{Math.round(totalElapsed / 60_000)}m</p><p className="stat-label">Recorded active training time</p></article>
      </section>

      <section className="dashboard-grid">
        <article className="card card-pad">
          <div className="card-title-row"><div><h2 className="card-title">First-attempt accuracy</h2><span className="card-kicker">Up to 14 training days</span></div></div>
          {chartDays.length ? (
            <svg viewBox="0 0 100 108" role="img" aria-label="Historical first-attempt accuracy line chart" style={{ width: "100%", height: 260, overflow: "visible" }} preserveAspectRatio="none">
              {[14, 40, 66, 92].map((y) => <line key={y} x1="0" x2="100" y1={y} y2={y} stroke="var(--line)" strokeWidth=".35" />)}
              <polyline points={points} fill="none" stroke="var(--forest-2)" strokeWidth="2.1" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              {chartDays.map((day, index) => { const x = chartDays.length <= 1 ? 50 : index / (chartDays.length - 1) * 100; const y = 92 - (day.accuracy ?? 0) * 78; return <circle key={day.date} cx={x} cy={y} r="1.4" fill="var(--surface)" stroke="var(--forest-2)" strokeWidth=".8"><title>{day.date}: {percent(day.accuracy)}</title></circle>; })}
              {chartDays.map((day, index) => { const x = chartDays.length <= 1 ? 50 : index / (chartDays.length - 1) * 100; return <text key={`${day.date}-label`} x={x} y="106" fill="var(--ink-faint)" fontSize="3" textAnchor="middle">{day.date.slice(5)}</text>; })}
            </svg>
          ) : <div className="empty-state"><div className="empty-state-icon"><BarChart3 /></div><h3>No history yet</h3><p>Complete your first dictation answers to begin the accuracy curve.</p></div>}
        </article>

        <article className="card card-pad">
          <div className="card-title-row"><div><h2 className="card-title">Current risk distribution</h2><span className="card-kicker">All training words</span></div></div>
          <div style={{ display: "grid", gap: 14 }}>
            {riskCounts.map(({ level, count }) => <div key={level}><div style={{ display: "flex", justifyContent: "space-between", fontSize: ".78rem", marginBottom: 6 }}><span style={{ textTransform: "capitalize" }}>{level === "high" ? "High risk" : level}</span><strong>{count}</strong></div><div className="progress-line" style={{ marginTop: 0, height: 8 }}><span style={{ width: `${count / maxRisk * 100}%`, background: level === "critical" ? "var(--red)" : level === "high" ? "var(--amber)" : level === "stable" ? "var(--forest-2)" : undefined }} /></div></div>)}
          </div>
        </article>
      </section>

      <section className="dashboard-grid">
        <article className="card card-pad">
          <div className="card-title-row"><div><h2 className="card-title">Recent training days</h2><span className="card-kicker">Errors, uncertainty, and active time</span></div></div>
          <div className="table-wrap"><table className="data-table" ><thead><tr><th>Date</th><th>Coverage</th><th>Accuracy</th><th>Errors</th><th>Unknown</th><th>Uncertain</th><th>Time</th></tr></thead><tbody>{[...days].reverse().slice(0, 10).map((day) => <tr key={day.date}><td className="date">{day.date}</td><td data-label="Coverage">{day.completed}/{day.planned}</td><td data-label="Accuracy">{percent(day.accuracy)}</td><td data-label="Errors">{day.errors}</td><td data-label="Unknown">{day.unknown}</td><td data-label="Uncertain">{day.uncertain}</td><td data-label="Time">{Math.round(day.elapsedMs / 60_000)}m</td></tr>)}</tbody></table>{!days.length && <div className="empty-state"><p>No saved training days yet.</p></div>}</div>
        </article>

        <article className="card card-pad">
          <div className="card-title-row"><div><h2 className="card-title">Learning calendar</h2><span className="card-kicker">Last 28 days · {completedDays.length} full days</span></div></div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 7 }}>
            {calendarDays.map(({ key, day, data }) => <div key={key} title={data ? `${key}: ${data.completed}/${data.planned}` : key} style={{ aspectRatio: "1", display: "grid", placeItems: "center", borderRadius: 9, color: data ? data.completed >= data.planned ? "white" : "var(--forest-2)" : "var(--ink-faint)", background: data ? data.completed >= data.planned ? "var(--forest-2)" : "var(--forest-soft)" : "var(--surface-soft)", fontSize: ".7rem", fontWeight: 700 }}>{day}</div>)}
          </div>
        </article>
      </section>
    </div>
  );
}
