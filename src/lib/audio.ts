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
  private playId = 0;
  private options: AudioControllerOptions;

  constructor(options: AudioControllerOptions = {}) {
    this.options = options;
  }

  stop(): void {
    this.playId += 1;
    if (this.activeAudio) {
      this.activeAudio.pause();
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
        // Calling play() during the tap is essential on iPad Safari. Awaiting a
        // fetch or a timer first can permanently lose the user gesture.
        const appleTouch = /iPad|iPhone|iPod/u.test(navigator.userAgent) ||
          (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
        const primary = appleTouch && asset.fallbackPath ? asset.fallbackPath : asset.path;
        const element = new Audio(assetUrl(primary));
        this.activeAudio = element;
        element.playbackRate = rate;
        element.preload = "auto";
        await element.play();
        if (playId !== this.playId) throw new Error("Playback was superseded.");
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
        if (asset.fallbackPath) {
          const fallback = new Audio(assetUrl(asset.fallbackPath));
          fallback.playbackRate = rate;
          this.activeAudio = fallback;
          try {
            await fallback.play();
            if (playId !== this.playId) throw new Error("Playback was superseded.");
            this.options.onStatus?.("playing");
            fallback.addEventListener("ended", () => {
              if (this.activeAudio === fallback) {
                this.activeAudio = null;
                this.options.onStatus?.("idle");
              }
            }, { once: true });
            return { source: "packaged", accent };
          } catch {
            if (playId !== this.playId) throw new Error("Playback was superseded.");
            this.activeAudio = null;
          }
        }
        if (accent === "en-US" && audio?.assets?.["en-GB"]) {
          return this.play({ term, accent: "en-GB", audio, rate });
        }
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
  if (audio?.fallback && !Object.keys(audio.assets).length) return ["en-US","en-GB"];
  const ordered: AccentCode[] = ["en-US", "en-GB", "en-AU"];
  return ordered.filter((accent) => Boolean(audio?.assets?.[accent]));
}
