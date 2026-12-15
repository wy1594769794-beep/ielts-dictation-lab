import { useRef, useState } from "react";
import { Cloud, Download, FileJson, Moon, RefreshCw, Sun, Upload } from "lucide-react";
import { createBackup, downloadBackup, downloadMistakesCsv, restoreBackup } from "../lib/backup";
import { db, ownerKeyFor } from "../lib/db";
import type { useLabState } from "../lib/useLabState";

type LabState = ReturnType<typeof useLabState>;

interface SettingsPageProps {
  lab: LabState;
  theme: "light" | "dark";
  onToggleTheme: () => void;
}

export function SettingsPage({ lab, theme, onToggleTheme }: SettingsPageProps) {
  const [pairCode, setPairCode] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [codeExpiry, setCodeExpiry] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reviewMistakes = localStorage.getItem("ielts-review-mistakes") !== "false";
  const restoreRef = useRef<HTMLInputElement>(null);

  const saveReviewSetting = (value: boolean) => {
    lab.saveStudy("ielts-review-mistakes", String(value));
  };

  const generateCode = async () => {
    setBusy(true);
    try {
      const result = await lab.generatePairCode();
      setPairCode(result.code);
      setCodeExpiry(result.expiresAt);
      setMessage("配对码已生成。请在另一台设备输入此码。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally { setBusy(false); }
  };

  const join = async () => {
    setBusy(true);
    try {
      if (lab.userId && !window.confirm("将本机学习记录合并到对方的同步组，之后本机只与新组同步。请确认这是你自己设备上的配对码。")) return;
      await lab.joinPairCode(joinCode);
      setPairCode("");
      setJoinCode("");
      setMessage("已加入同步组。请核对下方的同步状态和组号。");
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
      <header className="page-header"><div><p className="eyebrow">Settings</p><h1 className="page-title">设置与多设备同步</h1><p className="page-subtitle">在一台设备生成配对码，在另一台设备输入，即可同步学习记录。</p></div></header>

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
          <div className="card-title-row"><div><h2 className="card-title">多设备同步</h2><span className="card-kicker">配对码 10 分钟有效，使用一次后失效</span></div><Cloud size={20} /></div>
          <div className="notice">{lab.userId ? "同步组 " + lab.userId.slice(0,8).toUpperCase() : "本设备尚未配对"} · 状态：{lab.sync.status === "synced" ? "已同步" : lab.sync.status === "syncing" ? "同步中" : lab.sync.status === "failed" ? "同步失败" : lab.sync.status === "offline" ? "离线" : "本地保存"} · 待同步 {lab.sync.pending} 项{lab.sync.lastSyncedAt ? ` · 上次同步 ${new Date(lab.sync.lastSyncedAt).toLocaleString()}` : ""}{lab.sync.message ? ` · ${lab.sync.message}` : ""}</div>
          <div className="answer-actions"><button className="primary-button" disabled={busy} onClick={() => void generateCode()}>{lab.userId ? "为另一台设备生成新码" : "在本设备生成配对码"}</button>{lab.userId && <button className="secondary-button" onClick={() => void lab.synchronize()} disabled={lab.sync.status === "syncing"}><RefreshCw size={16} /> 立即同步</button>}
            {lab.userId && <button className="secondary-button" disabled={busy || lab.sync.status === "syncing"} onClick={async () => {
              setBusy(true);
              try {
                const result = await lab.reconcile();
                setMessage(result?.completedAt ? "已重新上传并核对本组历史记录。" : "核对尚未完成，联网后会自动重试同步。");
              } finally { setBusy(false); }
            }}>完整核对</button>}
          </div>
          {pairCode && <div className="notice" style={{ marginTop: 14 }}><strong style={{ fontSize: "1.4rem", letterSpacing: ".12em" }}>{pairCode}</strong><br />在另一台设备打开同一网址，进入“设置”，输入此码。有效期至 {new Date(codeExpiry).toLocaleTimeString()}。请勿发给陌生人。</div>}
          <p style={{marginBottom:0}}>加入另一台设备的同步组</p>
          <div className="connection-box" style={{ gridTemplateColumns: "minmax(0,1fr) auto", marginTop: 14 }}><input className="text-input" value={joinCode} onChange={(event) => setJoinCode(event.target.value.toUpperCase())} style={{minWidth:0,width:"100%"}} placeholder="输入另一台设备的配对码" autoComplete="off" aria-label="配对码" /><button className="secondary-button" disabled={busy || joinCode.replace(/[^A-Z2-9]/g, "").length !== 10} onClick={() => void join()}>输入码同步</button></div>
          <div className="notice">电脑、手机和 iPad 各自加入同一组后，组号应一致。请在已配对的设备上为每台新设备单独生成一次新码。配对长期有效，其他设备无需同时在线。<br />答题、错词、收藏、掌握状态、个人词汇和复习进度会自动同步。离线记录在重新联网打开网页后补传。历史记录缺失时，可在有记录的设备上点“完整核对”。</div>
        </section>

        <section className="settings-section card">
          <div className="card-title-row"><div><h2 className="card-title">Backup & recovery</h2><span className="card-kicker">Manual protection even when cloud sync is enabled</span></div><FileJson size={20} /></div>
          <input ref={restoreRef} className="sr-only" type="file" accept="application/json,.json" onChange={(event) => { const file = event.target.files?.[0]; if (file) void restore(file); event.target.value = ""; }} />
          <div className="setting-row"><div className="setting-copy"><strong>Complete JSON backup</strong><span>Plans, answers, misspellings, mastery state, personal vocabulary, and settings.</span></div><button className="secondary-button" onClick={() => void exportBackup()}><Download size={16} /> Export</button></div>
          <div className="setting-row"><div className="setting-copy"><strong>Merge a backup</strong><span>Validates schema and IDs, deduplicates immutable events, and preserves conflicts for review.</span></div><button className="secondary-button" onClick={() => restoreRef.current?.click()} disabled={busy}><Upload size={16} /> Restore</button></div>
          <div className="setting-row"><div className="setting-copy"><strong>Mistake CSV</strong><span>Exports saved incorrect and unknown answers for analysis outside the app.</span></div><button className="secondary-button" onClick={() => { downloadMistakesCsv(lab.allAttempts); setMessage("Mistake CSV downloaded."); }}><Download size={16} /> Export CSV</button></div>
          <div className="notice">清除浏览器数据会删除本设备的配对凭据和未同步记录。请定期导出 JSON 备份；如需重新配对，在另一台已配对设备上生成新码。</div>
        </section>

        <section className="settings-section card">
          <div className="card-title-row"><div><h2 className="card-title">Audio integrity</h2><span className="card-kicker">Real files, explicit fallback</span></div></div>
          <div className="notice">179 个核心词已配备本地美音和英音。自动播放优先美音，失败后会提示切换到英音。手选口音只播放所选版本。个人词优先使用预制音频，其余在本机合成。</div>
        </section>
      </div>

      {message && <div className="toast" role="status">{message}<button className="ghost-button" style={{ color: "white", marginLeft: "auto" }} onClick={() => setMessage(null)}>Dismiss</button></div>}
    </div>
  );
}
