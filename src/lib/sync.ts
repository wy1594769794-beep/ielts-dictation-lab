import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  type AttemptEvent,
  type DailyPlan,
  type MasteryEvent,
  type OutboxItem,
  type PersonalWord,
  type UserSetting,
  DictationDatabase,
  db,
  rebuildMasteryStatesFromEvents, mergePersonal,
} from "./db";

export type SyncStatus = "disabled" | "offline" | "idle" | "syncing" | "synced" | "failed";

export interface SyncSnapshot {
  status: SyncStatus;
  pending: number;
  lastSyncedAt: string | null;
  message: string | null;
}

export interface SyncResult {
  pushed: number;
  pulled: number;
  conflicts: number;
  pending: number;
  completedAt: string | null;
}

export interface RuntimeCloudConfig {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
}

declare global {
  interface Window {
    __IELTS_DICTATION_CONFIG__?: RuntimeCloudConfig;
  }
}

export function readCloudConfig(): RuntimeCloudConfig {
  const viteEnv = (
    import.meta as ImportMeta & {
      env?: Record<string, string | undefined>;
    }
  ).env;
  const runtime =
    typeof window === "undefined" ? undefined : window.__IELTS_DICTATION_CONFIG__;
  return {
    supabaseUrl: runtime?.supabaseUrl ?? viteEnv?.VITE_SUPABASE_URL,
    supabaseAnonKey:
      runtime?.supabaseAnonKey ?? viteEnv?.VITE_SUPABASE_ANON_KEY,
  };
}

export function createConfiguredSupabaseClient(
  config: RuntimeCloudConfig = readCloudConfig(),
): SupabaseClient | null {
  if (!config.supabaseUrl || !config.supabaseAnonKey) return null;
  return createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
}

/** Null by design when env vars are absent; local/offline use remains complete. */
export const supabase = createConfiguredSupabaseClient();

export class SyncConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncConflictError";
  }
}

type SyncListener = (snapshot: SyncSnapshot) => void;

export class SupabaseSyncEngine {
  private readonly listeners = new Set<SyncListener>();
  private running: Promise<SyncResult> | null = null;
  private snapshot: SyncSnapshot;

  constructor(
    private readonly database: DictationDatabase = db,
    private readonly client: SupabaseClient | null = supabase,
  ) {
    this.snapshot = {
      status: client ? "idle" : "disabled",
      pending: 0,
      lastSyncedAt: null,
      message: client ? null : "Cloud sync is not configured.",
    };
  }

