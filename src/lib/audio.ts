export type AccentCode = "en-US" | "en-GB" | "en-AU";

export interface AudioAsset {
  path: string;
  fallbackPath?: string;
  label: string;
  voice: string;
  kind: "packaged-system-tts" | "recording";
}

export interface WordAudio {
  preferredAccent: AccentCode;
  assets: Partial<Record<AccentCode, AudioAsset>>;
  fallback?: {
    kind: "web-speech";
    requiresInstalledVoice: boolean;
  };
}

export type AudioStatus = "idle" | "loading" | "playing" | "error";

export interface PlayRequest {
  term: string;
  accent: AccentCode;
  audio?: WordAudio | null;
  rate?: number;
}

export interface PlayResult {
  source: "packaged" | "web-speech";
  accent: AccentCode;
}

export interface AudioControllerOptions {
  onStatus?: (status: AudioStatus) => void;
}

function assetUrl(path: string): string {
  if (/^https?:\/\//u.test(path)) return path;
  const base = import.meta.env.BASE_URL || "/";
  return `${base}${path}`.replace(/([^:]\/)\/+/gu, "$1");
}

function chooseVoice(accent: AccentCode): SpeechSynthesisVoice | null {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  return (
    voices.find((voice) => voice.lang.toLowerCase() === accent.toLowerCase()) ??
    voices.find((voice) => voice.lang.toLowerCase().startsWith(accent.slice(0, 2).toLowerCase())) ??
    null
  );
}

/**
 * Owns the single active audio channel. Starting a new accent always stops the
 * previous recording or speech utterance, so accent comparison cannot overlap.
 */
export class AudioController {
  private activeAudio: HTMLAudioElement | null = null;
  private activeSource: AudioBufferSourceNode | null = null;
  private context: AudioContext | null = null;
  private audioCache = new Map<string, Promise<AudioBuffer>>();
  private playId = 0;
  private playingTimer: number | null = null;
  private options: AudioControllerOptions;

  constructor(options: AudioControllerOptions = {}) {
    this.options = options;
  }

  stop(): void {
    this.playId += 1;
    if (this.playingTimer !== null) window.clearTimeout(this.playingTimer);
    this.playingTimer = null;
    if (this.activeSource) {
      try { this.activeSource.stop(); } catch { /* already ended */ }
      this.activeSource.disconnect();
      this.activeSource = null;
    }
    if (this.activeAudio) {
      this.activeAudio.pause();
      this.activeAudio.currentTime = 0;
      this.activeAudio = null;
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    this.options.onStatus?.("idle");
  }

  async play({ term, accent, audio, rate = 1 }: PlayRequest): Promise<PlayResult> {
    this.stop();
    const playId = this.playId;
    const asset = audio?.assets?.[accent];

    if (asset) {
      try {
        this.options.onStatus?.("loading");
        if (typeof AudioContext !== "undefined") {
          const context = this.context ?? new AudioContext();
          this.context = context;
          const resumed = context.resume();
          const load = (url: string) => {
            let pending = this.audioCache.get(url);
            if (!pending) {
              pending = fetch(url)
                .then((response) => {
                  if (!response.ok) throw new Error(`Audio HTTP ${response.status}`);
                  return response.arrayBuffer();
                })
                .then((bytes) => context.decodeAudioData(bytes))
                .catch((error: unknown) => { this.audioCache.delete(url); throw error; });
              this.audioCache.set(url, pending);
            }
            return pending;
          };
          const bufferPromise = load(assetUrl(asset.path)).catch((error: unknown) => asset.fallbackPath
            ? load(assetUrl(asset.fallbackPath)) : Promise.reject(error));
          const [buffer] = await Promise.all([bufferPromise, resumed]);
          if (playId !== this.playId) throw new Error("Playback was superseded.");
          const source = context.createBufferSource();
          source.buffer = buffer;
          source.playbackRate.value = rate;
          source.connect(context.destination);
          this.activeSource = source;
          source.onended = () => {
            if (this.activeSource === source) {
              this.activeSource = null;
              this.options.onStatus?.("idle");
            }
          };
          // Schedule silence in the same audio timeline, preserving the first consonant.
          source.start(context.currentTime + 0.5);
          this.playingTimer = window.setTimeout(() => {
            if (this.activeSource === source) this.options.onStatus?.("playing");
          }, 500);
          return { source: "packaged", accent };
        }
        // Old browsers still get a half-second lead-in.
        await new Promise((resolve) => window.setTimeout(resolve, 500));
        if (playId !== this.playId) throw new Error("Playback was superseded.");
        const element = new Audio(assetUrl(asset.fallbackPath ?? asset.path));
        this.activeAudio = element;
        element.playbackRate = rate;
        element.preload = "auto";
        await new Promise<void>((resolve, reject) => {
          element.addEventListener("playing", () => resolve(), { once: true });
          element.addEventListener("error", () => reject(new Error("Packaged audio could not be decoded.")), { once: true });
          element.play().catch(reject);
        });
        this.options.onStatus?.("playing");
        element.addEventListener("ended", () => {
          if (this.activeAudio === element) {
            this.activeAudio = null;
            this.options.onStatus?.("idle");
          }
        }, { once: true });
        return { source: "packaged", accent };
      } catch {
        if (playId !== this.playId) throw new Error("Playback was superseded.");
        this.activeAudio = null;
        if (asset.kind === "recording" && !asset.fallbackPath) {
          this.options.onStatus?.("error");
          throw new Error("The human recording is temporarily unavailable.");
        }
      }
    }

    if (audio?.fallback?.kind === "web-speech" || !asset) {
      if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
        this.options.onStatus?.("error");
        throw new Error("No packaged audio or browser speech voice is available.");
      }
      const utterance = new SpeechSynthesisUtterance(term);
      utterance.lang = accent;
      utterance.rate = Math.max(0.55, Math.min(1.15, rate));
      utterance.voice = chooseVoice(accent);
      this.options.onStatus?.("loading");
      await new Promise((resolve) => window.setTimeout(resolve, 500));
      if (playId !== this.playId) throw new Error("Playback was superseded.");
      await new Promise<void>((resolve, reject) => {
        utterance.onstart = () => resolve();
        utterance.onerror = () => reject(new Error("Browser speech failed."));
        window.speechSynthesis.speak(utterance);
      });
      this.options.onStatus?.("playing");
      utterance.onend = () => this.options.onStatus?.("idle");
      return { source: "web-speech", accent };
    }

    this.options.onStatus?.("error");
    throw new Error("Audio is unavailable for this item.");
  }
}

export function availableAccents(audio?: WordAudio | null): AccentCode[] {
  const ordered: AccentCode[] = ["en-GB", "en-US", "en-AU"];
  return ordered.filter((accent) => Boolean(audio?.assets?.[accent]));
}
