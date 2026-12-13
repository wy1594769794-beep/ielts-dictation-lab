import { useEffect, useState } from "react";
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
  const value = window.location.hash.replace(/^#\/?/u, "") as AppRoute;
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
  const [reviewWords, setReviewWords] = useState<CoreVocabularyEntry[]>([]);
  const [reviewTitle, setReviewTitle] = useState<string | undefined>();

  useEffect(() => {
    const listener = () => setRoute(routeFromHash());
    window.addEventListener("hashchange", listener);
    return () => window.removeEventListener("hashchange", listener);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    localStorage.setItem("ielts-theme", theme);
  }, [theme]);

  const navigate = (target: AppRoute) => {
    if (target === "dictation") {
      setReviewWords([]);
      setReviewTitle(undefined);
    }
    setRoute(target);
    window.location.hash = target;
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const startReview = (words: CoreVocabularyEntry[], title: string) => {
    if (!words.length) return;
    setReviewWords(words);
    setReviewTitle(title);
    setRoute("dictation");
    window.location.hash = "dictation";
    window.scrollTo({ top: 0 });
  };

  return (
    <Shell
      route={route}
      onNavigate={navigate}
      theme={theme}
      onToggleTheme={() => setTheme((value) => value === "dark" ? "light" : "dark")}
      sync={lab.sync}
      signedIn={Boolean(lab.userId)}
    >
      {route === "home" && <HomePage lab={lab} onNavigate={navigate} onStartReview={startReview} />}
      {route === "dictation" && <DictationPage lab={lab} onNavigate={navigate} reviewWords={reviewWords} reviewTitle={reviewTitle} onReviewFinished={() => { setReviewWords([]); setReviewTitle(undefined); }} onStartReview={startReview} />}
      {route === "risk" && <RiskPage lab={lab} onStartReview={startReview} />}
      {route === "vocabulary" && <VocabularyPage lab={lab} />}
      {route === "progress" && <ProgressPage lab={lab} />}
      {route === "settings" && <SettingsPage lab={lab} theme={theme} onToggleTheme={() => setTheme((value) => value === "dark" ? "light" : "dark")} />}
    </Shell>
  );
}