  getSnapshot(): SyncSnapshot {
    return { ...this.snapshot };
  }

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => this.listeners.delete(listener);
  }

  async synchronize(userId: string): Promise<SyncResult> {
    if (this.running) return this.running;
    this.running = this.performSynchronization(userId).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async performSynchronization(userId: string): Promise<SyncResult> {
    const pendingBefore = await this.database.outbox
      .where("ownerKey")
      .equals(userId)
      .count();
    if (!this.client) {
      this.update({
        status: "disabled",
        pending: pendingBefore,
        message: "Cloud sync is not configured.",
      });
      return {
        pushed: 0,
        pulled: 0,
        conflicts: 0,
        pending: pendingBefore,
        completedAt: null,
      };
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      this.update({
        status: "offline",
        pending: pendingBefore,
        message: "Offline. Changes are safely queued on this device.",
      });
      return {
        pushed: 0,
        pulled: 0,
        conflicts: 0,
        pending: pendingBefore,
        completedAt: null,
      };
    }

    this.update({ status: "syncing", pending: pendingBefore, message: null });
    try {
      const { data: userData, error: userError } = await this.client.auth.getUser();
      if (userError) throw userError;
      if (userData.user?.id !== userId) {
        throw new Error("The active cloud account does not match the local user.");
      }

      const push = await this.pushOutbox(userId);
      const pull = await this.pullRemote(userId);
      const pending = await this.database.outbox
        .where("ownerKey")
        .equals(userId)
        .count();
      const completedAt = new Date().toISOString();
      await this.database.syncCursors.put({
        ownerKey: userId,
        lastPulledAt: pull.cursor,
        lastSyncedAt: completedAt,
        updatedAt: completedAt,
      });

      const failed = push.errors > 0;
      this.update({
        status: failed ? "failed" : "synced",
        pending,
        lastSyncedAt: completedAt,
        message: failed
          ? `${push.errors} change${push.errors === 1 ? "" : "s"} need attention.`
          : null,
      });
      return {
        pushed: push.pushed,
        pulled: pull.pulled,
        conflicts: push.conflicts,
        pending,
        completedAt,
      };
    } catch (error) {
      const message = errorMessage(error);
      const pending = await this.database.outbox
        .where("ownerKey")
        .equals(userId)
        .count();
      this.update({ status: "failed", pending, message });
      return {
        pushed: 0,
        pulled: 0,
        conflicts: error instanceof SyncConflictError ? 1 : 0,
        pending,
        completedAt: null,
      };
    }
  }

  private async pushOutbox(userId: string): Promise<{
    pushed: number;
    conflicts: number;
    errors: number;
  }> {
    const items = await this.database.outbox
      .where("ownerKey")
      .equals(userId)
      .toArray();
    const due = items
      .filter((item) => item.nextAttemptAt <= new Date().toISOString())
      .sort(
        (left, right) =>
          entityPriority(left) - entityPriority(right) ||
          left.createdAt.localeCompare(right.createdAt),
      );
    let pushed = 0;
    let conflicts = 0;
    let errors = 0;
    for (const item of due) {
      try {
        await this.pushItem(item);
        await this.database.outbox.delete(item.id);
        pushed += 1;
      } catch (error) {
        const conflict = error instanceof SyncConflictError;
        if (conflict) conflicts += 1;
        errors += 1;
        const attemptCount = item.attemptCount + 1;
        const delay = conflict
          ? 24 * 60 * 60 * 1_000
          : Math.min(60 * 60 * 1_000, 2 ** attemptCount * 1_000);
        await this.database.outbox.put({
          ...item,
          attemptCount,
          nextAttemptAt: new Date(Date.now() + delay).toISOString(),
          lastError: errorMessage(error),
        });
      }
    }
    return { pushed, conflicts, errors };
  }

  private async pushItem(item: OutboxItem): Promise<void> {
    if (!this.client) throw new Error("Cloud sync is not configured.");
    const payload = requireRecord(item.payload);
    if (item.entity === "daily_plan") {
      const row = toPlanRow(payload);
      const { error } = await this.client.from("daily_plans").insert(row);
      if (error && error.code !== "23505") throw error;
      if (error?.code === "23505") {
        const { data, error: readError } = await this.client
          .from("daily_plans")
          .select("*")
          .eq("user_id", row.user_id)
          .eq("training_date", row.training_date)
          .single();
        if (readError) throw readError;
        await this.database.dailyPlans.put(
          planFromRow(requireRecord(data as unknown)),
        );
      }
      return;
    }
    if (item.entity === "attempt") {
      const row = toAttemptRow(payload);
      const { error } = await this.client.from("attempt_events").insert(row);
      // A uniqueness conflict means this logical first attempt was already
      // accepted by another device. Pulling keeps both audit events locally,
      // while canonical selection counts the server-confirmed one only.
      if (error && error.code !== "23505") throw error;
      if (error?.code === "23505") {
        let query = this.client.from("attempt_events").select("*");
        if (row.phase === "daily" && row.is_first_attempt) {
          query = query
            .eq("user_id", row.user_id)
            .eq("plan_id", row.plan_id)
            .eq("word_id", row.word_id)
            .eq("phase", "daily")
            .eq("is_first_attempt", true);
        } else {
          query = query.eq("id", row.id);
        }
        const { data, error: readError } = await query.maybeSingle();
        if (readError) throw readError;
        if (data) await this.mergeRemoteAttempt(attemptFromRow(requireRecord(data)));
      }
      return;
    }
    if (item.entity === "mastery") {
      const row = toMasteryRow(payload);
      const { error } = await this.client.from("mastery_events").insert(row);
      if (!error) return;
      if (error.code === "23505") {
        const { data } = await this.client
          .from("mastery_events")
          .select("id")
          .eq("id", row.id)
          .maybeSingle();
        if (data) return;
      }
      if (error.code === "40001" || error.code === "23505") {
        throw new SyncConflictError(
          "A newer Mastered/Restore change exists on another device. The stale change was preserved locally for review.",
        );
      }
      throw error;
    }
    if (item.entity === "personal_word") {
      const { data, error } = await this.client
        .from("personal_words")
        .upsert(toPersonalWordRow(payload), { onConflict: "id" })
        .select("*")
        .single();
      if (error) throw error;
      await mergePersonal(
        personalWordFromRow(requireRecord(data as unknown)), this.database,
      );
      return;
    }
    const { data, error } = await this.client
      .from("user_settings")
      .upsert(toSettingRow(payload), { onConflict: "id" })
      .select("*")
      .single();
    if (error) throw error;
    await this.database.settings.put(
      settingFromRow(requireRecord(data as unknown)),
    );
  }

  private async mergeRemoteAttempt(attempt: AttemptEvent): Promise<void> {
    const existing = await this.database.attempts.get(attempt.id);
    if (!existing) {
      await this.database.attempts.add(attempt);
    } else if (!existing.serverCreatedAt) {
      await this.database.attempts.put({
        ...existing,
        serverCreatedAt: attempt.serverCreatedAt,
      });
    }
  }

  private async pullRemote(userId: string): Promise<{ pulled: number; cursor: string }> {
    if (!this.client) throw new Error("Cloud sync is not configured.");
    const cursorRecord = await this.database.syncCursors.get(userId);
    const cursor = cursorRecord?.lastPulledAt ?? null;
    const { data: serverTime, error: timeError } = await this.client.rpc("sync_server_time");
    if (timeError || typeof serverTime !== "string") {
      throw timeError ?? new Error("Cloud server did not return a sync time.");
    }

    const [planRows, attemptRows, masteryRows, personalRows, settingRows] =
      await Promise.all([
        fetchPages(async (from, to) => {
          const response = await this.client!
            .from("daily_plans")
            .select("*")
            .eq("user_id", userId)
            .range(from, to);
          return { data: response.data as unknown[] | null, error: response.error };
        }),
        fetchPages(async (from, to) => {
          let query = this.client!
            .from("attempt_events")
            .select("*")
            .eq("user_id", userId)
            .lte("server_created_at", serverTime)
            .order("server_created_at", { ascending: true });
          if (cursor) query = query.gt("server_created_at", cursor);
          const response = await query.range(from, to);
          return { data: response.data as unknown[] | null, error: response.error };
        }),
        fetchPages(async (from, to) => {
          let query = this.client!
            .from("mastery_events")
            .select("*")
            .eq("user_id", userId)
            .lte("server_created_at", serverTime)
            .order("server_created_at", { ascending: true });
          if (cursor) query = query.gt("server_created_at", cursor);
          const response = await query.range(from, to);
          return { data: response.data as unknown[] | null, error: response.error };
        }),
        fetchPages(async (from, to) => {
          let query = this.client!
            .from("personal_words")
            .select("*")
            .eq("user_id", userId)
            .lte("updated_at", serverTime)
            .order("updated_at", { ascending: true });
          if (cursor) query = query.gt("updated_at", cursor);
          const response = await query.range(from, to);
          return { data: response.data as unknown[] | null, error: response.error };
        }),
        fetchPages(async (from, to) => {
          let query = this.client!
            .from("user_settings")
            .select("*")
            .eq("user_id", userId)
            .lte("updated_at", serverTime)
            .order("updated_at", { ascending: true });
          if (cursor) query = query.gt("updated_at", cursor);
          const response = await query.range(from, to);
          return { data: response.data as unknown[] | null, error: response.error };
        }),
      ]);

    let pulled = 0;
    await this.database.transaction(
      "rw",
      [
        this.database.dailyPlans,
        this.database.attempts,
        this.database.masteryEvents,
        this.database.masteryStates,
        this.database.personalWords,
        this.database.settings,
      ],
      async () => {
        for (const raw of planRows) {
          const plan = planFromRow(requireRecord(raw));
          await this.database.dailyPlans.put(plan);
          pulled += 1;
        }
        for (const raw of attemptRows) {
          const attempt = attemptFromRow(requireRecord(raw));
          const existing = await this.database.attempts.get(attempt.id);
          if (!existing) await this.database.attempts.add(attempt);
          else if (!existing.serverCreatedAt) {
            await this.database.attempts.put({
              ...existing,
              serverCreatedAt: attempt.serverCreatedAt,
            });
          }
          pulled += 1;
        }
        for (const raw of masteryRows) {
          const event = masteryFromRow(requireRecord(raw));
          const existing = await this.database.masteryEvents.get(event.id);
          if (!existing) await this.database.masteryEvents.add(event);
          else if (!existing.serverCreatedAt) {
            await this.database.masteryEvents.put({
              ...existing,
              resultingVersion: event.resultingVersion,
              serverCreatedAt: event.serverCreatedAt,
            });
          }
          pulled += 1;
        }
        if (masteryRows.length) {
          const events = await this.database.masteryEvents
            .where("ownerKey")
            .equals(userId)
            .toArray();
          const states = rebuildMasteryStatesFromEvents(events);
          await this.database.masteryStates
            .where("ownerKey")
            .equals(userId)
            .delete();
          if (states.length) await this.database.masteryStates.bulkAdd(states);
        }
        for (const raw of personalRows) {
          const word = personalWordFromRow(requireRecord(raw));
          const existing = await this.database.personalWords.get(word.id);
          if (!existing || existing.updatedAt <= word.updatedAt) {
            await mergePersonal(word,this.database);
          }
          pulled += 1;
        }
        for (const raw of settingRows) {
          const setting = settingFromRow(requireRecord(raw));
          const existing = await this.database.settings.get(setting.id);
          if (!existing || existing.updatedAt <= setting.updatedAt) {
            await this.database.settings.put(setting);
          }
          pulled += 1;
        }
      },
    );
    return { pulled, cursor: serverTime };
  }

  private update(patch: Partial<SyncSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener(this.getSnapshot());
  }
}

