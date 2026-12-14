import {
  claimLocalDataForUser, db, mergePersonal, rebuildMasteryStatesFromEvents,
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
  if (prefix !== credentials.groupId) {
    for (const key of Object.keys(localStorage)) {
      if (/^ielts-dictation-(pending|draft|review|previous):/.test(key) && key.includes(":" + prefix + ":")) {
        localStorage.setItem(key.replace(":" + prefix + ":", ":" + credentials.groupId + ":"), localStorage.getItem(key)!);
      }
    }
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(credentials));
}

async function api<T>(path: string, method: "GET" | "POST", body?: unknown, credentials = pairedDevice()): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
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
}

export class PairSyncEngine {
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
    if (device) return api("/pair/invite", "POST", {});
    const result = await api<Credentials & { code: string; expiresAt: string }>("/pair/start", "POST", {}, null);
    await claimLocalDataForUser(result.groupId);
    saveDevice({groupId: result.groupId, token: result.token});
    this.update({ status: "idle" });
    await this.synchronize(result.groupId);
    return { code: result.code, expiresAt: result.expiresAt };
  }

  async joinCode(code: string): Promise<string> {
    const previous = pairedDevice();
    if (this.running) await this.running;
    const result = await api<Credentials>("/pair/join", "POST", { code }, null);
    await this.pull(result.groupId, result);
    if (previous?.groupId !== result.groupId) {
      await claimLocalDataForUser(result.groupId, db, previous?.groupId);
    }
    saveDevice(result);
    this.update({ status: "idle" });
    await this.synchronize(result.groupId);
    return result.groupId;
  }

  synchronize(groupId: string): Promise<SyncResult> {
    if (this.running) return this.running;
    this.running = this.performSync(groupId).finally(() => { this.running = null; });
    return this.running;
  }

  private async performSync(groupId: string): Promise<SyncResult> {
    const credentials = pairedDevice();
    if (!credentials || credentials.groupId !== groupId) throw new Error("Pair this device first.");
    const pendingBefore = await db.outbox.where("ownerKey").equals(groupId).count();
    if (!navigator.onLine) {
      this.update({ status: "offline", pending: pendingBefore, message: "Offline. Changes are saved on this device." });
      return { pushed: 0, pulled: 0, conflicts: 0, pending: pendingBefore, completedAt: null };
    }
    this.update({ status: "syncing", pending: pendingBefore, message: null });
    try {
      let pushed = 0;
      const queued = await db.outbox.where("ownerKey").equals(groupId).sortBy("createdAt");
      for (let index = 0; index < queued.length; index += 100) {
        const batch = queued.slice(index, index + 100);
        const result = await api<{ accepted: string[] }>("/sync", "POST", { items: batch }, credentials);
        await db.transaction("rw", db.outbox, async () => {
          for (const item of batch) {
            const latest = await db.outbox.get(item.id);
            if (result.accepted.includes(item.id) && latest && JSON.stringify(latest.payload) === JSON.stringify(item.payload)) {
              await db.outbox.delete(item.id);
            }
          }
        });
        pushed += result.accepted.length;
      }
      const pulled = await this.pull(groupId, credentials);
      const pending = await db.outbox.where("ownerKey").equals(groupId).count();
      const completedAt = new Date().toISOString();
      this.update({ status: "synced", pending, lastSyncedAt: completedAt, message: null });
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
    // Event keys contain millisecond server timestamps. Re-read a short
    // overlap on each run so a concurrent write with the same timestamp and
    // a smaller random suffix cannot fall behind the saved cursor.
    if (cursor) {
      const prefix = `groups/${groupId}/events/`;
      const timestamp = cursor.slice(prefix.length, prefix.length + 24);
      const millis = Date.parse(timestamp);
      if (cursor.startsWith(prefix) && Number.isFinite(millis)) {
        cursor = `${prefix}${new Date(millis - 60_000).toISOString()}`;
      }
    }
    for (;;) {
      const path = `/sync${cursor ? `?after=${encodeURIComponent(cursor)}` : ""}`;
      const page = await api<{ items: RemoteEvent[]; nextCursor: string | null; hasMore: boolean }>(path, "GET", undefined, credentials);
      if (page.items.length) await this.merge(groupId, page.items);
      pulled += page.items.length;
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
          if (!existing || (!existing.serverCreatedAt && attempt.serverCreatedAt)) await db.attempts.put(attempt);
        } else if (event.entity === "mastery") {
          const mastery = value as MasteryEvent;
          const existing = await db.masteryEvents.get(mastery.id);
          if (!existing || (!existing.serverCreatedAt && mastery.serverCreatedAt)) {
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
          if (!existing || existing.updatedAt < setting.updatedAt) await db.settings.put(setting);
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
