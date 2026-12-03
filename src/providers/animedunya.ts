import { json, episodeMeta, UA } from "../core/new-provider-utils.js";
import { getMedia } from "../core/anilist.js";
import { get as cacheGet, set as cacheSet, isFresh, SHOW_IDENTITY_TTL } from "../core/smartcache.js";
import { wreqFetch } from "../core/wreq.js";

const BASE = "https://anime-dunya.com";

async function fetchDunyaHtml(url: string): Promise<string> {
  const res = await wreqFetch(url, {
    session: "animedunya",
    headers: {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.text();
}

async function resolveMalId(anilistId: number | string): Promise<number> {
  const cacheKey = `np:animedunya:${anilistId}`;
  const cached = cacheGet<number>(cacheKey);
  if (isFresh(cached)) return cached.data;

  const media = await getMedia(anilistId);
  if (!media?.idMal) throw new Error("AnimeDunya: no MAL ID found");

  cacheSet(cacheKey, media.idMal, SHOW_IDENTITY_TTL);
  return media.idMal;
}

interface DunyaEpisode {
  streamId?: string | null;
  episodeNumber: number;
  filler?: boolean;
  translations?: Array<{ language?: string; title?: string }> | { title?: string };
}

function extractEpisodesList(html: string): DunyaEpisode[] {
  const match = html.match(/\\?"episodes\\?":\s*\[/);
  if (!match || match.index === undefined) return [];
  const idx = match.index;
  const matchLen = match[0].length;
  let braceCount = 1;
  let result = "[";
  for (let i = idx + matchLen; i < html.length; i++) {
    const char = html[i];
    if (char === "[") braceCount++;
    else if (char === "]") braceCount--;
    result += char;
    if (braceCount === 0) break;
  }
  try {
    const cleanStr = result.replace(/\\u0026/g, "&").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    return JSON.parse(cleanStr) as DunyaEpisode[];
  } catch {
    return [];
  }
}

interface DunyaStream {
  source?: string;
  subtitles?: Array<{ src: string; label?: string; srclang?: string; default?: boolean }>;
}

function extractStream(html: string): DunyaStream | null {
  const match = html.match(/\\?"stream\\?":\s*/);
  if (!match || match.index === undefined) return null;
  const idx = match.index;
  const matchLen = match[0].length;
  let braceCount = 0;
  let started = false;
  let result = "";
  for (let i = idx + matchLen; i < html.length; i++) {
    const char = html[i];
    if (char === "{") {
      braceCount++;
      started = true;
    } else if (char === "}") {
      braceCount--;
    }
    if (started) {
      result += char;
      if (braceCount === 0) break;
    }
  }
  try {
    const cleanStr = result.replace(/\\u0026/g, "&").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    return JSON.parse(cleanStr) as DunyaStream;
  } catch {
    const sourceMatch = html.match(/"source"\s*:\s*"([^"]+)"/);
    if (sourceMatch) {
      return { source: sourceMatch[1].replace(/\\/g, "") };
    }
    return null;
  }
}

export async function getEpisodes(
  anilistId: number | string,
  ctx: { media?: any; anizip?: any } = {}
) {
  const malId = await resolveMalId(anilistId);
  const html = await fetchDunyaHtml(`${BASE}/en/anime/${malId}`);
  if (!html) throw new Error("AnimeDunya: episodes fetch failed");

  let cdnBase = "https://cdn.anime-dunya.com/thumbnail/";
  let cdnExt = "small.jpg";

  const thumbMatch = html.match(
    /(https?:\/\/[^\s"'`<>]+?\/thumbnail\/)([a-zA-Z0-9]+?)\/((?:small|large)\.jpg)/
  );
  if (thumbMatch) {
    cdnBase = thumbMatch[1];
    cdnExt = thumbMatch[3];
  }

  const episodes = extractEpisodesList(html);
  const watchable = episodes.filter((ep) => ep.streamId !== null && ep.streamId !== undefined);
  const sub: Array<Record<string, unknown> & { number: number }> = [];

  for (const ep of watchable) {
    const epNum = ep.episodeNumber;
    const meta = episodeMeta(epNum, ctx);
    const customTitle = Array.isArray(ep.translations)
      ? ep.translations.find((t) => t.language === "en")?.title
      : ep.translations?.title;
    sub.push({
      id: `watch/animedunya/${anilistId}/sub/animedunya-${epNum}`,
      number: epNum,
      title: customTitle || meta.title || `Episode ${epNum}`,
      duration: meta.duration,
      audio: "sub",
      filler: ep.filler || meta.filler || false,
      uncensored: false,
      description: meta.description,
      image: ep.streamId ? `${cdnBase}${ep.streamId}/${cdnExt}` : meta.image,
      airDate: meta.airDate,
    });
  }

  sub.sort((a, b) => a.number - b.number);

  return {
    meta: {
      title: ctx.media?.title?.english ?? ctx.media?.title?.romaji ?? null,
      malId,
      source: "animedunya",
    },
    episodes: { sub, dub: [] },
  };
}

async function handleWatch(anilistId: string, audio: string, epNum: string) {
  const malId = await resolveMalId(anilistId);
  const html = await fetchDunyaHtml(`${BASE}/en/play/${malId}/${epNum}`);
  if (!html) return json({ error: "AnimeDunya watch fetch failed" }, 500);

  const streamData = extractStream(html);
  if (!streamData || !streamData.source) {
    return json({ error: "AnimeDunya: stream source not found" }, 404);
  }

  const subtitles = (streamData.subtitles || []).map((s) => ({
    url: s.src,
    label: s.label,
    srclang: s.srclang,
    default: s.default || false,
  }));

  const streams = [
    {
      url: streamData.source,
      type: "hls",
      server: "AnimeDunya",
      referer: `${BASE}/`,
      subtitles,
      priority: 5,
      isActive: true,
    },
  ];

  return json({
    anilistId: Number(anilistId),
    malId,
    episode: Number(epNum),
    audio,
    streams,
  });
}

export default {
  async fetch(request: Request) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET,OPTIONS",
          "Access-Control-Allow-Headers": "*",
        },
      });
    }
    const url = new URL(request.url);
    try {
      const m = url.pathname.match(/^\/watch\/animedunya\/(\d+)\/(sub|dub)\/animedunya-(\d+)\/?$/);
      if (m) return await handleWatch(m[1], m[2], m[3]);
      return json({ error: "Not found" }, 404);
    } catch (err: unknown) {
      const e = err as Error;
      return json({ error: e.message }, 500);
    }
  },
};