export const syncEngine = new SupabaseSyncEngine();

export async function requestMagicLink(
  email: string,
  redirectTo = typeof window === "undefined" ? undefined : window.location.origin,
  client: SupabaseClient | null = supabase,
): Promise<void> {
  if (!client) throw new Error("Cloud sync is not configured.");
  const { error } = await client.auth.signInWithOtp({
    email,
    options: redirectTo ? { emailRedirectTo: redirectTo } : undefined,
  });
  if (error) throw error;
}

export async function signOutCloud(
  client: SupabaseClient | null = supabase,
): Promise<void> {
  if (!client) return;
  const { error } = await client.auth.signOut();
  if (error) throw error;
}

async function fetchPages(
  fetchPage: (
    from: number,
    to: number,
  ) => Promise<{
    data: unknown[] | null;
    error: { message: string; code?: string } | null;
  }>,
): Promise<unknown[]> {
  const pageSize = 500;
  const output: unknown[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    const page = data ?? [];
    output.push(...page);
    if (page.length < pageSize) return output;
  }
}

function entityPriority(item: OutboxItem): number {
  return {
    daily_plan: 0,
    attempt: 1,
    mastery: 2,
    personal_word: 3,
    setting: 4,
  }[item.entity];
}

function toPlanRow(value: Record<string, unknown>): Record<string, unknown> {
  return {
    id: value.id,
    user_id: value.userId,
    training_date: value.trainingDate,
    timezone: value.timezone,
    seed: value.seed,
    word_order: value.wordOrder,
    created_at: value.createdAt,
    updated_at: value.updatedAt,
  };
}

