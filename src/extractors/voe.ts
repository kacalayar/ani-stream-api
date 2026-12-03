import { DEFAULT_USER_AGENT, type ExtractorOptions } from "./types.js";

export interface VoeCaption {
  url: string;
  label: string;
  srclang: string;
  default: boolean;
}

export interface VoeExtractResult {
  embedPage: string;
  title: string | null;
  hls: string;
  thumbnail: string | null;
  direct: string | null;
  captions: VoeCaption[];
  audio: unknown[];
}

export interface VoeSource {
  url: string;
  type: "hls";
  server: "VOE";
  referer: string;
  subtitles: VoeCaption[];
  title: string | null;
}

export function canExtractVoe(url: string): boolean {
  return /(?:^|\/\/)(?:www\.)?voe\.sx\/e\/[A-Za-z0-9_-]+(?:[/?#]|$)/i.test(String(url));
}

async function get(
  url: string,
  { fetchImpl = fetch, userAgent = DEFAULT_USER_AGENT, referer }: ExtractorOptions = {}
): Promise<Response> {
  const response = await fetchImpl(url, {
    redirect: "follow",
    headers: {
      "User-Agent": userAgent,
      Accept: "text/html,application/xhtml+xml,application/json,*/*",
      ...(referer ? { Referer: referer } : {}),
    },
  });
  if (!response.ok) throw new Error(`VOE HTTP ${response.status}: ${url}`);
  return response;
}

export function decodePayload(raw: string): Record<string, unknown> {
  const rot13 = raw.replace(/[a-zA-Z]/g, (character) => {
    const base = character <= "Z" ? 65 : 97;
    return String.fromCharCode(((character.charCodeAt(0) - base + 13) % 26) + base);
  });
  let step = rot13;
  for (const token of ["@$", "^^", "~@", "%?", "*~", "!!", "#&"]) {
    step = step.split(token).join("_");
  }
  step = step.split("_").join("");
  step = Buffer.from(step, "base64").toString("binary");
  step = step
    .split("")
    .map((character) => String.fromCharCode(character.charCodeAt(0) - 3))
    .join("");
  step = step.split("").reverse().join("");
  return JSON.parse(Buffer.from(step, "base64").toString("binary")) as Record<string, unknown>;
}

async function resolvePage(embedUrl: string, options: ExtractorOptions = {}) {
  let current = new URL(String(embedUrl)).href;
  const referer = options.referer ?? `${new URL(current).origin}/`;
  for (let attempt = 0; attempt < 8; attempt++) {
    const response = await get(current, { ...options, referer });
    const body = await response.text();
    const finalUrl = response.url || current;
    const redirect = body.match(/window\.location\.href\s*=\s*['"]([^'"]+)['"]/);
    if (redirect) {
      current = new URL(redirect[1], finalUrl).href;
      continue;
    }
    if (/Redirecting/i.test(body) && /permanentToken/.test(body)) {
      const next = body.match(/https?:\/\/[^'"]+\/e\/[^'"]+/);
      if (next) {
        current = next[0];
        continue;
      }
    }
    return { url: finalUrl, body };
  }
  throw new Error("VOE redirect limit exceeded");
}

function mapCaptions(captions: unknown): VoeCaption[] {
  if (!Array.isArray(captions)) return [];
  return captions
    .map((item): VoeCaption | null => {
      if (typeof item === "string") {
        return { url: item, label: "Subtitle", srclang: "und", default: false };
      }
      const obj = item as Record<string, unknown> | null;
      const url = (obj?.url ?? obj?.src ?? obj?.file) as string | undefined;
      if (!url) return null;
      const label = String(obj?.label ?? obj?.language ?? obj?.lang ?? "Subtitle");
      return {
        url,
        label,
        srclang: String(obj?.srclang ?? obj?.lang ?? obj?.language ?? "und"),
        default: Boolean(obj?.default),
      };
    })
    .filter((item): item is VoeCaption => item !== null);
}

export async function extract(
  embedUrl: string,
  options: ExtractorOptions = {}
): Promise<VoeExtractResult> {
  if (!canExtractVoe(embedUrl)) throw new Error(`Not a supported VOE embed: ${embedUrl}`);
  const page = await resolvePage(embedUrl, options);
  const payload = page.body.match(
    /<script[^>]*type\s*=\s*["']application\/json["'][^>]*>\s*(\[[\s\S]*?\])\s*<\/script>/i
  );
  if (!payload) throw new Error("VOE source payload not found");
  const records = JSON.parse(payload[1]) as unknown[];
  if (!Array.isArray(records) || !records.length || typeof records[0] !== "string") {
    throw new Error("VOE source payload has an unexpected shape");
  }
  const config = decodePayload(records[0]);
  const hls = config?.source;
  if (typeof hls !== "string" || !/^https?:\/\//i.test(hls)) {
    throw new Error("VOE payload has no HLS source URL");
  }
  return {
    embedPage: page.url,
    title: (config.title as string) ?? null,
    hls,
    thumbnail: (config.thumbnail as string) ?? null,
    direct: (config.direct_access_url as string) ?? null,
    captions: mapCaptions(config.captions),
    audio: Array.isArray(config.audio_languages) ? config.audio_languages : [],
  };
}

export async function extractVoe(
  embedUrl: string,
  options: ExtractorOptions = {}
): Promise<VoeSource[]> {
  const details = await extract(embedUrl, options);
  return [
    {
      url: details.hls,
      type: "hls",
      server: "VOE",
      referer: `${new URL(String(embedUrl)).origin}/`,
      subtitles: details.captions,
      title: details.title,
    },
  ];
}
