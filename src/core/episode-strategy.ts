import { getAsync, setAsync, isFresh, needsRefresh, episodeTTL } from "./smartcache.js";
import { getEpisodes as anihqEpisodes } from "../providers/anihq.js";
import { getEpisodes as reanimeEpisodes } from "../providers/reanime.js";
import { getEpisodes as anikotoEpisodes } from "../providers/anikoto.js";
import { getEpisodes as animeggEpisodes } from "../providers/animegg.js";
import { getEpisodes as animenosubEpisodes } from "../providers/animenosub.js";
import { getEpisodes as anizoneEpisodes } from "../providers/anizone.js";
import { getEpisodes as aniwavesEpisodes } from "../providers/aniwaves.js";
import { getEpisodes as pahenimeEpisodes } from "../providers/pahenime.js";
import { getEpisodes as kaaEpisodes } from "../providers/kickassanime.js";
import { getEpisodes as animedunyaEpisodes } from "../providers/animedunya.js";
import { getEpisodes as animeonsenEpisodes } from "../providers/animeonsen.js";
import { getEpisodes as anipmEpisodes } from "../providers/anipm.js";
import { getEpisodes as animeheavenEpisodes } from "../providers/animeheaven.js";
import { getEpisodes as mmaniEpisodes } from "../providers/mmani.js";
import { getEpisodes as animesaltEpisodes } from "../providers/animesalt.js";
import type { AnimeMedia } from "./anilist.js";

const bgRunning = new Set<string>();

function bg(key: string, fn: () => Promise<void>): void {
  if (bgRunning.has(key)) return;
  bgRunning.add(key);
  Promise.resolve()
    .then(fn)
    .catch((e: unknown) =>
      console.error(`[bg:${key}]`, e instanceof Error ? e.message : String(e))
    )
    .finally(() => bgRunning.delete(key));
}

async function withCache<T>(key: string, status: string, fetchFn: () => Promise<T>): Promise<T> {
  const [ttl, refreshAfter] = episodeTTL(status);
  const entry = await getAsync<T>(key);

  if (isFresh(entry)) {
    if (needsRefresh(entry)) {
      bg(key, async () => {
        const data = await fetchFn();
        await setAsync(key, data, ttl, refreshAfter);
      });
    }
    return entry.data;
  }

  const data = await fetchFn();
  await setAsync(key, data, ttl, refreshAfter);
  return data;
}

function orderEpisodeFields(data: Record<string, unknown> | null | undefined) {
  if (!data?.episodes || typeof data.episodes !== "object") return data;
  const episodes = Object.fromEntries(
    Object.entries(data.episodes as Record<string, unknown[]>).map(([audio, list]) => [
      audio,
      Array.isArray(list)
        ? list.map((item) => {
            const { id, audio: itemAudio, sourceNumber, ...episode } = item as Record<
              string,
              unknown
            >;
            return {
              ...(id === undefined ? {} : { id }),
              ...(sourceNumber === undefined ? {} : { sourceNumber }),
              ...(itemAudio === undefined ? {} : { audio: itemAudio }),
              ...episode,
            };
          })
        : list,
    ])
  );
  return { ...data, episodes };
}

type SafeResult =
  | { ok: true; data: unknown }
  | { ok: false; error: string; stack?: string };

