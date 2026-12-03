import { getMedia } from "../core/anilist.js";
import {
  UA,
  buildTitles,
  decodeEntities,
  episodeMeta,
  expectedCount,
  findTopSlugs,
  getPrequelOffset,
  json,
  selectSeries,
  stripTags,
} from "../core/new-provider-utils.js";
import { get, set, isFresh, SHOW_IDENTITY_TTL } from "../core/smartcache.js";

const BASE = "https://animeheaven.me";
const REQUEST_TIMEOUT_MS = 20_000;
const SEARCH_CACHE_TTL = 2 * 60_000;

interface HttpError extends Error {
  status?: number;
  rawBody?: string;
}

const cookieJar = new Map<string, string>();

function captureCookies(response: Response): void {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const setCookie = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
  for (const raw of setCookie) {
    const parts = String(raw)
      .split(";")
      .map((part) => part.trim());
    const pair = parts[0] ?? "";
    const index = pair.indexOf("=");
    if (index <= 0) continue;
    const name = pair.slice(0, index).trim();
    const value = pair.slice(index + 1);
    const maxAge = parts.slice(1).find((part) => /^max-age=/i.test(part))?.split("=")[1];
    if (!value || (maxAge !== undefined && Number(maxAge) <= 0)) cookieJar.delete(name);
    else cookieJar.set(name, value);
  }
}

