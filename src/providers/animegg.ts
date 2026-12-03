import { getMedia } from "../core/anilist.js";
import {
  attr,
  buildTitles,
  episodeMeta,
  expectedCount,
  fetchHtml,
  findTopSlugs,
  getPrequelOffset,
  json,
  selectSeries,
  stripTags,
} from "../core/new-provider-utils.js";
import { get, set, isFresh, SHOW_IDENTITY_TTL } from "../core/smartcache.js";

const BASE = "https://www.animegg.org";
const SEARCH_CACHE_TTL = 2 * 60_000;
const searchCache = new Map<string, { results: Array<{ slug: string; text: string }>; expiresAt: number }>();

async function search(query: string) {
  const key = String(query).trim().toLowerCase();
  const cached = searchCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.results.map((result) => ({ ...result }));
  }
  const html = await fetchHtml(`${BASE}/search/?q=${encodeURIComponent(query)}`);
  const results: Array<{ slug: string; text: string }> = [];
  for (const m of html.matchAll(/<a\b[^>]*class=["'][^"']*\bmse\b[^"']*["'][^>]*>[\s\S]*?<\/a>/gi)) {
    const tag = m[0].match(/<a\b[^>]*>/i)?.[0] ?? "";
    const href = attr(tag, "href");
    const slug = href.match(/^\/series\/([^/?#]+)/)?.[1];
    if (!slug) continue;
    const strong = m[0].match(/<strong[^>]*>([\s\S]*?)<\/strong>/i)?.[1];
    results.push({ slug, text: strong ? stripTags(strong) : slug.replace(/-/g, " ") });
  }
  searchCache.set(key, { results, expiresAt: Date.now() + SEARCH_CACHE_TTL });
  while (searchCache.size > 160) {
    const firstKey = searchCache.keys().next().value;
    if (firstKey) searchCache.delete(firstKey);
  }
  return results.map((result) => ({ ...result }));
}

interface ScrapedEpisode {
  number: number;
  title: string;
  epSlug: string;
  hasSub: boolean;
  hasDub: boolean;
}

async function scrapeSeries(slug: string): Promise<ScrapedEpisode[]> {
  const html = await fetchHtml(`${BASE}/series/${slug}`);
  const pageTitle = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  const isDubVariant = /(?:^|[-\s(])dub(?:bed)?(?:$|[-\s)])/i.test(
    `${slug} ${stripTags(pageTitle)}`
  );
  const episodes: ScrapedEpisode[] = [];
  for (const m of html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
    const block = m[1];
    if (!/\banm_det_pop\b/.test(block)) continue;
    const link = block.match(/<a\b[^>]*class=["'][^"']*anm_det_pop[^"']*["'][^>]*>/i)?.[0] ?? "";
    const href = attr(link, "href").replace(/#.*$/, "").replace(/^\//, "");
    const strong = stripTags(block.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i)?.[1] ?? "");
    const rangeMatch = strong.match(/(\d+)-(\d+)\s*$/);
    const numMatch = rangeMatch || strong.match(/(\d+)\s*$/);
    if (!numMatch || !href) continue;
    const number = parseInt(numMatch[1]);
    const title =
      stripTags(block.match(/<i\b[^>]*class=["'][^"']*anititle[^"']*["'][^>]*>([\s\S]*?)<\/i>/i)?.[1] ?? "") ||
      strong;
    const audio: string[] = [];
    if (/\bbtn-subbed\b/.test(block)) audio.push("sub");
    if (/\bbtn-dubbed\b/.test(block)) audio.push("dub");
    episodes.push({
      number,
      title,
      epSlug: href,
      hasSub: audio.includes("sub"),
      hasDub: audio.includes("dub") || (!audio.length && isDubVariant),
    });
  }
  episodes.sort((a, b) => a.number - b.number);
  const seen = new Set<number>();
  return episodes.filter((e) => (seen.has(e.number) ? false : (seen.add(e.number), true)));
}

async function scrapeEmbed(embedId: string) {
  const html = await fetchHtml(`${BASE}/embed/${embedId}`, { Referer: BASE });
  const m = html.match(/var\s+videoSources\s*=\s*(\[[\s\S]*?\]);/);
  if (!m) return [];
  let parsed: Array<{ bk?: string; label?: string; file?: string }> = [];
  try {
    const asJson = m[1]
      .replace(/([{,]\s*)([a-zA-Z_][a-zA-Z0-9_]*)\s*:/g, '$1"$2":')
      .replace(/:\s*'([^']*)'/g, ': "$1"');
    parsed = JSON.parse(asJson) as typeof parsed;
  } catch {
    return [];
  }
  return parsed
    .map((s) => {
      let backup: string | null = null;
      if (s.bk) {
        try {
          backup = decodeURIComponent(atob(s.bk));
        } catch {
          backup = null;
        }
      }
      return {
        quality: s.label || "unknown",
        url: s.file ? (s.file.startsWith("http") ? s.file : `${BASE}${s.file}`) : "",
        backup,
      };
    })
    .filter((s) => s.url);
}

async function scrapeEpisodeWatch(epSlug: string, audio: string) {
  const html = await fetchHtml(`${BASE}/${epSlug}`, { Referer: BASE });
  const title = stripTags(
    html.match(/<div\b[^>]*class=["'][^"']*info[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i)?.[1] ??
      ""
  );
  const tabs: Array<{ embedId: string; embedUrl: string; server: string; normalized: string }> = [];
  for (const m of html.matchAll(/<a\b[^>]*data-toggle=["']tab["'][^>]*>/gi)) {
    const tag = m[0];
    const embedId = attr(tag, "data-id");
    const server = attr(tag, "data-mirror") || "AnimeGG";
    const version = attr(tag, "data-version") || "subbed";
    if (!embedId) continue;
    const normalized = version.startsWith("dub") ? "dub" : "sub";
    if (audio === "all" || normalized === audio) {
      tabs.push({ embedId, embedUrl: `${BASE}/embed/${embedId}`, server, normalized });
    }
  }
  const results = await Promise.allSettled(
    tabs.map(async (tab, i) => {
      const sources = await scrapeEmbed(tab.embedId);
      const streams: unknown[] = sources.map((s, j) => ({
        url: s.url,
        type: s.url.includes(".m3u8") ? "hls" : "mp4",
        quality: s.quality,
        backup: s.backup,
        audio: tab.normalized,
        server: tab.server,
        embed: tab.embedUrl,
        referer: `${new URL(tab.embedUrl).origin}/`,
        priority: tabs.length - i,
        isActive: i === 0 && j === 0,
      }));
      streams.push({
        url: tab.embedUrl,
        type: "embed",
        audio: tab.normalized,
        server: `${tab.server}-embed`,
        referer: `${new URL(tab.embedUrl).origin}/`,
        priority: 1,
        isActive: false,
      });
      return streams;
    })
  );
  return { title, streams: results.flatMap((r) => (r.status === "fulfilled" ? r.value : [])) };
}

async function searchFn(
  query: string,
  cache: Map<string, Promise<Array<{ slug: string; text: string }>>>
) {
  const cachedSearch = async (value: string) => {
    const key = value.trim().toLowerCase();
    if (!cache.has(key)) {
      cache.set(
        key,
        search(value).catch((error) => {
          cache.delete(key);
          throw error;
        })
      );
    }
    return [...(await cache.get(key)!)];
  };
  const r1 = await cachedSearch(query);
  const compact = query.split(/\s+/)[0].replace(/[^a-zA-Z0-9]/g, "");
  if (compact.length >= 4 && compact.toLowerCase() !== query.toLowerCase()) {
    try {
      const r2 = await cachedSearch(compact);
      const seen = new Set(r1.map((r) => r.slug));
      r2.forEach((r) => {
        if (!seen.has(r.slug)) r1.push(r);
      });
    } catch {}
  }
  return r1;
}

function explicitAudio(candidate: { slug: string; title?: string }) {
  const value = `${candidate.slug} ${candidate.title ?? ""}`;
  if (/(?:^|[-\s(])dub(?:bed)?(?:$|[-\s)])/i.test(value)) return "dub";
  if (/(?:^|[-\s(])sub(?:bed)?(?:$|[-\s)])/i.test(value)) return "sub";
  return null;
}

interface VariantInfo {
  slug: string;
  title: string;
  mode: "local" | "offset";
  offset: number;
  score: number;
}

async function resolveSeries(anilistId: number | string, ctx: any = {}) {
  const cacheKey = `np:match6:animegg:${anilistId}`;
  const cached = get<{ sub: VariantInfo | null; dub: VariantInfo | null; offset: number }>(cacheKey);
  if (isFresh(cached)) return cached.data;

  const media = ctx.media ?? (await getMedia(anilistId));
  const titles = buildTitles(media, ctx.anizip);
  const searchCache = new Map<string, Promise<Array<{ slug: string; text: string }>>>();
  const candidates = await findTopSlugs(titles, (query) => searchFn(query, searchCache), 6);
  const expected = expectedCount(media, ctx.anizip);
  const offset = await getPrequelOffset(anilistId).catch(() => 0);
  const isSingleMovie = String(media?.format ?? "").toUpperCase() === "MOVIE" || expected === 1;
  const pageCache = new Map<string, Promise<ScrapedEpisode[]>>();
  const scrapeCached = async (slug: string) => {
    if (!pageCache.has(slug)) pageCache.set(slug, scrapeSeries(slug));
    return pageCache.get(slug)!;
  };
  const selectVariant = async (audio: "sub" | "dub"): Promise<VariantInfo | null> => {
    const matching = candidates.filter(
      (candidate) => !explicitAudio(candidate) || explicitAudio(candidate) === audio
    );
    const selected = await selectSeries(
      matching,
      async (slug) => {
        const rows = await scrapeCached(slug);
        return rows.filter((episode) => (audio === "sub" ? episode.hasSub : episode.hasDub));
      },
      expected,
      media?.status,
      offset,
      { minScore: isSingleMovie ? 0.9 : 0.65 }
    );
    return selected
      ? { slug: selected.slug, title: selected.title, mode: selected.mode, offset, score: selected.score }
      : null;
  };
  const [sub, dub] = await Promise.all([selectVariant("sub"), selectVariant("dub")]);
  if (!sub && !dub) throw new Error(`AnimeGG match not found for AniList ${anilistId}`);
  const data = { sub, dub, offset };
  set(cacheKey, data, SHOW_IDENTITY_TTL);
  return data;
}

function buildEpisodeLists(
  anilistId: number | string,
  series: VariantInfo,
  providerEpisodes: ScrapedEpisode[],
  ctx: any,
  expected: number | null
) {
  const sub: unknown[] = [];
  const dub: unknown[] = [];
  for (const src of providerEpisodes) {
    const number = series.mode === "offset" ? src.number - series.offset : src.number;
    if (number < 1) continue;
    if (expected && number > expected) continue;
    const meta = episodeMeta(number, ctx);
    const base = {
      number,
      title: meta.title ?? src.title ?? `Episode ${number}`,
      duration: meta.duration,
      filler: meta.filler,
      uncensored: meta.uncensored,
      description: meta.description,
      image: meta.image,
      airDate: meta.airDate,
      sourceNumber: src.number,
    };
    if (src.hasSub)
      sub.push({ ...base, id: `watch/animegg/${anilistId}/sub/animegg-${number}`, audio: "sub" });
    if (src.hasDub)
      dub.push({ ...base, id: `watch/animegg/${anilistId}/dub/animegg-${number}`, audio: "dub" });
  }
  return { sub, dub };
}

export async function getEpisodes(anilistId: number | string, ctx: any = {}) {
  const media = ctx.media ?? (await getMedia(anilistId));
  const localCtx = { ...ctx, media };
  const series = await resolveSeries(anilistId, localCtx);
  const expected = expectedCount(media, ctx.anizip);
  const subRows = series.sub ? await scrapeSeries(series.sub.slug) : [];
  const dubRows = series.dub
    ? series.dub.slug === series.sub?.slug
      ? subRows
      : await scrapeSeries(series.dub.slug)
    : [];
  const score = series.sub?.score ?? series.dub?.score ?? 0;
  return {
    meta: {
      id: series.sub?.slug ?? series.dub?.slug,
      title: series.sub?.title ?? series.dub?.title,
      source: "animegg",
      matchScore: Number(score.toFixed(3)),
      numbering: series.sub?.mode ?? series.dub?.mode,
      episodeOffset: (series.sub ?? series.dub)?.mode === "offset" ? series.offset : 0,
    },
    episodes: {
      sub: series.sub ? buildEpisodeLists(anilistId, series.sub, subRows, localCtx, expected).sub : [],
      dub: series.dub ? buildEpisodeLists(anilistId, series.dub, dubRows, localCtx, expected).dub : [],
    },
  };
}

async function handleWatch(anilistId: string, audio: "sub" | "dub", epNum: string, ctx: any = {}) {
  const series = await resolveSeries(anilistId, ctx);
  const variant = series[audio];
  if (!variant) {
    return json({ error: `AnimeGG ${audio} source not found for AniList ${anilistId}` }, 404);
  }
  const providerEp = variant.mode === "offset" ? Number(epNum) + series.offset : Number(epNum);
  const episodes = await scrapeSeries(variant.slug);
  const ep = episodes.find((e) => e.number === providerEp);
  if (!ep) return json({ error: `AnimeGG episode ${providerEp} not found` }, 404);
  const watch = await scrapeEpisodeWatch(ep.epSlug, audio);
  return json({
    anilistId: Number(anilistId),
    episode: Number(epNum),
    providerEpisode: providerEp,
    audio,
    title: watch.title,
    streams: watch.streams,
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
      const m = url.pathname.match(/^\/watch\/animegg\/(\d+)\/(sub|dub)\/animegg-(\d+)\/?$/);
      if (m) return await handleWatch(m[1], m[2] as "sub" | "dub", m[3]);
      return json({ error: "Not found" }, 404);
    } catch (err: unknown) {
      const e = err as Error & { rawBody?: string };
      return json({ error: e.message }, 500);
    }
  },
};
