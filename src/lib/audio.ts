export type AccentCode = "en-US" | "en-GB" | "en-AU";

export interface AudioAsset {
  path: string;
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
  private options: AudioControllerOptions;

  constructor(options: AudioControllerOptions = {}) {
    this.options = options;
  }

  stop(): void {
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
    const asset = audio?.assets?.[accent];

    if (asset) {
      try {
        this.options.onStatus?.("loading");
        const element = new Audio(assetUrl(asset.path));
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
        this.activeAudio = null;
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
  const ordered: AccentCode[] = ["en-US", "en-GB", "en-AU"];
  return ordered.filter((accent) => Boolean(audio?.assets?.[accent]));
}
