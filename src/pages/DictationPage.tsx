import { IssueButton } from "./IssueButton";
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
  Star,
  Volume2,
  X,
} from "lucide-react";
import type { CoreVocabularyEntry, AppRoute } from "../types";
import { AudioController, availableAccents, type AccentCode, type AudioStatus } from "../lib/audio";
import { diffAnswer, evaluateAnswer, type EditDifference } from "../lib/domain";
import type { useLabState } from "../lib/useLabState";

type LabState = ReturnType<typeof useLabState>;

interface Feedback {
  attemptId:string;
  word: CoreVocabularyEntry;
  answer: string;
  outcome: "correct" | "incorrect" | "unknown";
  differences: EditDifference[];
}

interface DictationPageProps {
  lab: LabState;
  onNavigate: (route: AppRoute) => void;
  reviewWords?: CoreVocabularyEntry[];
  initialIndex?: number;
  saveIndex?: (index:number)=>void;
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
  initialIndex = 0, saveIndex,
  reviewWords = [],
  reviewTitle,
  onReviewFinished,
  onStartReview,
}: DictationPageProps) {
  const reviewMode = reviewWords.length > 0;
  const progressKey = `ielts-dictation-pending:${lab.userId ?? "local"}:${lab.trainingDate}`;
  const draftKey = "ielts-dictation-draft:" + (lab.userId ?? "local") + ":" + lab.trainingDate + ":" + (reviewTitle || "daily");
  const previousKey = `ielts-dictation-previous:${lab.userId ?? "local"}:${lab.trainingDate}`;
  const [reviewIndex, setReviewIndex] = useState(initialIndex);
  useEffect(() => { setReviewIndex(initialIndex); }, [initialIndex]);
  const [retryWord, setRetryWord] = useState<CoreVocabularyEntry | null>(() => reviewMode ? null : lab.coreVocabulary.find((word) => word.id === lab.pendingWordId) ?? null);
  const previousId = localStorage.getItem(previousKey);
  const [previousWord, setPreviousWord] = useState<CoreVocabularyEntry | null>(() => lab.coreVocabulary.find((word) => word.id === previousId) ?? null);
  const [previousMessage,setPreviousMessage] = useState("");
  const [showPrevious, setShowPrevious] = useState(false);
  const sourceWord = (retryWord&& (reviewMode||lab.pendingWordId) ? retryWord : null) ?? (reviewMode ? reviewWords[reviewIndex] ?? null : lab.nextWord);
  const [currentWord, setCurrentWord] = useState<CoreVocabularyEntry | null>(sourceWord);
  const [answer, setAnswer] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [mastered, setMastered] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [speed, setSpeed] = useState(1);
  const [accent, setAccent] = useState<AccentCode>(sourceWord?.audio?.preferredAccent ?? "en-GB");
  const [audioStatus, setAudioStatus] = useState<AudioStatus>("idle");
  const [audioMessage, setAudioMessage] = useState<string | null>(null);
  const [replays, setReplays] = useState<Record<string, number>>({});
  const [sessionStartedAt] = useState(() => Date.now());
  const wordStartedAt = useRef(Date.now());
  const inputRef = useRef<HTMLInputElement>(null);
  const played=useRef("");
  const controller = useMemo(() => new AudioController({ onStatus: setAudioStatus }), []);

  useEffect(() => {
    if (!reviewMode) setRetryWord(lab.coreVocabulary.find((word) => word.id === lab.pendingWordId) ?? null);
    if (!showPrevious) setPreviousWord(lab.coreVocabulary.find((word) => word.id === previousId) ?? null);
  }, [lab.coreVocabulary, previousId, showPrevious, reviewMode,lab.pendingWordId]);

  const resetForWord = useCallback((word: CoreVocabularyEntry | null) => {
    played.current="";
    setCurrentWord(word);
    const draft = localStorage.getItem(draftKey);
    setAnswer(word && draft?.startsWith(word.id+":") ? draft.slice(word.id.length+1) : "");
    setUncertain(false);
    setMastered(false);
    setAccent(word?.audio?.preferredAccent ?? "en-GB");
    setAudioMessage(null);
    wordStartedAt.current = Date.now();
    window.setTimeout(() => inputRef.current?.focus(), 60);
  }, [draftKey]);

  useEffect(() => {
    if (!feedback) resetForWord(sourceWord);
  }, [sourceWord?.id, feedback, resetForWord]);

  useEffect(() => () => controller.stop(), [controller]);

  const play = useCallback(async (requestedAccent: AccentCode, countReplay = true) => {
    if (!currentWord) return;
    setAudioMessage(null);
    setAccent(requestedAccent);
    try {
      const result = await controller.play({
        term: currentWord.term,
        accent: requestedAccent,
        audio: currentWord.audio,
        rate: speed,allowFallback:!countReplay,
      });
      played.current=currentWord.id;
      setAccent(result.accent);
      if (result.accent !== requestedAccent) {
        setAudioMessage("本次已切换至本地英音，下次仍优先播放美音。");
      }
      if (countReplay) {
        setReplays((value) => ({ ...value, [requestedAccent]: (value[requestedAccent] ?? 0) + 1 }));
      }
    } catch (error) {
      if (error instanceof Error && error.message === "Playback was superseded.") return;
      setAudioMessage("这段音频尚未播放，请再点一次或选择其他口音。");
    }
  }, [controller, currentWord, speed]);

  useEffect(() => {
    if (!currentWord || feedback || showPrevious) return;
    const preferred = currentWord.audio?.preferredAccent ?? "en-GB";
    const timer = window.setTimeout(() => void play(preferred, false), 0);
    return () => window.clearTimeout(timer);
  }, [currentWord?.id, feedback, play, showPrevious]);

  const moveReviewForward = useCallback(() => {
    const next = reviewIndex + 1;
    if (next >= reviewWords.length) {
      onReviewFinished?.();
      onNavigate("home");
      return;
    }
    saveIndex?.(next);
    setReviewIndex(next);
    resetForWord(reviewWords[next]);
  }, [onNavigate, onReviewFinished, resetForWord, reviewIndex, reviewWords, saveIndex]);

  const saving = useRef(false);
  const submit = useCallback(async (unknown = false) => {
    if (!currentWord) return;
    if(played.current!==currentWord.id){setAudioMessage("尚未成功播放，请点喇叭后再作答。");return;}
    const evaluation = unknown
      ? { isCorrect: false, matchedVariant: null }
      : evaluateAnswer(answer, currentWord.term, currentWord.acceptedSpellings.filter((item) => item !== currentWord.term));
    if (!unknown && !answer.trim()) {
      inputRef.current?.focus();
      return;
    }
    const outcome = unknown ? "unknown" : evaluation.isCorrect ? "correct" : "incorrect";
    if (saving.current) return;
    saving.current = true;
    let attemptId="";
    try { const saved=await lab.submitAnswer({
      word: currentWord,
      answer: unknown ? "" : answer,
      outcome: uncertain && !unknown ? "incorrect" : outcome,
      uncertain: !unknown && uncertain,
      masteredRequested: evaluation.isCorrect && !uncertain && mastered,
      acceptedVariant: evaluation.matchedVariant,
      elapsedMs: Math.min(5 * 60_000, Math.max(0, Date.now() - wordStartedAt.current)),
      phase: reviewMode || (retryWord && lab.completedToday.has(currentWord.id)) ? "review" : "daily",
    }); attemptId=saved.attempt.id; } catch { setAudioMessage("保存失败，请重新提交。"); return; } finally { saving.current = false; }
    localStorage.removeItem(draftKey);
    controller.stop();
    setPreviousWord(currentWord);
    lab.saveStudy(previousKey, currentWord.id);
    if (outcome === "correct" && !uncertain) {
      if (!reviewMode) lab.saveStudy(progressKey,null);
      setRetryWord(null);
      setAudioMessage(mastered ? "Correct · moved to Mastered" : "Correct");
      if (reviewMode) moveReviewForward();
      return;
    }
    if (!reviewMode) lab.saveStudy(progressKey, currentWord.id);
    setRetryWord(currentWord);
    setFeedback({attemptId,
      word: currentWord,
      answer: unknown ? "I don’t know" : answer,
      outcome,
      differences: unknown ? [] : diffAnswer(answer, currentWord.term),
    });
  }, [answer, controller, currentWord, draftKey, lab, mastered, moveReviewForward, previousKey, progressKey, reviewMode, retryWord, uncertain]);

  const continueAfterFeedback = useCallback(() => {
    setFeedback(null);
    resetForWord(retryWord);
  }, [resetForWord, retryWord]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement)?.closest?.(".issue-form")) return;
      if (!showPrevious && event.key === "Enter" && feedback && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        continueAfterFeedback();
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [continueAfterFeedback, feedback, showPrevious]);

  const todayReviewWords = lab.todayReviewWords;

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
            {localStorage.getItem("ielts-review-mistakes") !== "false" && <button className="primary-button" disabled={!todayReviewWords.length} onClick={() => onStartReview?.(todayReviewWords, "今日复习")}>Review Today’s Mistakes</button>}
            <button className="secondary-button" onClick={() => onNavigate("home")}>Finish for Today</button>
          </div>
        </section>
      </div>
    );
  }

  const display = feedback?.word ?? currentWord;
  if (!display) return null;
  const accents = availableAccents(display.audio);
  const progressCurrent = reviewMode ? reviewIndex : Math.max(0, lab.todayMetrics.completedCount - (retryWord ? 1 : 0));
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
        <div className="dictation-nav-actions"><button className="ghost-button" disabled={!previousWord} onClick={() => {controller.stop(); setPreviousMessage(""); setShowPrevious(true);}}><ChevronLeft size={16} /> 上一词</button><button className="ghost-button dictation-exit" onClick={() => onNavigate("home")}>Exit</button></div>
      </header>

      <main className="dictation-stage">
        {!feedback ? (
          <section className="dictation-panel" aria-label="Dictation question">
            <p className="listen-label">{retryWord ? "再拼对一次，才能进入下一词" : "听音拼写"}</p>
            <button
              className={`play-button ${audioStatus === "playing" ? "playing" : ""}`}
              onClick={() => void play(display.audio?.preferredAccent ?? "en-US")}
              aria-label="Play pronunciation"
            >
              {audioStatus === "playing" ? <Volume2 size={38} /> : <Play size={38} fill="currentColor" />}
            </button>
            <div className="accent-controls" aria-label="Available accents">
              {accents.map((code) => (
                <button key={code} className={`accent-button ${accent === code ? "active" : ""}`} onClick={() => void play(code)} aria-label={`Play ${accentLabel(code)} pronunciation`}>
                  <Volume2 size={14} /> {display.audio?.assets[code]?.label ?? accentLabel(code)} {code === display.audio?.preferredAccent ? "· 默认" : ""}
                </button>
              ))}
            </div>
            <div className="dictation-tools">
              <button className="tool-button" onClick={() => void play(display.audio?.preferredAccent ?? "en-US")}><RotateCcw size={14} /> Replay {replays["en-US"] ? `· ${replays["en-US"]}` : ""}</button>
              <label className="tool-button"><span className="sr-only">Playback speed</span><select className="speed-select" value={speed} onChange={(event) => setSpeed(Number(event.target.value))}><option value={1}>1.0× Speed</option><option value={0.85}>0.85× Speed</option><option value={0.7}>0.7× Speed</option></select></label>
            </div>
            {audioMessage && <div className="notice" role="status" style={{ marginBottom: 14 }}>{audioMessage}</div>}
            <form className="answer-block" onSubmit={(event) => { event.preventDefault(); void submit(false); }}>
              <div className="answer-row">
                <input
                  ref={inputRef}
                  className="answer-input"
                  value={answer}
                  onChange={(event) => {setAnswer(event.target.value);localStorage.setItem(draftKey, display.id+":"+event.target.value);}}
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
                  <button type="button" className={`flag-button ${mastered ? "selected" : ""}`} aria-pressed={mastered} onClick={() => { setMastered((value) => !value); setUncertain(false); }}><span className="flag-dot" /> 已掌握 · 以后不再每日训练</button>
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
              <div className="feedback-status"><span className="feedback-status-icon"><X size={21} /></span><div><h2>{feedback.outcome === "correct" ? "拼对了，但还不熟悉" : feedback.outcome === "unknown" ? "Not recognised" : "Check the spelling"}</h2><p>看完答案后重新输入，拼对且不勾选 uncertain 才进入下一词。</p></div></div>
              <div style={{ display: "flex", gap: 8 }}>
                <button className={`favorite-button ${lab.favoriteIds.has(feedback.word.id) ? "selected" : ""}`} onClick={() => void lab.setFavorite(feedback.word.id, !lab.favoriteIds.has(feedback.word.id))} aria-label={lab.favoriteIds.has(feedback.word.id) ? "取消收藏" : "收藏此词"} aria-pressed={lab.favoriteIds.has(feedback.word.id)}><Star size={21} fill="#e8ad32" color="#a36c00" />{lab.favoriteIds.has(feedback.word.id) ? "已收藏" : "收藏"}</button>
                <button className="icon-button" onClick={() => void play(feedback.word.audio?.preferredAccent ?? "en-GB")} aria-label="Play correct pronunciation"><Volume2 size={18} /></button>
              </div>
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
              <div className="feedback-detail"><label>音标 · IPA</label><p>{feedback.word.ipaUs}</p>{feedback.word.ipaUk && <><label>英音音标 · IPA</label><p>{feedback.word.ipaUk}</p></>}</div>
              <div className="feedback-detail"><label>Spelling pattern</label><p>{feedback.word.spellingSplit}</p></div>
              <div className="feedback-detail"><label>Meaning</label><p>{feedback.word.partOfSpeechRaw ? `${feedback.word.partOfSpeechRaw} ` : ""}{feedback.word.chineseRaw}</p>{feedback.word.englishDefinition && <p>{feedback.word.englishDefinition}</p>}</div>
              <div className="feedback-detail"><label>Watch for</label><p>{feedback.word.spellingNote}</p></div>
            </div>
            {!feedback.word.term.includes(" ") && <p className="dictionary-reference"><a href={`https://dictionary.cambridge.org/pronunciation/english/${encodeURIComponent(feedback.word.term.toLowerCase())}`} target="_blank" rel="noopener noreferrer">在剑桥词典核对发音</a></p>}
            {feedback.word.accent?.note && <div className="notice" style={{ marginBottom: 16 }}><ShieldCheck size={15} style={{ verticalAlign: "text-bottom", marginRight: 7 }} />{feedback.word.accent.note}</div>}
            {feedback.word.correctionNotes.map(note=><p className="notice" key={note}>{note}</p>)}
            {lab.notesFor(feedback.word.id)&&<p className="notice">{lab.notesFor(feedback.word.id)}</p>}
            <IssueButton lab={lab} word={feedback.word} initial={accent} attemptId={feedback.attemptId} onInvalid={()=>{
              if(!reviewMode)lab.saveStudy(progressKey,null);
              setRetryWord(null);setFeedback(null);resetForWord(feedback.word);
            }}/>
            <div className="notice" style={{ marginBottom: 10 }}>已自动记录为错词，可在首页错词区查看。点右上角黄色星标可另外收藏。</div>
            <button className="primary-button" style={{ width: "100%" }} onClick={continueAfterFeedback}>重新拼写 <span aria-hidden="true">· Enter</span></button>
          </section>
        )}
      </main>
      {showPrevious && previousWord && (
        <div className="previous-overlay" role="dialog" aria-modal="true" aria-label="上一词">
          <div className="previous-card card">
            <div className="card-title-row">
              <p className="eyebrow">上一词</p>
              <div style={{display:"flex",gap:8}}>
                <button className={lab.favoriteIds.has(previousWord.id) ? "favorite-button selected" : "favorite-button"}
                  aria-pressed={lab.favoriteIds.has(previousWord.id)}
                  onClick={() => void lab.setFavorite(previousWord.id,!lab.favoriteIds.has(previousWord.id))}>
                  <Star size={20} fill="#e8ad32" color="#a36c00" />
                  {lab.favoriteIds.has(previousWord.id) ? "已收藏" : "收藏"}
                </button>
                <button className="icon-button" onClick={() => setShowPrevious(false)} aria-label="关闭上一词"><X size={18} /></button>
              </div>
            </div>
            <h2>{previousWord.term}</h2>
            <p>{previousWord.ipaUs}</p>
            <p>{previousWord.chineseRaw}</p>
            <div className="answer-actions">
              <button className="secondary-button" onClick={() => void controller.play({term:previousWord.term,accent:"en-US",audio:previousWord.audio,rate:speed}).catch(()=>setPreviousMessage("请再点一次播放。"))}><Volume2 size={16}/> 再听一次</button>
              <button className="secondary-button" onClick={() => void lab.setUnfamiliar(previousWord.id,!lab.unfamiliarIds.has(previousWord.id))}>
                {lab.unfamiliarIds.has(previousWord.id) ? "撤销错词标记" : "标记为不熟悉"}
              </button>
            </div>
            <p className="page-subtitle">标记为不熟悉会按拼错计入复习，并恢复每日训练。</p>
            <button className="primary-button" style={{width:"100%",marginTop:16}}
              disabled={!lab.canMasterPrevious(previousWord) || lab.masteredIds.has(previousWord.id)}
              onClick={() => void lab.masterPrevious(previousWord).catch(()=>setPreviousMessage("保存失败，请重试。"))}>
              <Check size={17}/> {lab.masteredIds.has(previousWord.id) ? "已退出每日训练" : "已掌握，不再进行每日训练"}
            </button>
            {!lab.canMasterPrevious(previousWord) && <p className="notice">需要正确拼写且未勾选 Uncertain，才能标为已掌握。</p>}
            {previousMessage && <p role="status">{previousMessage}</p>}
            <button className="ghost-button" style={{marginTop:12}} onClick={() => setShowPrevious(false)}>返回当前词</button>
          </div>
        </div>
      )}
    </div>
  );
}


