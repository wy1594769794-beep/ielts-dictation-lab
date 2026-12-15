import {
  claimLocalDataForUser, db, mergePersonal, outboxItem, putSetting, settingId, rebuildMasteryStatesFromEvents,
  type AttemptEvent, type DailyPlan, type MasteryEvent, type OutboxItem,
  type PersonalWord, type UserSetting,
} from "./db";
import type { SyncResult, SyncSnapshot } from "./sync";

const API = import.meta.env.VITE_PAIR_API_URL || "https://ielts-dictation-sync.glitteringbream2.chatgpt.site";
const STORAGE_KEY = "ielts-dictation-pair-device-v1";

interface Credentials { groupId: string; token: string }
interface RemoteEvent { entity: OutboxItem["entity"]; payload: unknown }

export function pairedDevice(): Credentials | null {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    return typeof data?.groupId === "string" && typeof data?.token === "string" ? data : null;
  } catch { return null; }
}

function saveDevice(credentials: Credentials) {
  const prefix = pairedDevice()?.groupId ?? "local";
  localStorage.setItem(STORAGE_KEY, JSON.stringify(credentials));
  if (prefix !== credentials.groupId) {
    for (const key of Object.keys(localStorage)) {
      if (/^ielts-dictation-(pending|draft|review|previous):/.test(key) && key.includes(":" + prefix + ":")) {
        localStorage.setItem(key.replace(":" + prefix + ":", ":" + credentials.groupId + ":"), localStorage.getItem(key)!);
      }
    }
  }
  window.dispatchEvent(new Event(STORAGE_KEY));
  void navigator.storage?.persist?.().catch(() => false);
}

