import { useMemo, useEffect, useState } from "react";
import { Shell } from "./components/Shell";
import { useLabState } from "./lib/useLabState";
import { DictationPage } from "./pages/DictationPage";
import { HomePage } from "./pages/HomePage";
import { ProgressPage } from "./pages/ProgressPage";
import { RiskPage } from "./pages/RiskPage";
import { SettingsPage } from "./pages/SettingsPage";
import { VocabularyPage } from "./pages/VocabularyPage";
import type { AppRoute, CoreVocabularyEntry } from "./types";

const ROUTES = new Set<AppRoute>(["home", "dictation", "risk", "vocabulary", "progress", "settings"]);

function routeFromHash(): AppRoute {
  const value = window.location.hash.replace(/^#\/?/u, "") as AppRoute | "review";
  if (value === "review") return "dictation";
  return ROUTES.has(value) ? value : "home";
}

export default function App() {
  const lab = useLabState();
  const [route, setRoute] = useState<AppRoute>(routeFromHash);
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem("ielts-theme");
    if (saved === "light" || saved === "dark") return saved;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  const reviewKey = "ielts-dictation-review:" + (lab.userId ?? "local") + ":" + lab.trainingDate;
  const [inReview, setInReview] = useState(() => window.location.hash === "#review");
  const [revision, refreshReview] = useState(0);
  const saved = localStorage.getItem(reviewKey);
  const session = useMemo((): {ids:string[]; title:string; index:number} | null => {
    try {
      const data = saved ? JSON.parse(saved) : null;
      return Array.isArray(data?.ids) && typeof data.title === "string" && Number.isInteger(data.index) && data.index >= 0 ? data : null;
    } catch { return null; }
  }, [saved]);
  const reviewWords = session?.ids.flatMap(id => lab.coreVocabulary.filter(w => w.id === id)) ?? [];
  const reviewing = inReview && !!session && reviewWords.length > session.index;
  const finishReview = () => {
    lab.saveStudy(reviewKey,null);
    setInReview(false);
    refreshReview(revision + 1);
  };

  useEffect(() => {
    const listener = () => { setInReview(window.location.hash === "#review"); setRoute(routeFromHash()); };
    window.addEventListener("hashchange", listener);
    return () => window.removeEventListener("hashchange", listener);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    localStorage.setItem("ielts-theme", theme);
  }, [theme]);

  const sharedTheme = localStorage.getItem("ielts-theme");
  useEffect(() => {
    if (sharedTheme === "dark" || sharedTheme === "light") setTheme(sharedTheme);
  }, [sharedTheme]);

  const navigate = (target: AppRoute) => {
    setInReview(false);
    setRoute(target);
    window.location.hash = target;
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const startReview = (words: CoreVocabularyEntry[], title: string) => {
    if (!words.length) return;
    if (session?.title !== title) {
      if (session && !window.confirm("开始另一组练习将替换当前复习进度，是否继续？")) return;
      lab.saveStudy(reviewKey, JSON.stringify({ids:words.map(w => w.id), title, index:0}));
    }
    setInReview(true);
    setRoute("dictation");
    window.location.hash = "review";
    window.scrollTo({ top: 0 });
  };

  if(lab.dbError)return <div className="page-narrow notice">本机学习库未能打开。请保留站点数据，关闭其他旧版标签，检查存储空间后重新打开。</div>;
  return (
    <Shell
      route={route}
      onNavigate={navigate}
      theme={theme}
      onToggleTheme={() => {
        const next = theme === "dark" ? "light" : "dark";
        lab.saveStudy("ielts-theme",next);
        setTheme(next);
      }}
      sync={lab.sync}
      signedIn={Boolean(lab.userId)}
    >
      {route === "home" && <HomePage lab={lab} onNavigate={navigate} onStartReview={startReview} resumeReview={session && reviewWords.length > session.index ? {title:session.title, index:session.index,total:reviewWords.length, resume:()=>startReview(reviewWords, session.title)} : undefined} />}
      {route === "dictation" && <DictationPage key={reviewing ? reviewKey : "daily"} lab={lab} onNavigate={navigate} reviewWords={reviewing ? reviewWords : []} reviewTitle={reviewing ? session.title : undefined} initialIndex={reviewing ? session.index : 0} saveIndex={index => lab.saveStudy(reviewKey, JSON.stringify({...session,index}))} onReviewFinished={finishReview} onStartReview={startReview} />}
      {route === "risk" && <RiskPage lab={lab} onStartReview={startReview} />}
      {route === "vocabulary" && <VocabularyPage lab={lab} />}
      {route === "progress" && <ProgressPage lab={lab} />}
      {route === "settings" && <SettingsPage lab={lab} theme={theme} onToggleTheme={() => {
        const next = theme === "dark" ? "light" : "dark";
        lab.saveStudy("ielts-theme",next);
        setTheme(next);
      }} />}
    </Shell>
  );
}
