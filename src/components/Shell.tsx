import type { PropsWithChildren } from "react";
import {
  BarChart3,
  BookOpen,
  Headphones,
  Home,

  Moon,
  Settings,
  ShieldAlert,
  Sun,
} from "lucide-react";
import type { AppRoute } from "../types";
import type { SyncSnapshot } from "../lib/sync";

const NAV_ITEMS: Array<{
  id: AppRoute;
  label: string;
  shortLabel: string;
  icon: typeof Home;
}> = [
  { id: "home", label: "Home", shortLabel: "Home", icon: Home },
  { id: "dictation", label: "Dictation", shortLabel: "Listen", icon: Headphones },
  { id: "risk", label: "Risk Monitor", shortLabel: "Risk", icon: ShieldAlert },
  { id: "vocabulary", label: "Vocabulary", shortLabel: "Words", icon: BookOpen },
  { id: "progress", label: "Progress", shortLabel: "Progress", icon: BarChart3 },
  { id: "settings", label: "Settings", shortLabel: "Settings", icon: Settings },
];

function syncLabel(sync: SyncSnapshot, signedIn: boolean): string {
  if (!navigator.onLine) return "Offline · saved locally";
  if (!signedIn) return "Local mode · saved";
  if (sync.status === "syncing") return "Syncing changes";
  if (sync.status === "failed") return "Sync needs attention";
  if (sync.status === "synced") return "All changes synced";
  return sync.pending ? `${sync.pending} queued changes` : "Ready to sync";
}

export interface ShellProps extends PropsWithChildren {
  route: AppRoute;
  onNavigate: (route: AppRoute) => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  sync: SyncSnapshot;
  signedIn: boolean;
}

export function Shell({
  route,
  onNavigate,
  theme,
  onToggleTheme,
  sync,
  signedIn,
  children,
}: ShellProps) {
  const go = (target: AppRoute) => {
    window.location.hash = target;
    onNavigate(target);
  };
  const label = syncLabel(sync, signedIn);

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Main navigation">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true"><img src={import.meta.env.BASE_URL+"naiwa-180.png"} alt="" style={{width:"100%",height:"100%",borderRadius:"inherit"}}/></div>
          <div className="brand-copy">
            <strong>Dictation Lab</strong>
            <span>IELTS listening practice</span>
          </div>
        </div>
        <nav className="nav-list">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                className={`nav-button ${route === item.id ? "active" : ""}`}
                key={item.id}
                onClick={() => go(item.id)}
                aria-current={route === item.id ? "page" : undefined}
              >
                <Icon size={19} strokeWidth={2} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
        <div className="sidebar-footer">
          <div className="sync-pill">
            <span className={`sync-dot ${!navigator.onLine ? "offline" : ""}`} />
            <span>{label}</span>
          </div>
          <div className="sidebar-note">Offline-first · private by design<br />Vocabulary edition 1.0</div>
        </div>
      </aside>

      <main className="main">
        <div className="mobile-topbar">
          <div className="mobile-brand">
            <div className="brand-mark"><img src={import.meta.env.BASE_URL+"naiwa-180.png"} alt="" style={{width:"100%",height:"100%",borderRadius:"inherit"}}/></div>
            Dictation Lab
          </div>
          <button className="icon-button" onClick={onToggleTheme} aria-label={`Use ${theme === "dark" ? "light" : "dark"} theme`}>
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
        {children}
      </main>

      <nav className="mobile-nav" aria-label="Mobile navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              className={route === item.id ? "active" : ""}
              onClick={() => go(item.id)}
              aria-current={route === item.id ? "page" : undefined}
            >
              <Icon size={19} />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