async function safe(label: string, fn: () => Promise<unknown>): Promise<SafeResult> {
  try {
    const res = await fn();
    return { ok: true, data: orderEpisodeFields(res as Record<string, unknown>) };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[ep:${label}]`, msg);
    return { ok: false, error: msg };
  }
}

const PROVIDER_ALIASES: Record<string, string> = {
  anihq: "anihq",
  reanime: "reanime",
  anikoto: "anikoto",
  animegg: "animegg",
  animenosub: "animenosub",
  anizone: "anizone",
  aniwaves: "aniwaves",
  pahenime: "pahenime",
  kaa: "kaa",
  animedunya: "animedunya",
  animeonsen: "animeonsen",
  anipm: "anipm",
  animeheaven: "animeheaven",
  mmani: "mmani",
  animesalt: "animesalt",
};

export function resolveProviders(rawNames: string[]) {
  const resolved = new Set<string>();
  const unknown: string[] = [];
  for (const raw of rawNames) {
    const name = PROVIDER_ALIASES[raw.toLowerCase()];
    if (name) resolved.add(name);
    else unknown.push(raw);
  }
  return { resolved, unknown };
}

export interface EpisodeCtx {
  media: AnimeMedia | null;
  anizip: unknown;
  maxPages?: number;
}

function providerFns(
  anilistId: number | string,
  status: string,
  ctx: EpisodeCtx
): Record<string, () => Promise<unknown>> {
  return {
    anihq: () => withCache(`epv:match4:anihq:${anilistId}`, status, () => anihqEpisodes(anilistId, ctx)),
    reanime: () => withCache(`epv:match4:reanime:${anilistId}`, status, () => reanimeEpisodes(anilistId, ctx)),
    anikoto: () => withCache(`epv:match4:anikoto:${anilistId}`, status, () => anikotoEpisodes(anilistId, ctx)),
    animegg: () => withCache(`epv:match4:animegg:${anilistId}`, status, () => animeggEpisodes(anilistId, ctx)),
    animenosub: () => withCache(`epv:match4:animenosub:${anilistId}`, status, () => animenosubEpisodes(anilistId, ctx)),
    anizone: () => withCache(`epv:match4:anizone:${anilistId}`, status, () => anizoneEpisodes(anilistId, ctx)),
    aniwaves: () => withCache(`epv:match4:aniwaves:${anilistId}`, status, () => aniwavesEpisodes(anilistId, ctx)),
    pahenime: () => withCache(`epv:match4:pahenime:${anilistId}`, status, () => pahenimeEpisodes(anilistId, ctx)),
    kaa: () => withCache(`epv:match4:kaa:${anilistId}`, status, () => kaaEpisodes(anilistId, ctx)),
    animedunya: () => withCache(`epv:animedunya:${anilistId}`, status, () => animedunyaEpisodes(anilistId, ctx)),
    animeonsen: () => withCache(`epv:match4:animeonsen:${anilistId}`, status, () => animeonsenEpisodes(anilistId, ctx)),
    anipm: () => withCache(`epv:match3:anipm:${anilistId}`, status, () => anipmEpisodes(anilistId, ctx)),
    animeheaven: () => withCache(`epv:match1:animeheaven:${anilistId}`, status, () => animeheavenEpisodes(anilistId, ctx)),
    mmani: () => withCache(`epv:match1:mmani:${anilistId}`, status, () => mmaniEpisodes(anilistId, ctx)),
    animesalt: () => withCache(`epv:match4:animesalt:${anilistId}`, status, () => animesaltEpisodes(anilistId, ctx)),
  };
}

export async function buildFilteredEpisodesWithCache(
  anilistId: number | string,
  providers: Set<string>,
  media: AnimeMedia | null,
  anizip: unknown
) {
  const status = media?.status ?? "RELEASING";
  const ctx: EpisodeCtx = { media, anizip, maxPages: undefined };
  const fns = providerFns(anilistId, status, ctx);

  const pairs = await Promise.all(
    [...providers].map(async (name) => {
      const result = await safe(name, fns[name]);
      return [name, result.ok ? result.data : { error: result.error }];
    })
  );

  return Object.fromEntries(pairs) as Record<string, unknown>;
}

export async function buildEpisodesWithCache(
  anilistId: number | string,
  media: AnimeMedia | null,
  anizip: unknown
) {
  const status = media?.status ?? "RELEASING";
  const ctx: EpisodeCtx = { media, anizip, maxPages: undefined };
  const fns = providerFns(anilistId, status, ctx);
  const names = Object.keys(fns);

  const results = await Promise.all(names.map((name) => safe(name, fns[name])));
  return Object.fromEntries(
    names.map((name, i) => {
      const r = results[i];
      return [name, r.ok ? r.data : { error: r.error }];
    })
  ) as Record<string, unknown>;
}
