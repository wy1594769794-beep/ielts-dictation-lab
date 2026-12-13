import { useRef, useState } from "react";
import { Cloud, Download, FileJson, LogOut, Moon, RefreshCw, Sun, Upload } from "lucide-react";
import { createBackup, downloadBackup, downloadMistakesCsv, restoreBackup } from "../lib/backup";
import { db, ownerKeyFor } from "../lib/db";
import { requestMagicLink, signOutCloud } from "../lib/sync";
import type { useLabState } from "../lib/useLabState";

type LabState = ReturnType<typeof useLabState>;

interface SettingsPageProps {
  lab: LabState;
  theme: "light" | "dark";
  onToggleTheme: () => void;
}

export function SettingsPage({ lab, theme, onToggleTheme }: SettingsPageProps) {
  const [loginEmail, setLoginEmail] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reviewMistakes, setReviewMistakes] = useState(() => localStorage.getItem("ielts-review-mistakes") !== "false");
  const restoreRef = useRef<HTMLInputElement>(null);

  const saveReviewSetting = (value: boolean) => {
    setReviewMistakes(value);
    localStorage.setItem("ielts-review-mistakes", String(value));
  };

  const sendLink = async () => {
    setBusy(true);
    try {
      await requestMagicLink(loginEmail, window.location.href.split("#")[0]);
      setMessage("Sign-in link sent. Open it on this device to connect your account.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally { setBusy(false); }
  };

  const exportBackup = async () => {
    const document = await createBackup(db, ownerKeyFor(lab.userId));
    downloadBackup(document);
    setMessage("Validated JSON backup downloaded.");
  };

  const restore = async (file: File) => {
    setBusy(true);
    try {
      const report = await restoreBackup(await file.text(), {
        mode: "merge",
        ownerKey: ownerKeyFor(lab.userId),
        enqueueForSync: Boolean(lab.userId),
      });
      setMessage(`Backup merged: ${report.inserted} inserted, ${report.updated} updated, ${report.skipped} unchanged${report.conflicts.length ? `, ${report.conflicts.length} conflicts preserved` : ""}.`);
      if (lab.userId) await lab.synchronize();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally { setBusy(false); }
  };

  return (
    <div className="page-narrow">
      <header className="page-header"><div><p className="eyebrow">Settings</p><h1 className="page-title">Quiet controls, durable data.</h1><p className="page-subtitle">The app remains fully usable offline. Cloud sync is optional and uses your own independent Supabase project.</p></div></header>

      <div className="settings-grid">
        <section className="settings-section card">
          <div className="card-title-row"><div><h2 className="card-title">Appearance & training</h2><span className="card-kicker">Local preferences on this device</span></div></div>
          <div className="setting-row">
            <div className="setting-copy"><strong>{theme === "dark" ? "Dark" : "Light"} theme</strong><span>Uses a low-distraction palette and follows your explicit choice.</span></div>
            <button className={`toggle ${theme === "dark" ? "on" : ""}`} onClick={onToggleTheme} aria-label="Toggle dark theme" aria-pressed={theme === "dark"}>{theme === "dark" ? <Moon className="sr-only" /> : <Sun className="sr-only" />}</button>
          </div>
          <div className="setting-row">
            <div className="setting-copy"><strong>Offer review after daily training</strong><span>Keeps extra mistake review separate from the canonical daily first attempt.</span></div>
            <button className={`toggle ${reviewMistakes ? "on" : ""}`} onClick={() => saveReviewSetting(!reviewMistakes)} aria-label="Toggle daily mistake review" aria-pressed={reviewMistakes} />
          </div>
          <div className="setting-row">
            <div className="setting-copy"><strong>Training timezone</strong><span>One account uses one date boundary so different devices do not create duplicate plans.</span></div>
            <select className="select-input" value={lab.timeZone} onChange={(event) => lab.changeTimeZone(event.target.value)}>
              {[lab.timeZone, "Asia/Singapore", "Asia/Shanghai", "Europe/London", "America/New_York", "America/Los_Angeles", "Australia/Sydney", "UTC"].filter((value, index, values) => values.indexOf(value) === index).map((zone) => <option key={zone}>{zone}</option>)}
            </select>
          </div>
        </section>

        <section className="settings-section card">
          <div className="card-title-row"><div><h2 className="card-title">Account & cloud sync</h2><span className="card-kicker">Independent of ChatGPT and OpenAI</span></div><Cloud size={20} /></div>
          {lab.userId ? (
            <>
              <div className="notice"><strong>Signed in:</strong> {lab.email ?? lab.userId}<br /><strong>Status:</strong> {lab.sync.status} · {lab.sync.pending} queued change{lab.sync.pending === 1 ? "" : "s"}</div>
              <div className="answer-actions"><button className="primary-button" onClick={() => void lab.synchronize()} disabled={lab.sync.status === "syncing"}><RefreshCw size={16} /> Sync now</button><button className="secondary-button" onClick={() => void signOutCloud()}><LogOut size={16} /> Sign out</button></div>
            </>
          ) : lab.cloudConfigured ? (
            <>
              <div className="notice">Enter your email. Supabase sends a password-free magic link; your records are isolated by Row Level Security.</div>
              <div className="connection-box" style={{ gridTemplateColumns: "1fr auto" }}><input className="text-input" type="email" value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} placeholder="you@example.com" /><button className="primary-button" disabled={busy || !loginEmail.includes("@")} onClick={() => void sendLink()}>Send sign-in link</button></div>
            </>
          ) : (
            <div className="notice"><strong>Local mode is active.</strong> To enable multi-device sync, create a Supabase project, apply <code>supabase/migrations/001_initial.sql</code>, then set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> before building. Never use a service-role key in the browser.</div>
          )}
        </section>

        <section className="settings-section card">
          <div className="card-title-row"><div><h2 className="card-title">Backup & recovery</h2><span className="card-kicker">Manual protection even when cloud sync is enabled</span></div><FileJson size={20} /></div>
          <input ref={restoreRef} className="sr-only" type="file" accept="application/json,.json" onChange={(event) => { const file = event.target.files?.[0]; if (file) void restore(file); event.target.value = ""; }} />
          <div className="setting-row"><div className="setting-copy"><strong>Complete JSON backup</strong><span>Plans, answers, misspellings, mastery state, personal vocabulary, and settings.</span></div><button className="secondary-button" onClick={() => void exportBackup()}><Download size={16} /> Export</button></div>
          <div className="setting-row"><div className="setting-copy"><strong>Merge a backup</strong><span>Validates schema and IDs, deduplicates immutable events, and preserves conflicts for review.</span></div><button className="secondary-button" onClick={() => restoreRef.current?.click()} disabled={busy}><Upload size={16} /> Restore</button></div>
          <div className="setting-row"><div className="setting-copy"><strong>Mistake CSV</strong><span>Exports saved incorrect and unknown answers for analysis outside the app.</span></div><button className="secondary-button" onClick={() => { downloadMistakesCsv(lab.allAttempts); setMessage("Mistake CSV downloaded."); }}><Download size={16} /> Export CSV</button></div>
          <div className="notice">Clearing this site’s browser data can erase records that have not synced. Keep periodic JSON backups. Successfully synced records can be restored by signing in again.</div>
        </section>

        <section className="settings-section card">
          <div className="card-title-row"><div><h2 className="card-title">Audio integrity</h2><span className="card-kicker">Real files, explicit fallback</span></div></div>
          <div className="notice">All 179 core words include a packaged US system-voice WAV asset. Six source-reviewed words with a meaningful US/UK contrast also include a separately generated UK voice. The browser Web Speech API is used only if a packaged file cannot play; speed changes are never presented as a different accent.</div>
        </section>
      </div>

      {message && <div className="toast" role="status">{message}<button className="ghost-button" style={{ color: "white", marginLeft: "auto" }} onClick={() => setMessage(null)}>Dismiss</button></div>}
    </div>
  );
}
