import { DEFAULT_USER_AGENT, type ExtractorOptions } from "./types.js";

export function canExtractVidmoly(url: string): boolean {
  return /vidmoly\.(net|biz|to)/i.test(String(url));
}

export async function extractVidmoly(
  embedUrl: string,
  { fetchImpl = fetch, userAgent = DEFAULT_USER_AGENT, referer }: ExtractorOptions = {}
): Promise<string[]> {
  const url = String(embedUrl).startsWith("//") ? `https:${embedUrl}` : String(embedUrl);
  const response = await fetchImpl(url, {
    headers: { "User-Agent": userAgent, Referer: referer ?? "https://animenosub.to/" },
    redirect: "follow",
  });
  if (!response.ok) throw new Error(`Vidmoly fetch HTTP ${response.status}`);

  const html = await response.text();
  const match = html.match(/sources:\s*\[\s*\{\s*file:\s*['"]([^'"]+\.m3u8[^'"]*)['"]/);
  if (!match) throw new Error("Vidmoly m3u8 not found in embed HTML");
  return [match[1]];
}
