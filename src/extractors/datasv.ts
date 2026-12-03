import { DEFAULT_USER_AGENT, type ExtractorOptions } from "./types.js";

export interface DataSvSource {
  url: string;
  type: "mp4";
  quality: string;
}

export function canExtractDataSv(url: string): boolean {
  return /play\.echovideo\.ru\/embed-20\//i.test(String(url));
}

export async function extractDataSv(
  embedUrl: string,
  { fetchImpl = fetch, userAgent = DEFAULT_USER_AGENT }: ExtractorOptions = {}
): Promise<DataSvSource[]> {
  const url = new URL(String(embedUrl));
  const id = url.pathname.match(/^\/embed-20\/([^/]+)$/i)?.[1];
  if (!id) throw new Error(`Cannot extract DATASV id from ${embedUrl}`);

  const endpoint = new URL("/embed-20/getSources", url.origin);
  endpoint.searchParams.set("id", id);

  const response = await fetchImpl(endpoint, {
    headers: {
      "User-Agent": userAgent,
      Referer: embedUrl,
      "X-Requested-With": "XMLHttpRequest",
    },
  });
  if (!response.ok) throw new Error(`DATASV sources HTTP ${response.status}`);

  const data = (await response.json()) as { sources?: Record<string, string | string[]> };
  const sources: DataSvSource[] = [];
  for (const [quality, urls] of Object.entries(data?.sources ?? {})) {
    for (const source of Array.isArray(urls) ? urls : [urls]) {
      if (typeof source === "string" && source) {
        sources.push({ url: source, type: "mp4", quality });
      }
    }
  }

  const available = await Promise.all(
    sources.map(async (source) => {
      try {
        const check = await fetchImpl(source.url, {
          method: "HEAD",
          headers: { "User-Agent": userAgent, Referer: `${url.origin}/` },
        });
        return check.ok ? source : null;
      } catch {
        return null;
      }
    })
  );

  const valid = available.filter((s): s is DataSvSource => s !== null);
  if (!valid.length) throw new Error("DATASV response has no available sources");
  return valid;
}
