export const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface ExtractorOptions {
  fetchImpl?: FetchLike;
  userAgent?: string;
  referer?: string;
}

export interface VideoExtractor {
  name: string;
  matches: (url: string) => boolean;
  extract: (embedUrl: string, options?: ExtractorOptions) => Promise<unknown[]>;
}
