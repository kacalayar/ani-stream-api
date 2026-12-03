import { DEFAULT_USER_AGENT, type ExtractorOptions } from "./types.js";

export function canExtractVidplay(url: string): boolean {
  return /play\.echovideo\.ru\/embed-[01]\//i.test(String(url));
}

export async function extractVidplay(
  embedUrl: string,
  { fetchImpl = fetch, userAgent = DEFAULT_USER_AGENT }: ExtractorOptions = {}
): Promise<string[]> {
  const url = new URL(String(embedUrl));
  const match = url.pathname.match(/^\/(embed-[01])\/([^/]+)$/i);
  const type = match?.[1];
  const id = match?.[2];
  if (!id || !type) throw new Error(`Cannot extract Vidplay id from ${embedUrl}`);

  const endpoint = new URL(`/${type}/getSources`, url.origin);
  endpoint.searchParams.set("id", id);

  const response = await fetchImpl(endpoint, {
    headers: {
      "User-Agent": userAgent,
      Referer: embedUrl,
      "X-Requested-With": "XMLHttpRequest",
    },
  });
  if (!response.ok) throw new Error(`Vidplay sources HTTP ${response.status}`);

  const data = (await response.json()) as {
    sources?: string | Array<string | { file?: string; url?: string }>;
  };
  const sources = Array.isArray(data?.sources)
    ? data.sources
        .map((item) => (typeof item === "string" ? item : item?.file ?? item?.url))
        .filter((item): item is string => Boolean(item))
    : typeof data?.sources === "string"
      ? [data.sources]
      : [];
  if (!sources.length) throw new Error("Vidplay response has no sources");
  return sources;
}
