import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronLeft,
  CircleHelp,
  Clock3,
  Headphones,
  Play,
  RotateCcw,
  ShieldCheck,
  Volume2,
  X,
} from "lucide-react";
import type { CoreVocabularyEntry, AppRoute } from "../types";
import { AudioController, availableAccents, type AccentCode, type AudioStatus } from "../lib/audio";
import { diffAnswer, evaluateAnswer, type EditDifference } from "../lib/domain";
import type { useLabState } from "../lib/useLabState";

type LabState = ReturnType<typeof useLabState>;

interface Feedback {
  word: CoreVocabularyEntry;
  answer: string;
  outcome: "incorrect" | "unknown";
  differences: EditDifference[];
}

interface DictationPageProps {
  lab: LabState;
  onNavigate: (route: AppRoute) => void;
  reviewWords?: CoreVocabularyEntry[];
  reviewTitle?: string;
  onReviewFinished?: () => void;
  onStartReview?: (words: CoreVocabularyEntry[], title: string) => void;
}

function accentLabel(accent: AccentCode): string {
  return accent === "en-US" ? "US" : accent === "en-GB" ? "UK" : "AU";
}

function differenceText(diff: EditDifference): string {
  switch (diff.kind) {
    case "missing": return `missing “${diff.expected}”`;
    case "extra": return `extra “${diff.actual}”`;
    case "substitution": return `“${diff.actual}” → “${diff.expected}”`;
    case "transposition": return `swap “${diff.actual}” → “${diff.expected}”`;
    default: return "";
  }
}