function toAttemptRow(value: Record<string, unknown>): Record<string, unknown> {
  return {
    id: value.id,
    user_id: value.userId,
    plan_id: value.planId,
    word_id: value.wordId,
    vocabulary_kind: value.vocabularyKind,
    training_date: value.trainingDate,
    phase: value.phase,
    is_first_attempt: value.isFirstAttempt,
    canonical_slot: value.canonicalSlot,
    answer: value.answer,
    normalized_answer: value.normalizedAnswer,
    outcome: value.outcome,
    uncertain: value.uncertain,
    mastered_requested: value.masteredRequested,
    accepted_variant: value.acceptedVariant,
    elapsed_ms: value.elapsedMs ?? 0,
    device_id: value.deviceId,
    client_created_at: value.clientCreatedAt,
  };
}

function toMasteryRow(value: Record<string, unknown>): Record<string, unknown> {
  return {
    id: value.id,
    user_id: value.userId,
    word_id: value.wordId,
    action: value.action,
    expected_version: value.expectedVersion,
    resulting_version: value.resultingVersion,
    device_id: value.deviceId,
    client_created_at: value.clientCreatedAt,
  };
}

function toPersonalWordRow(value: Record<string, unknown>): Record<string, unknown> {
  return {
    id: value.id,
    user_id: value.userId,
    term: value.term,
    normalized_term: value.normalizedTerm,
    ipa: value.ipa,
    part_of_speech: value.partOfSpeech,
    english_definition: value.englishDefinition,
    chinese_definition: value.chineseDefinition,
    accepted_variants: value.acceptedVariants,
    notes: value.notes,
    created_at: value.createdAt,
    updated_at: value.updatedAt,
    deleted_at: value.deletedAt,
    version: value.version,
  };
}

