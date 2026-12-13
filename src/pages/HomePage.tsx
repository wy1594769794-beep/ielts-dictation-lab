import {
  BookOpenCheck,
  CheckCircle2,
  Clock3,
  Flame,
  Headphones,
  ShieldAlert,
  Sparkles,
  Star,
  Target,
} from "lucide-react";
import type { AppRoute, CoreVocabularyEntry } from "../types";
import type { useLabState } from "../lib/useLabState";

type LabState = ReturnType<typeof useLabState>;

function percent(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 100)}%`;
}

function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  return minutes < 1 ? "<1 min" : `${minutes} min`;
}

function formatDate(dateKey: string): string {
  const date = new Date(`${dateKey}T12:00:00`);
  return new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric" }).format(date);
}

export function HomePage({ lab, onNavigate, onStartReview, resumeReview }: { resumeReview?: { title:string; index:number;total:number;resume:()=>void }; lab: LabState; onNavigate: (route: AppRoute) => void; onStartReview: (words: CoreVocabularyEntry[], title: string) => void }) {
  const today = lab.todayReviewWords;
  const metrics = lab.todayMetrics;
  const completedCount = Math.max(0, metrics.completedCount - (lab.pendingWordId ? 1 : 0));
  const trainingFinished = metrics.dailyTrainingCompleted && !lab.pendingWordId;
  const progress = metrics.plannedCount ? completedCount / metrics.plannedCount : 1;
  const riskRank = { critical: 0, high: 1, unstable: 2, untested: 3, stable: 4, mastered: 5 } as const;
  const risky = [...lab.wordProgress]
    .filter((item) => item.risk.level === "critical" || item.risk.level === "high" || item.risk.level === "unstable")
    .sort((a, b) => riskRank[a.risk.level] - riskRank[b.risk.level] || b.incorrect - a.incorrect)
    .slice(0, 5);
  const untested = lab.wordProgress.filter((item) => item.risk.level === "untested").length;
  const critical = lab.wordProgress.filter((item) => item.risk.level === "critical").length;
  const favorites = lab.coreVocabulary.filter((word) => lab.favoriteIds.has(word.id));
  const mistakeIds = new Set(lab.allAttempts.filter((attempt) => attempt.outcome !== "correct" || attempt.uncertain).map((attempt) => attempt.wordId));
  const mistakes = lab.coreVocabulary.filter((word) => mistakeIds.has(word.id) || lab.unfamiliarIds.has(word.id));
  const lastSeven = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - (6 - index));
    const key = date.toISOString().slice(0, 10);
    const attempts = lab.allAttempts.filter((attempt) => attempt.trainingDate === key && attempt.phase === "daily" && attempt.isFirstAttempt);
    const correct = attempts.filter((attempt) => attempt.outcome === "correct").length;
    return {
      key,
      label: new Intl.DateTimeFormat("en", { weekday: "short" }).format(date).slice(0, 1),
      value: attempts.length ? correct / attempts.length : 0,
    };
  });
  const maxBar = Math.max(...lastSeven.map((day) => day.value), 0.1);

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Daily practice</p>
          <h1 className="page-title">Good to see you.</h1>
          <p className="page-subtitle">One full pass, every active word. No hints, no shortcuts.</p>
        </div>
        <div className="header-actions">
          <span className="badge badge-stable"><span className="sync-dot" /> {lab.sync.status === "synced" ? "Synced" : lab.sync.status === "syncing" ? "Syncing" : "Local saved"}</span>
        </div>
      </header>

      <section className="hero-card card" aria-labelledby="today-heading">
        <div className="hero-copy">
          <p className="hero-label">{formatDate(lab.trainingDate)} · Day {lab.dayNumber}</p>
          <h2 className="hero-title" id="today-heading">
            {trainingFinished ? "Daily training complete." : "Your listening session is ready."}
          </h2>
          <p className="hero-text">
            {trainingFinished
              ? "You covered every active core word today. Review the difficult ones, or finish with confidence."
              : `${metrics.plannedCount - completedCount} of ${metrics.plannedCount} active words remain in today’s shuffled full-coverage plan.`}
          </p>
          <button className="primary-button" onClick={() => trainingFinished && resumeReview ? resumeReview.resume() : trainingFinished && today.length ? onStartReview(today, "今日复习") : onNavigate("dictation")}>
            {metrics.completedCount ? <Headphones size={17} /> : <Sparkles size={17} />}
            {trainingFinished ? resumeReview ? "继续复习" : today.length ? "Review today" : "查看今日总结" : metrics.completedCount ? "Continue dictation" : "Start dictation"}
          </button>
          {!trainingFinished && resumeReview && <button className="secondary-button" onClick={resumeReview.resume}>继续复习 · {resumeReview.title} {resumeReview.index}/{resumeReview.total}</button>}
          {!trainingFinished && !resumeReview && today.length > 0 && <button className="secondary-button" onClick={()=>onStartReview(today,"今日复习")}>Review today · {today.length}</button>}
          <div className="hero-meta">
            <span><Clock3 size={14} /> {formatDuration(metrics.elapsedMs)} active time</span>
            <span><Target size={14} /> {percent(metrics.firstAttemptAccuracy)} first-attempt accuracy</span>
            <span><ShieldAlert size={14} /> {critical} critical words</span>
          </div>
        </div>
          <div className="hero-progress" aria-label={`${Math.round(progress * 100)} percent complete`}>
          <svg className="progress-ring" viewBox="0 0 136 136" aria-hidden="true">
            <circle className="progress-ring-track" cx="68" cy="68" r="58" />
            <circle
              className="progress-ring-value"
              cx="68"
              cy="68"
              r="58"
              pathLength="100"
              strokeDasharray="100"
              strokeDashoffset={100 - progress * 100}
            />
          </svg>
          <div className="progress-ring-copy"><strong>{completedCount}/{metrics.plannedCount}</strong><span>completed</span></div>
        </div>
      </section>

      <section className="dashboard-grid" style={{ marginBottom: 24 }}>
        <article className="card card-pad">
          <div className="card-title-row"><div><h2 className="card-title"><Star size={19} fill="#e8ad32" color="#e8ad32" style={{ verticalAlign: "text-bottom", marginRight: 7 }} />收藏词</h2><span className="card-kicker">{favorites.length} 个单词</span></div><button className="ghost-button" disabled={!favorites.length} onClick={() => onStartReview(favorites, "收藏词练习")}>练习收藏词</button></div>
          {favorites.length ? <div className="risk-list">{favorites.map((word) => <div className="risk-row" key={word.id}><div><div className="risk-word">{word.term}</div><div className="risk-detail">{word.ipaUs} · {word.chineseRaw}</div></div><button className="icon-button" aria-label={`取消收藏 ${word.term}`} onClick={() => void lab.setFavorite(word.id, false)}><Star size={17} fill="#e8ad32" color="#e8ad32" /></button></div>)}</div> : <p className="page-subtitle">在听写解释页点击黄色星标，即可收藏单词。</p>}
        </article>
        <article className="card card-pad">
          <div className="card-title-row"><div><h2 className="card-title">错词集合</h2><span className="card-kicker">拼错、不会和 uncertain 自动加入 · {mistakes.length} 个</span></div><button className="ghost-button" disabled={!mistakes.length} onClick={() => onStartReview(mistakes, "错词练习")}>练习错词</button></div>
          {mistakes.length ? <div className="risk-list">{mistakes.map((word) => <div className="risk-row" key={word.id}><div><div className="risk-word">{word.term}</div><div className="risk-detail">{word.ipaUs} · {word.chineseRaw}</div></div></div>)}</div> : <p className="page-subtitle">目前没有错词。</p>}
        </article>
      </section>

      <section className="stats-grid" aria-label="Today's statistics">
        <article className="stat-card card">
          <div className="stat-top"><span className="stat-icon"><CheckCircle2 size={18} /></span><span className="trend">Today</span></div>
          <p className="stat-value">{percent(metrics.firstAttemptAccuracy)}</p>
          <p className="stat-label">First-attempt accuracy</p>
        </article>
        <article className="stat-card card">
          <div className="stat-top"><span className="stat-icon"><BookOpenCheck size={18} /></span><span className="trend">of 179</span></div>
          <p className="stat-value">{lab.masteredIds.size}</p>
          <p className="stat-label">Manually mastered</p>
        </article>
        <article className="stat-card card">
          <div className="stat-top"><span className="stat-icon"><ShieldAlert size={18} /></span><span className="trend">Monitor</span></div>
          <p className="stat-value">{critical}</p>
          <p className="stat-label">Critical risk words</p>
        </article>
        <article className="stat-card card">
          <div className="stat-top"><span className="stat-icon"><Flame size={18} /></span><span className="trend">Coverage</span></div>
          <p className="stat-value">{lab.coreVocabulary.length - untested}</p>
          <p className="stat-label">Words tested</p>
        </article>
      </section>

      <section className="dashboard-grid">
        <article className="card card-pad">
          <div className="card-title-row">
            <div><h2 className="card-title">Words needing attention</h2><span className="card-kicker">Ranked by recent first attempts</span></div>
            <button className="ghost-button" onClick={() => onNavigate("risk")}>View monitor</button>
          </div>
          {risky.length ? (
            <div className="risk-list">
              {risky.map((item) => (
                <div className="risk-row" key={item.word.id}>
                  <div><div className="risk-word">{item.word.term}</div><div className="risk-detail">{item.tests} tests · {item.incorrect + item.unknown} missed · {item.uncertain} uncertain</div></div>
                  <div className="risk-history" aria-label="Recent results">
                    {[...item.recent].reverse().map((attempt, index) => (
                      <span key={`${attempt.id}-${index}`} className={`history-dot ${attempt.result === "correct" ? attempt.uncertain ? "uncertain" : "correct" : "incorrect"}`} />
                    ))}
                  </div>
                  <span className={`badge badge-${item.risk.level === "high" ? "high" : item.risk.level}`}>{item.risk.level === "high" ? "High risk" : item.risk.level}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-state"><div className="empty-state-icon"><CheckCircle2 /></div><h3>No risky words yet</h3><p>Your first full daily pass will build a risk profile from real answers.</p></div>
          )}
        </article>

        <article className="card card-pad">
          <div className="card-title-row"><div><h2 className="card-title">Seven-day accuracy</h2><span className="card-kicker">Daily first attempts</span></div></div>
          <div className="activity-chart" aria-label="Seven-day first-attempt accuracy chart">
            {lastSeven.map((day) => (
              <div className="chart-column" key={day.key} title={`${day.key}: ${Math.round(day.value * 100)}%`}>
                <div className="chart-bar" style={{ height: `${Math.max(4, day.value / maxBar * 100)}%` }} />
                <span className="chart-label">{day.label}</span>
              </div>
            ))}
          </div>
        </article>
      </section>
    </div>
  );
}