function formatElapsed(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.floor(ms % 60_000 / 1000);
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function DictationPage({
  lab,
  onNavigate,
  reviewWords = [],
  reviewTitle,
  onReviewFinished,
  onStartReview,
}: DictationPageProps) {
  const reviewMode = reviewWords.length > 0;
  const [reviewIndex, setReviewIndex] = useState(0);
  const sourceWord = reviewMode ? reviewWords[reviewIndex] ?? null : lab.nextWord;
  const [currentWord, setCurrentWord] = useState<CoreVocabularyEntry | null>(sourceWord);
  const [answer, setAnswer] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [mastered, setMastered] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [speed, setSpeed] = useState(1);
  const [accent, setAccent] = useState<AccentCode>("en-US");
  const [audioStatus, setAudioStatus] = useState<AudioStatus>("idle");
  const [audioMessage, setAudioMessage] = useState<string | null>(null);
  const [replays, setReplays] = useState<Record<string, number>>({});
  const [sessionStartedAt] = useState(() => Date.now());
  const wordStartedAt = useRef(Date.now());
  const inputRef = useRef<HTMLInputElement>(null);
  const controller = useMemo(() => new AudioController({ onStatus: setAudioStatus }), []);

  const resetForWord = useCallback((word: CoreVocabularyEntry | null) => {
    setCurrentWord(word);
    setAnswer("");
    setUncertain(false);
    setMastered(false);
    setAccent("en-US");
    setAudioMessage(null);
    wordStartedAt.current = Date.now();
    window.setTimeout(() => inputRef.current?.focus(), 60);
  }, []);

  useEffect(() => {
    if (!feedback) resetForWord(sourceWord);
  }, [sourceWord, feedback, resetForWord]);

  useEffect(() => () => controller.stop(), [controller]);

  const play = useCallback(async (requestedAccent: AccentCode, countReplay = true) => {
    if (!currentWord) return;
    setAudioMessage(null);
    setAccent(requestedAccent);
    try {
      await controller.play({
        term: currentWord.term,
        accent: requestedAccent,
        audio: currentWord.audio,
        rate: speed,
      });
      if (countReplay) {
        setReplays((value) => ({ ...value, [requestedAccent]: (value[requestedAccent] ?? 0) + 1 }));
      }
    } catch {
      setAudioMessage("Audio could not start. Tap again or check that your browser has an English voice.");
    }
  }, [controller, currentWord, speed]);

  useEffect(() => {
    if (!currentWord || feedback) return;
    const timer = window.setTimeout(() => void play("en-US", false), 220);
    return () => window.clearTimeout(timer);
  }, [currentWord?.id, feedback, play]);

  const moveReviewForward = useCallback(() => {
    const next = reviewIndex + 1;
    if (next >= reviewWords.length) {
      onReviewFinished?.();
      onNavigate("risk");
      return;
    }
    setReviewIndex(next);
    resetForWord(reviewWords[next]);
  }, [onNavigate, onReviewFinished, resetForWord, reviewIndex, reviewWords]);

  const submit = useCallback(async (unknown = false) => {
    if (!currentWord) return;
    const evaluation = unknown
      ? { isCorrect: false, matchedVariant: null }
      : evaluateAnswer(answer, currentWord.term, currentWord.acceptedSpellings.filter((item) => item !== currentWord.term));
    if (!unknown && !answer.trim()) {
      inputRef.current?.focus();
      return;
    }
    const outcome = unknown ? "unknown" : evaluation.isCorrect ? "correct" : "incorrect";
    await lab.submitAnswer({
      word: currentWord,
      answer: unknown ? "" : answer,
      outcome,
      uncertain: evaluation.isCorrect ? uncertain : false,
      masteredRequested: evaluation.isCorrect ? mastered : false,
      acceptedVariant: evaluation.matchedVariant,
      elapsedMs: Math.min(5 * 60_000, Math.max(0, Date.now() - wordStartedAt.current)),
      phase: reviewMode ? "review" : "daily",
    });
    controller.stop();
    if (outcome === "correct") {
      setAudioMessage(mastered ? "Correct · moved to Mastered" : uncertain ? "Correct · marked uncertain" : "Correct");
      if (reviewMode) moveReviewForward();
      return;
    }
    setFeedback({
      word: currentWord,
      answer: unknown ? "I don’t know" : answer,
      outcome,
      differences: unknown ? [] : diffAnswer(answer, currentWord.term),
    });
  }, [answer, controller, currentWord, lab, mastered, moveReviewForward, reviewMode, uncertain]);

  const continueAfterFeedback = useCallback(() => {
    setFeedback(null);
    if (reviewMode) moveReviewForward();
    else resetForWord(lab.nextWord);
  }, [lab.nextWord, moveReviewForward, resetForWord, reviewMode]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Enter" && feedback) {
        event.preventDefault();
        continueAfterFeedback();
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [continueAfterFeedback, feedback]);

  const todayReviewWords = useMemo(() => {
    const ids = new Set(
      lab.allAttempts
        .filter((attempt) => attempt.trainingDate === lab.trainingDate && attempt.phase === "daily" && (attempt.outcome !== "correct" || attempt.uncertain))
        .map((attempt) => attempt.wordId),
    );
    return lab.coreVocabulary.filter((word) => ids.has(word.id));
  }, [lab.allAttempts, lab.coreVocabulary, lab.trainingDate]);

  if (!lab.ready || (!lab.todayPlan && !reviewMode)) {
    return <div className="page-narrow empty-state"><div className="empty-state-icon"><Clock3 /></div><h3>Preparing today’s plan</h3><p>Building one stable, shuffled pass from all active core words.</p></div>;
  }

  if (!currentWord && !feedback) {
    return (
      <div className="page-narrow">
        <header className="page-header"><div><p className="eyebrow">Daily summary</p><h1 className="page-title">Daily Training Completed</h1><p className="page-subtitle">Every active core word has a recorded first attempt for today.</p></div></header>
        <section className="card card-pad">
          <div className="stats-grid" style={{ marginTop: 0 }}>
            <div className="stat-card"><p className="stat-value">{lab.todayMetrics.completedCount}</p><p className="stat-label">Words completed</p></div>
            <div className="stat-card"><p className="stat-value">{lab.todayMetrics.firstAttemptAccuracy === null ? "—" : `${Math.round(lab.todayMetrics.firstAttemptAccuracy * 100)}%`}</p><p className="stat-label">First-attempt accuracy</p></div>
            <div className="stat-card"><p className="stat-value">{lab.todayMetrics.incorrectCount}</p><p className="stat-label">Spelling errors</p></div>
            <div className="stat-card"><p className="stat-value">{lab.todayMetrics.unknownCount}</p><p className="stat-label">Unknown</p></div>
          </div>
          <div className="notice" style={{ marginTop: 18 }}>Active time: {formatElapsed(lab.todayMetrics.elapsedMs)} · Uncertain: {lab.todayMetrics.uncertainCount} · Mastered total: {lab.masteredIds.size}</div>
          <div className="answer-actions" style={{ marginTop: 18 }}>
            <button className="primary-button" disabled={!todayReviewWords.length} onClick={() => onStartReview?.(todayReviewWords, "Today’s mistakes")}>Review Today’s Mistakes</button>
            <button className="secondary-button" onClick={() => onNavigate("home")}>Finish for Today</button>
          </div>
        </section>
      </div>
    );
  }

  const display = feedback?.word ?? currentWord;
  if (!display) return null;
  const accents = availableAccents(display.audio);
  const progressCurrent = reviewMode ? reviewIndex : lab.todayMetrics.completedCount;
  const progressTotal = reviewMode ? reviewWords.length : lab.todayMetrics.plannedCount;
  const progressPercent = progressTotal ? Math.min(100, progressCurrent / progressTotal * 100) : 100;

  return (
    <div className="page dictation-page">
      <header className="dictation-topbar">
        <div>
          <div className="dictation-day">{reviewMode ? reviewTitle ?? "Focused review" : `Daily Dictation · Day ${lab.dayNumber}`}</div>
          <div className="dictation-date">{lab.trainingDate}</div>
        </div>
        <div className="dictation-counter">
          {Math.min(progressCurrent, progressTotal)} / {progressTotal}
          <div className="progress-line"><span style={{ width: `${progressPercent}%` }} /></div>
        </div>
        <button className="ghost-button dictation-exit" onClick={() => onNavigate("home")}><ChevronLeft size={16} /> Exit</button>
      </header>

      <main className="dictation-stage">
        {!feedback ? (
          <section className="dictation-panel" aria-label="Dictation question">
            <p className="listen-label">Listen and type</p>
            <button
              className={`play-button ${audioStatus === "playing" ? "playing" : ""}`}
              onClick={() => void play(accent)}
              aria-label="Play pronunciation"
            >
              {audioStatus === "playing" ? <Volume2 size={38} /> : <Play size={38} fill="currentColor" />}
            </button>
            <div className="accent-controls" aria-label="Available accents">
              {accents.map((code) => (
                <button key={code} className={`accent-button ${accent === code ? "active" : ""}`} onClick={() => void play(code)} aria-label={`Play ${accentLabel(code)} pronunciation`}>
                  <Volume2 size={14} /> {accentLabel(code)} {code === "en-US" ? "· Default" : "· Alternative"}
                </button>
              ))}
            </div>
            <div className="dictation-tools">
              <button className="tool-button" onClick={() => void play(accent)}><RotateCcw size={14} /> Replay {replays[accent] ? `· ${replays[accent]}` : ""}</button>
              <label className="tool-button"><span className="sr-only">Playback speed</span><select className="speed-select" value={speed} onChange={(event) => setSpeed(Number(event.target.value))}><option value={1}>1.0× Speed</option><option value={0.85}>0.85× Speed</option><option value={0.7}>0.7× Speed</option></select></label>
            </div>
            {audioMessage && <div className="notice" role="status" style={{ marginBottom: 14 }}>{audioMessage}</div>}
            <form className="answer-block" onSubmit={(event) => { event.preventDefault(); void submit(false); }}>
              <div className="answer-row">
                <input
                  ref={inputRef}
                  className="answer-input"
                  value={answer}
                  onChange={(event) => setAnswer(event.target.value)}
                  placeholder="Type what you hear…"
                  aria-label="Your spelling"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="done"
                />
                <div className="answer-flags">
                  <button type="button" className={`flag-button ${uncertain ? "selected" : ""}`} aria-pressed={uncertain} onClick={() => { setUncertain((value) => !value); setMastered(false); }}><span className="flag-dot" /> Uncertain</button>
                  {!reviewMode && <button type="button" className={`flag-button ${mastered ? "selected" : ""}`} aria-pressed={mastered} onClick={() => { setMastered((value) => !value); setUncertain(false); }}><span className="flag-dot" /> Mastered</button>}
                </div>
              </div>
              <div className="answer-actions">
                <button className="primary-button" type="submit"><Check size={17} /> Check Answer</button>
                <button className="ghost-button" type="button" onClick={() => void submit(true)}><CircleHelp size={16} /> I don’t know</button>
              </div>
            </form>
          </section>
        ) : (
          <section className="feedback-card card" aria-live="polite">
            <div className="feedback-head">
              <div className="feedback-status"><span className="feedback-status-icon"><X size={21} /></span><div><h2>{feedback.outcome === "unknown" ? "Not recognised" : "Check the spelling"}</h2><p>Your first answer is saved. Review the difference, then continue.</p></div></div>
              <button className="icon-button" onClick={() => void play("en-US")} aria-label="Play correct pronunciation"><Volume2 size={18} /></button>
            </div>
            <div className="correction">
              <div className="correction-line"><span className="correction-label">Your answer</span><span className="correction-value wrong">{feedback.answer}</span></div>
              <div className="correction-line" style={{ marginTop: 9 }}><span className="correction-label">Correct</span><span className="correction-value">{feedback.word.term}</span></div>
              {feedback.differences.some((item) => item.kind !== "match") && <div className="diff-chips">{feedback.differences.filter((item) => item.kind !== "match").map((item, index) => <span className="diff-chip" key={`${item.kind}-${index}`}>{differenceText(item)}</span>)}</div>}
            </div>
            <div className="accent-controls" style={{ justifyContent: "flex-start", marginBottom: 14 }}>
              {availableAccents(feedback.word.audio).map((code) => <button key={code} className="accent-button" onClick={() => void play(code)}><Volume2 size={14} /> {accentLabel(code)}</button>)}
            </div>
            <div className="feedback-grid">
              <div className="feedback-detail"><label>Source phonetic notation</label><p>{feedback.word.ipaRaw ?? "Not supplied in the source PDF"}</p></div>
              <div className="feedback-detail"><label>Spelling pattern</label><p>{feedback.word.spellingSplit}</p></div>
              <div className="feedback-detail"><label>Meaning</label><p>{feedback.word.partOfSpeechRaw ? `${feedback.word.partOfSpeechRaw} ` : ""}{feedback.word.chineseRaw}</p></div>
              <div className="feedback-detail"><label>Watch for</label><p>{feedback.word.spellingNote}</p></div>
            </div>
            {feedback.word.accent?.note && <div className="notice" style={{ marginBottom: 16 }}><ShieldCheck size={15} style={{ verticalAlign: "text-bottom", marginRight: 7 }} />{feedback.word.accent.note}</div>}
            <button className="primary-button" style={{ width: "100%" }} onClick={continueAfterFeedback}>Continue <span aria-hidden="true">· Enter</span></button>
          </section>
        )}
      </main>
    </div>
  );
}
