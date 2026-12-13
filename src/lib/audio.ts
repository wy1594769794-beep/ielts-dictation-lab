export type AccentCode = "en-US" | "en-GB" | "en-AU";

export interface AudioAsset {
  path: string;
  fallbackPath?: string;
  label: string;
  voice: string;
  kind: "packaged-system-tts" | "packaged-neural" | "recording";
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
  private media?: HTMLAudioElement;
  private activeAudio: HTMLAudioElement | null = null;
  private playId = 0;
  private options: AudioControllerOptions;

  constructor(options: AudioControllerOptions = {}) {
    this.options = options;
  }

  stop(): void {
    this.playId += 1;
    if (this.activeAudio) {
      this.activeAudio.onended = null;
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
      this.options.onStatus?.("loading");
      const uk = audio?.assets["en-GB"];
      const candidates = [{path:asset.path,accent}];
      if (asset.fallbackPath) candidates.push({path:asset.fallbackPath,accent});
      if (accent === "en-US" && uk) candidates.push({path:uk.fallbackPath ?? uk.path,accent:"en-GB"});
      // Reusing one native media element preserves the first tap on mobile.
      const element = this.media ??= new Audio();
      for (const candidate of candidates) {
        if (!navigator.onLine && candidate.path.startsWith("https:")) continue;
        this.activeAudio = element;
        element.preload = "auto";
        element.src = assetUrl(candidate.path);
        element.playbackRate = rate;
        let timeout: number | undefined;
        try {
          await Promise.race([
            element.play(),
            new Promise<never>((_, reject) => {
              timeout = window.setTimeout(() => reject(new Error("Audio timeout")), 3500);
            })
          ]);
          if (this.playId !== playId) throw new Error("Playback was superseded.");
          this.options.onStatus?.("playing");
          element.onended = () => {
            if (this.playId === playId) {
              this.activeAudio = null;
              this.options.onStatus?.("idle");
            }
          };
          return {source:"packaged",accent:candidate.accent};
        } catch (error) {
          if (this.playId !== playId) throw new Error("Playback was superseded.");
          element.pause();
          this.activeAudio = null;
          // A blocked gesture is not a failed download. Changing accent cannot unlock it.
          if (typeof error === "object" && error && "name" in error && error.name === "NotAllowedError") {
            this.options.onStatus?.("error");
            throw error;
          }
        } finally {
          window.clearTimeout(timeout);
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