function toSettingRow(value: Record<string, unknown>): Record<string, unknown> {
  return {
    id: value.id,
    user_id: value.userId,
    key: value.key,
    value: value.value,
    updated_at: value.updatedAt,
  };
}

function planFromRow(row: Record<string, unknown>): DailyPlan {
  const userId = requiredString(row.user_id);
  return {
    id: requiredString(row.id),
    userId,
    ownerKey: userId,
    trainingDate: requiredString(row.training_date),
    timezone: requiredString(row.timezone),
    seed: requiredString(row.seed),
    wordOrder: stringArray(row.word_order),
    createdAt: requiredString(row.created_at),
    updatedAt: requiredString(row.updated_at),
  };
}

function attemptFromRow(row: Record<string, unknown>): AttemptEvent {
  const userId = requiredString(row.user_id);
  return {
    id: requiredString(row.id),
    userId,
    ownerKey: userId,
    planId: nullableString(row.plan_id),
    wordId: requiredString(row.word_id),
    vocabularyKind: row.vocabulary_kind as AttemptEvent["vocabularyKind"],
    trainingDate: nullableString(row.training_date),
    phase: row.phase as AttemptEvent["phase"],
    isFirstAttempt: Boolean(row.is_first_attempt),
    canonicalSlot: nullableString(row.canonical_slot),
    answer: requiredStringAllowEmpty(row.answer),
    normalizedAnswer: requiredStringAllowEmpty(row.normalized_answer),
    outcome: row.outcome as AttemptEvent["outcome"],
    uncertain: Boolean(row.uncertain),
    masteredRequested: Boolean(row.mastered_requested),
    acceptedVariant: nullableString(row.accepted_variant),
    elapsedMs: Math.max(0, Number(row.elapsed_ms ?? 0)),
    deviceId: requiredString(row.device_id),
    clientCreatedAt: requiredString(row.client_created_at),
    serverCreatedAt: requiredString(row.server_created_at),
  };
}

function masteryFromRow(row: Record<string, unknown>): MasteryEvent {
  const userId = requiredString(row.user_id);
  return {
    id: requiredString(row.id),
    userId,
    ownerKey: userId,
    wordId: requiredString(row.word_id),
    action: row.action as MasteryEvent["action"],
    expectedVersion: Number(row.expected_version),
    resultingVersion: Number(row.resulting_version),
    deviceId: requiredString(row.device_id),
    clientCreatedAt: requiredString(row.client_created_at),
    serverCreatedAt: requiredString(row.server_created_at),
  };
}

function personalWordFromRow(row: Record<string, unknown>): PersonalWord {
  const userId = requiredString(row.user_id);
  return {
    id: requiredString(row.id),
    userId,
    ownerKey: userId,
    term: requiredString(row.term),
    normalizedTerm: requiredString(row.normalized_term),
    ipa: nullableString(row.ipa),
    partOfSpeech: nullableString(row.part_of_speech),
    englishDefinition: nullableString(row.english_definition),
    chineseDefinition: nullableString(row.chinese_definition),
    acceptedVariants: stringArray(row.accepted_variants),
    notes: nullableString(row.notes),
    createdAt: requiredString(row.created_at),
    updatedAt: requiredString(row.updated_at),
    deletedAt: nullableString(row.deleted_at),
    version: Number(row.version),
  };
}

function settingFromRow(row: Record<string, unknown>): UserSetting {
  const userId = requiredString(row.user_id);
  return {
    id: requiredString(row.id),
    userId,
    ownerKey: userId,
    key: requiredString(row.key),
    value: row.value,
    updatedAt: requiredString(row.updated_at),
  };
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Sync payload is not an object.");
  }
  return value as Record<string, unknown>;
}

function requiredString(value: unknown): string {
  if (typeof value !== "string" || !value.length) {
    throw new Error("Cloud row is missing a required string.");
  }
  return value;
}

function requiredStringAllowEmpty(value: unknown): string {
  if (typeof value !== "string") throw new Error("Cloud row has an invalid string.");
  return value;
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error("Cloud row has an invalid string array.");
  }
  return value as string[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
