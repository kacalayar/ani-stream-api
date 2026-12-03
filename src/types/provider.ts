export type AudioTrack = "sub" | "dub";

export interface StreamSource {
  url: string;
  quality?: string;
  isM3U8: boolean;
  headers?: Record<string, string>;
}

export interface SubtitleTrack {
  url: string;
  lang: string;
  label?: string;
}

export interface WatchResult {
  provider: string;
  anilistId: number;
  episode: number;
  audio: AudioTrack;
  sources: StreamSource[];
  subtitles: SubtitleTrack[];
}

export interface ProviderContext {
  anilistId: number;
  episode: number;
  audio: AudioTrack;
}

export interface StreamProvider {
  readonly name: string;
  watch(ctx: ProviderContext): Promise<WatchResult>;
}