function cookieHeader(key?: string): string {
  const jar = new Map(cookieJar);
  if (key) jar.set("key", key);
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function heavenFetch(
  path: string,
  {
    params,
    headers = {},
    key,
  }: { params?: Record<string, string | number>; headers?: Record<string, string>; key?: string } = {}
): Promise<string> {
  const url = new URL(path, BASE);
  for (const [name, value] of Object.entries(params ?? {})) url.searchParams.set(name, String(value));
  const cookie = cookieHeader(key);
  const response = await fetch(url, {
    headers: {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      Referer: `${BASE}/`,
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  captureCookies(response);
  const body = await response.text();
  if (!response.ok) {
    const error: HttpError = new Error(`AnimeHeaven HTTP ${response.status}: ${url.pathname}`);
    error.status = response.status;
    error.rawBody = body.slice(0, 1200);
    throw error;
  }
  return body;
}

const ATTRS = `((?:[^>"']|"[^"]*"|'[^']*')*)`;

function attribute(attributes: string, name: string): string {
  const match = attributes.match(
    new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i")
  );
  return match ? decodeEntities(match[1] ?? match[2] ?? "") : "";
}

function slugify(value: string): string {
  return String(value)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function parseSearchResults(html: string) {
  const results: Array<{ id: string; title: string; image?: string }> = [];
  for (const match of html.matchAll(new RegExp(`<a\\b${ATTRS}>([\\s\\S]*?)</a>`, "gi"))) {
    const href = attribute(match[1], "href");
    if (!/anime\.php\?/i.test(href)) continue;
    const id = href.split("?")[1]?.trim();
    const inner = match[2];
    const fastName = inner.match(
      /<([a-z][a-z0-9]*)\b[^>]*class=["'][^"']*\bfastname\b[^"']*["'][^>]*>([\s\S]*?)<\/\1>/i
    )?.[2];
    const imgTag = inner.match(new RegExp(`<img\\b${ATTRS}>`, "i"))?.[1] ?? "";
    const title = (fastName ? stripTags(fastName) : "") || attribute(imgTag, "alt").trim();
    if (!id || !title) continue;
    const src = attribute(imgTag, "src");
    let image: string | undefined;
    try {
      image = src ? new URL(src, BASE).href : undefined;
    } catch {
      image = undefined;
    }
    results.push({ id, title, image });
  }
  return results;
}

function decodeKey(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export interface HeavenEpisode {
  number: number;
  title: string;
  key: string;
  hasSub: boolean;
  hasDub: boolean;
}

export function parseEpisodes(html: string): HeavenEpisode[] {
  const episodes: HeavenEpisode[] = [];
  for (const match of html.matchAll(new RegExp(`<a\\b${ATTRS}>([\\s\\S]*?)</a>`, "gi"))) {
    const attributes = match[1];
    const inner = match[2];
    const text = stripTags(inner);
    const attrs = [
      attribute(attributes, "onmouseover"),
      attribute(attributes, "onclick"),
      attribute(attributes, "href"),
    ].join(" ");

    if (!/(?:gate[ha]\s*\(|gate\.php|episode)/i.test(`${attrs} ${text}`)) continue;

    const key =
      attrs.match(/gate[ha]\s*\(\s*["']([^"']+)["']/i)?.[1] ||
      attrs.match(/gate[ha]\s*\(\s*([^,)\s]+)/i)?.[1] ||
      attribute(attributes, "href").match(/[?&](?:key|id)=([^&#]+)/i)?.[1];

    const watch2 = inner.match(
      /<[^>]*class=["'][^"']*\bwatch2\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i
    )?.[1];
    const rawNum =
      (watch2 ? stripTags(watch2) : "") ||
      text.match(/episode\s*([0-9]+(?:\.[0-9]+)?)/i)?.[1] ||
      text.match(/^([0-9]+(?:\.[0-9]+)?)$/)?.[1] ||
      "";
    if (!key || !rawNum) continue;

    const number = Number(rawNum.replace(/^0+(\d)/, "$1"));
    if (!Number.isInteger(number)) continue;

    episodes.push({
      number,
      title: `Episode ${number}`,
      key: decodeKey(key),
      hasSub: true,
      hasDub: false,
    });
  }
  const byKey = new Map(episodes.map((episode) => [episode.key, episode]));
  const seen = new Set<number>();
  return [...byKey.values()]
    .sort((a, b) => a.number - b.number)
    .filter((episode) => (seen.has(episode.number) ? false : (seen.add(episode.number), true)));
}

export function parseGateSources(html: string): string[] | null {
  if (/watch\s+episode\s+on\s+animeheaven\.me/i.test(stripTags(html))) return null;
  const sources: string[] = [];
  for (const video of html.matchAll(/<video\b[\s\S]*?<\/video>/gi)) {
    for (const source of video[0].matchAll(new RegExp(`<source\\b${ATTRS}>`, "gi"))) {
      let src = attribute(source[1], "src").trim();
      if (src.startsWith("//")) src = `https:${src}`;
      if (/^https?:\/\//i.test(src)) sources.push(src);
    }
  }
  const unique = [...new Set(sources)];
  return unique.sort((a, b) => Number(/\.mp4(?:$|\?)/i.test(b)) - Number(/\.mp4(?:$|\?)/i.test(a)));
}

function absoluteUrl(value: unknown): string {
  let href = String(value ?? "").trim();
  if (href.startsWith("//")) href = `https:${href}`;
  return /^https?:\/\//i.test(href) ? href : "";
}

export interface GateDownload {
  url: string;
  label: string;
}

export function parseGateDownloads(html: string): GateDownload[] {
  if (/watch\s+episode\s+on\s+animeheaven\.me/i.test(stripTags(html))) return [];
  const downloads: GateDownload[] = [];
  for (const match of html.matchAll(new RegExp(`<a\\b${ATTRS}>([\\s\\S]*?)</a>`, "gi"))) {
    const url = absoluteUrl(attribute(match[1], "href"));
    if (!url) continue;
    const label = stripTags(match[2]);
    if (!/download/i.test(label) && !/\bdwn\s*\(/i.test(match[2])) continue;
    downloads.push({ url, label });
  }
  const seen = new Set<string>();
  return downloads.filter((download) =>
    seen.has(download.url) ? false : (seen.add(download.url), true)
  );
}

function downloadKey(url: string): string {
  return String(url).replace(/[?&]d$/, "");
}

export function pairDownloads(sources: string[], downloads: GateDownload[]) {
  return sources.map((url) => {
    const match =
      downloads.find((download) => downloadKey(download.url) === downloadKey(url)) ??
      (sources.length === 1 && downloads.length === 1 ? downloads[0] : undefined);
    return match?.url;
  });
}

const searchCache = new Map<
  string,
  { promise: Promise<Array<{ id: string; title: string; image?: string }>>; expiresAt: number }
>();

function cachedSearch(query: string) {
  const key = String(query).trim().replace(/\s+/g, " ").toLowerCase();
  const cached = searchCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.promise.then((results) => results.map((result) => ({ ...result })));
  }
  const promise = heavenFetch("/fastsearch.php", {
    params: { xhr: 1, s: query },
    headers: { Accept: "text/html,*/*" },
  }).then(parseSearchResults);
  promise.catch(() => {
    if (searchCache.get(key)?.promise === promise) searchCache.delete(key);
  });
  searchCache.set(key, { promise, expiresAt: Date.now() + SEARCH_CACHE_TTL });
  while (searchCache.size > 160) {
    const firstKey = searchCache.keys().next().value;
    if (firstKey) searchCache.delete(firstKey);
  }
  return promise.then((results) => results.map((result) => ({ ...result })));
}

async function search(query: string) {
  let results = await cachedSearch(query);
  if (!results.length) {
    const compact = query.toLowerCase().replace(/[^a-z0-9]/g, "");
    const noApostrophes = query.replace(/[’']s\b/gi, "").replace(/[’']/g, "");
    const variants = [noApostrophes, compact].filter(
      (variant, index, all) =>
        variant.length >= 3 &&
        variant.toLowerCase() !== query.toLowerCase() &&
        all.indexOf(variant) === index
    );
    for (const variant of variants) {
      results = await cachedSearch(variant).catch(() => []);
      if (results.length) break;
    }
  }
  const bySlug = new Map<string, { slug: string; text: string; id: string; image?: string }>();
  for (const result of results) {
    const slug = slugify(result.title) || result.id;
    if (!bySlug.has(slug)) {
      bySlug.set(slug, { slug, text: result.title, id: result.id, image: result.image });
    }
  }
  return [...bySlug.values()];
}

async function scrapeSeries(animeId: string) {
  return parseEpisodes(await heavenFetch(`/anime.php?${animeId}`));
}

async function fetchGateSources(key: string, referer = `${BASE}/`) {
  const html = await heavenFetch("/gate.php", {
    key,
    headers: {
      Referer: referer,
      Origin: BASE,
      "Cache-Control": "no-cache",
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "same-origin",
    },
  });
  const sources = parseGateSources(html);
  return sources ? { sources, downloads: parseGateDownloads(html) } : null;
}

function isDubEntry(candidate: { slug: string; title?: string }): boolean {
  return /(?:^|[-\s(])dub(?:bed)?(?:$|[-\s)])/i.test(
    `${candidate.slug} ${candidate.title ?? ""}`
  );
}

interface ResolvedHeavenSeries {
  id: string;
  slug: string;
  title: string;
  mode: "local" | "offset";
  offset: number;
  score: number;
}

async function resolveSeries(anilistId: number | string, ctx: any = {}): Promise<ResolvedHeavenSeries> {
  const cacheKey = `np:match1:animeheaven:${anilistId}`;
  const cached = get<ResolvedHeavenSeries>(cacheKey);
  if (isFresh(cached)) return cached.data;

  const media = ctx.media ?? (await getMedia(anilistId));
  const titles = buildTitles(media, ctx.anizip);
  const candidates = (await findTopSlugs(titles, search)).filter(
    (candidate) => !isDubEntry(candidate)
  );
  const idBySlug = new Map(candidates.map((candidate) => [candidate.slug, String(candidate.id)]));
  const expected = expectedCount(media, ctx.anizip);
  const offset = await getPrequelOffset(anilistId).catch(() => 0);
  const selected = await selectSeries(
    candidates,
    (slug) => scrapeSeries(idBySlug.get(slug)!),
    expected,
    media?.status,
    offset
  );
  if (!selected) throw new Error(`AnimeHeaven match not found for AniList ${anilistId}`);
  const data: ResolvedHeavenSeries = {
    id: idBySlug.get(selected.slug) ?? String(selected.slug),
    slug: selected.slug,
    title: selected.title,
    mode: selected.mode,
    offset,
    score: selected.score,
  };
  set(cacheKey, data, SHOW_IDENTITY_TTL);
  return data;
}

function buildEpisodeLists(
  anilistId: number | string,
  series: ResolvedHeavenSeries,
  providerEpisodes: HeavenEpisode[],
  ctx: any,
  expected: number | null
) {
  const sub: unknown[] = [];
  for (const src of providerEpisodes) {
    const number = series.mode === "offset" ? src.number - series.offset : src.number;
    if (number < 1) continue;
    if (expected && number > expected) continue;
    const meta = episodeMeta(number, ctx);
    sub.push({
      number,
      title: meta.title ?? src.title ?? `Episode ${number}`,
      duration: meta.duration,
      filler: meta.filler,
      uncensored: meta.uncensored,
      description: meta.description,
      image: meta.image,
      airDate: meta.airDate,
      sourceNumber: src.number,
      id: `watch/animeheaven/${anilistId}/sub/animeheaven-${number}`,
      audio: "sub",
    });
  }
  return { sub, dub: [] };
}

export async function getEpisodes(anilistId: number | string, ctx: any = {}) {
  const media = ctx.media ?? (await getMedia(anilistId));
  const localCtx = { ...ctx, media };
  const series = await resolveSeries(anilistId, localCtx);
  const episodes = await scrapeSeries(series.id);
  const expected = expectedCount(media, ctx.anizip);
  return {
    meta: {
      id: series.id,
      title: series.title,
      source: "animeheaven",
      matchScore: Number(series.score.toFixed(3)),
      numbering: series.mode,
      episodeOffset: series.mode === "offset" ? series.offset : 0,
    },
    episodes: buildEpisodeLists(anilistId, series, episodes, localCtx, expected),
  };
}

async function handleWatch(anilistId: string, audio: string, epNum: string, ctx: any = {}) {
  if (audio !== "sub") return json({ error: "AnimeHeaven only provides sub streams" }, 404);
  const series = await resolveSeries(anilistId, ctx);
  const providerEp = series.mode === "offset" ? Number(epNum) + series.offset : Number(epNum);
  const episodes = await scrapeSeries(series.id);
  const ep = episodes.find((episode) => episode.number === providerEp);
  if (!ep) return json({ error: `AnimeHeaven episode ${providerEp} not found` }, 404);

  const gate = await fetchGateSources(ep.key, `${BASE}/anime.php?${series.id}`);
  if (!gate?.sources.length) {
    return json({ error: `AnimeHeaven returned no playable source for episode ${providerEp}` }, 404);
  }
  const { sources, downloads } = gate;
  const paired = pairDownloads(sources, downloads);

  return json({
    anilistId: Number(anilistId),
    episode: Number(epNum),
    providerEpisode: providerEp,
    audio,
    streams: sources.map((url, index) => ({
      url,
      type: "mp4",
      server: "AnimeHeaven",
      audio,
      referer: `${BASE}/`,
      priority: sources.length - index,
      isActive: index === 0,
      ...(paired[index] ? { download: paired[index] } : {}),
    })),
    downloads: downloads.map(({ url, label }) => ({
      url,
      label,
      type: "mp4",
      server: "AnimeHeaven",
      referer: `${BASE}/`,
    })),
  });
}

export default {
  async fetch(request: Request) {
    const url = new URL(request.url);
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
    try {
      const m = url.pathname.match(/^\/watch\/animeheaven\/(\d+)\/(sub|dub)\/animeheaven-(\d+)\/?$/);
      if (m) return await handleWatch(m[1], m[2], m[3]);
      return json({ error: "Not found" }, 404);
    } catch (err: unknown) {
      const e = err as HttpError;
      return json({ error: e.message }, 500);
    }
  },
};