async function api<T>(path: string, method: "GET" | "POST", body?: unknown, credentials = pairedDevice()): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(`${API}${path}`, {
      method, signal: controller.signal,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(credentials ? { Authorization: `Bearer ${credentials.token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Sync service returned ${response.status}.`);
    return result as T;
  } finally { clearTimeout(timeout); }
}

// The text currently being typed stays local. Only committed study state
// and explicit preferences are shared, never credentials or browser caches.
export const deviceEvent = STORAGE_KEY;
export function studyKey(key: string, owner: string) {
  return key.replace(":" + owner + ":", ":@:");
}

async function importProgress(owner: string) {
  for (const key of Object.keys(localStorage)) {
    if (!/^ielts-dictation-(pending|review|previous):/.test(key) || !key.includes(":" + owner + ":")) continue;
    const name = studyKey(key,owner);
    if (!await db.settings.get(settingId(owner,name))) await putSetting(name,localStorage.getItem(key),owner);
  }
}

// Requeue atomically so an edit made during reconciliation always wins.
async function requeue(owner: string, all: boolean) {
  const sources = [
    ["daily_plan",db.dailyPlans], ["attempt",db.attempts], ["mastery",db.masteryEvents],
    ["personal_word",db.personalWords], ["setting",db.settings],
  ] as const;
  await db.transaction("rw", [...sources.map(([,table]) => table),db.outbox,db.syncCursors], async () => {
    const batch: OutboxItem[] = [];
    for (const [entity,table] of sources) {
      for (const row of await table.where("ownerKey").equals(owner).toArray()) {
        if (!all && "serverCreatedAt" in row && row.serverCreatedAt) continue;
        const time = "updatedAt" in row ? row.updatedAt : row.clientCreatedAt;
        batch.push(outboxItem(owner,entity,row.id,row,time));
      }
    }
    await db.outbox.bulkPut(batch);
    await db.syncCursors.delete(owner);
  });
}

export class PairSyncEngine {
  private requested = false;
  private checkAll = false;
  private listeners = new Set<(state: SyncSnapshot) => void>();
  private running: Promise<SyncResult> | null = null;
  private snapshot: SyncSnapshot = {
    status: pairedDevice() ? "idle" : "disabled", pending: 0, lastSyncedAt: null, message: null,
  };

  getSnapshot() { return { ...this.snapshot }; }
  subscribe(listener: (state: SyncSnapshot) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  private update(change: Partial<SyncSnapshot>) {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) listener(this.getSnapshot());
  }

  async generateCode(): Promise<{ code: string; expiresAt: string }> {
    const device = pairedDevice();
    if (device) {
      void this.synchronize(device.groupId);
      return api("/pair/invite", "POST", {});
    }
    const result = await api<Credentials & { code: string; expiresAt: string }>("/pair/start", "POST", {}, null);
    // Start the group with the training day and preferences of its creator.
    const preferences = {
      "ielts-timezone": localStorage.getItem("ielts-timezone") || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      "ielts-review-mistakes": localStorage.getItem("ielts-review-mistakes") ?? "true",
      "ielts-theme": localStorage.getItem("ielts-theme"),
    };
    for (const [key,value] of Object.entries(preferences)) {
      if (value !== null) await putSetting(key,value);
    }
    await claimLocalDataForUser(result.groupId);
    saveDevice({groupId: result.groupId, token: result.token});
    this.update({ status: "idle" });
    void this.synchronize(result.groupId);
    return { code: result.code, expiresAt: result.expiresAt };
  }

  async joinCode(code: string): Promise<string> {
    const previous = pairedDevice();
    const result = await api<Credentials>("/pair/join", "POST", { code }, null);
    if (this.running) await this.running;
    if (previous?.groupId !== result.groupId) {
      await claimLocalDataForUser(result.groupId, db, previous?.groupId);
    }
    // Persist the new membership before any network-dependent catch-up.
    saveDevice(result);
    this.update({ status: "idle" });
    await this.synchronize(result.groupId);
    return result.groupId;
  }

  synchronize(groupId: string): Promise<SyncResult> {
    this.requested = true;
    if (this.running) return this.running;
    this.running = this.drain(groupId).finally(() => { this.running = null; });
    return this.running;
  }

  reconcile(groupId: string) {
    this.checkAll = true;
    return this.synchronize(groupId);
  }

  private async drain(groupId: string) {
    let result: SyncResult;
    do {
      this.requested = false;
      result = await this.performSync(groupId);
    } while (result.completedAt && (this.requested || result.pending) && pairedDevice()?.groupId === groupId);
    return result;
  }

  private async performSync(groupId: string): Promise<SyncResult> {
    const credentials = pairedDevice();
    if (!credentials || credentials.groupId !== groupId) throw new Error("Pair this device first.");
    const pendingBefore = await db.outbox.where("ownerKey").equals(groupId).count();
    if (!navigator.onLine) {
      this.update({ status: "offline", pending: pendingBefore, message: "记录已保存在本机，恢复联网后自动补传。" });
      return { pushed: 0, pulled: 0, conflicts: 0, pending: pendingBefore, completedAt: null };
    }
    this.update({ status: "syncing", pending: pendingBefore, message: null });
    try {
      const marker = "ielts-sync-v2:" + groupId;
      if (this.checkAll || !localStorage.getItem(marker)) {
        const full = this.checkAll;
        this.checkAll = false;
        await importProgress(groupId);
        await requeue(groupId, full);
        localStorage.setItem(marker, "1");
      }
      let pushed = 0;
      const queued = await db.outbox.where("ownerKey").equals(groupId).sortBy("createdAt");
      if (queued.length !== pendingBefore) this.update({ pending: queued.length });
      for (let index = 0; index < queued.length;) {
        let batch = queued.slice(index, index + 100);
        while (batch.length > 1 && JSON.stringify(batch).length > 950_000) batch = batch.slice(0, Math.ceil(batch.length / 2));
        index += batch.length;
        const result = await api<{ accepted: string[] }>("/sync", "POST", { items: batch }, credentials);
        await db.transaction("rw", db.outbox, async () => {
          const ids = batch.map(item => item.id);
          const latest = await db.outbox.bulkGet(ids);
          const accepted = new Set(result.accepted);
          await db.outbox.bulkDelete(ids.filter((id,i) => accepted.has(id)
            && JSON.stringify(latest[i]?.payload) === JSON.stringify(batch[i].payload)));
          if (ids.some(id => !accepted.has(id))) throw new Error("部分记录尚未上传，稍后自动重试。");
        });
        pushed += result.accepted.length;
        this.update({ pending: queued.length - index });
      }
      const pulled = await this.pull(groupId, credentials);
      const pending = await db.outbox.where("ownerKey").equals(groupId).count();
      const completedAt = new Date().toISOString();
      this.update({ status: pending || this.requested ? "syncing" : "synced", pending, lastSyncedAt: completedAt, message: null });
      return { pushed, pulled, pending, conflicts: 0, completedAt };
    } catch (error) {
      const pending = await db.outbox.where("ownerKey").equals(groupId).count();
      this.update({ status: "failed", pending, message: error instanceof Error ? error.message : String(error) });
      return { pushed: 0, pulled: 0, conflicts: 0, pending, completedAt: null };
    }
  }

  private async pull(groupId: string, credentials = pairedDevice()): Promise<number> {
    let cursor = (await db.syncCursors.get(groupId))?.lastPulledAt ?? null;
    let pulled = 0;
    for (;;) {
      const path = "/sync?v=2" + (cursor ? "&after=" + encodeURIComponent(cursor) : "");
      const page = await api<{ items: RemoteEvent[]; nextCursor: string | null; hasMore: boolean }>(path, "GET", undefined, credentials);
      if (page.items.length) await this.merge(groupId, page.items);
      pulled += page.items.length;
      if (page.hasMore && (!page.nextCursor || page.nextCursor === cursor)) throw new Error("同步进度未更新，将自动重试。");
      cursor = page.nextCursor;
      const now = new Date().toISOString();
      await db.syncCursors.put({ ownerKey: groupId, lastPulledAt: cursor, lastSyncedAt: now, updatedAt: now });
      if (!page.hasMore) return pulled;
      if (!page.items.length) throw new Error("Sync cursor did not advance.");
    }
  }

  private async merge(groupId: string, events: RemoteEvent[]): Promise<void> {
    await db.transaction("rw", [db.dailyPlans, db.attempts, db.masteryEvents, db.masteryStates, db.personalWords, db.settings], async () => {
      let masteryChanged = false;
      for (const event of events) {
        const value = event.payload as { id?: string; ownerKey?: string; updatedAt?: string };
        if (!value || value.ownerKey !== groupId || typeof value.id !== "string") continue;
        if (event.entity === "daily_plan") {
          const plan = value as DailyPlan;
          const local=await db.dailyPlans.where("[ownerKey+trainingDate]").equals([groupId, plan.trainingDate]).first();
          const base=!local || plan.createdAt < local.createdAt || plan.createdAt===local.createdAt && plan.seed<local.seed ? plan : local;
          const wordOrder=Array.from(new Set([...base.wordOrder,...[...plan.wordOrder,...local?.wordOrder??[]].filter(id=>!base.wordOrder.includes(id)).sort()]));
          if(!local || JSON.stringify(local.wordOrder)!==JSON.stringify(wordOrder))await db.dailyPlans.put({...base,wordOrder});
        } else if (event.entity === "attempt") {
          const attempt = value as AttemptEvent;
          const existing = await db.attempts.get(attempt.id);
          if (!existing || (attempt.serverCreatedAt && (!existing.serverCreatedAt || attempt.serverCreatedAt < existing.serverCreatedAt))) await db.attempts.put(attempt);
        } else if (event.entity === "mastery") {
          const mastery = value as MasteryEvent;
          const existing = await db.masteryEvents.get(mastery.id);
          if (!existing || (mastery.serverCreatedAt && (!existing.serverCreatedAt || mastery.serverCreatedAt < existing.serverCreatedAt))) {
            await db.masteryEvents.put(mastery);
            masteryChanged = true;
          }
        } else if (event.entity === "personal_word") {
          const word = value as PersonalWord;
          const current=await db.personalWords.get(word.id);
          if(!current || JSON.stringify(current)!==JSON.stringify(word))await mergePersonal(word);
        } else if (event.entity === "setting") {
          const setting = value as UserSetting;
          const existing = await db.settings.get(setting.id);
          if (!existing || existing.updatedAt < setting.updatedAt ||
              (existing.updatedAt === setting.updatedAt && JSON.stringify(existing.value) < JSON.stringify(setting.value))) await db.settings.put(setting);
        }
      }
      if (masteryChanged) {
        const all = await db.masteryEvents.where("ownerKey").equals(groupId).toArray();
        await db.masteryStates.where("ownerKey").equals(groupId).delete();
        await db.masteryStates.bulkPut(rebuildMasteryStatesFromEvents(all));
      }
    });
  }
}

export const pairSync = new PairSyncEngine();
