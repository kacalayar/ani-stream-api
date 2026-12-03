import { httpFetch, UpstreamHttpError } from "./http.js";
import type { ProxyPool } from "./proxy.js";
import type { MemoryCache } from "./cache.js";
import { getRuntime } from "./runtime.js";

export interface AnimeMedia {
  id: number;
  idMal: number | null;
  title: {
    english: string | null;
    romaji: string | null;
    native: string | null;
  };
  status: string;
  format: string | null;
  episodes: number | null;
  seasonYear: number | null;
  startDate?: { year: number | null } | null;
  genres: string[];
  synonyms?: string[];
  nextAiringEpisode?: unknown;
}

const ANILIST_GQL = "https://graphql.anilist.co";
const MEDIA_TTL_MS = 6 * 60 * 60 * 1000;

export function forgetMedia(anilistId: number | string): void {
  getRuntime().cache.delete(`anilist:${Number(anilistId)}`);
}

export async function getMedia(
  anilistId: number | string,
  deps?: { cache: MemoryCache; proxyPool?: ProxyPool }
): Promise<AnimeMedia> {
  const id = Number(anilistId);
  const runtime = deps ?? getRuntime();

  return runtime.cache.getOrCompute(`anilist:${id}`, MEDIA_TTL_MS, async () => {
    const query = `query($id:Int){Media(id:$id,type:ANIME){id idMal title{english romaji native} status format episodes seasonYear startDate{year} genres synonyms nextAiringEpisode{episode airingAt timeUntilAiring}}}`;
    const res = await httpFetch(ANILIST_GQL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ query, variables: { id } }),
      proxyPool: runtime.proxyPool,
    });

    if (!res.ok) {
      throw new UpstreamHttpError(
        `AniList GraphQL returned HTTP ${res.status} for ID ${id}`,
        res.status,
        ANILIST_GQL
      );
    }

    const json = (await res.json()) as { data?: { Media?: AnimeMedia } };
    const media = json.data?.Media;
    if (!media) {
      throw new UpstreamHttpError(`AniList ID ${id} not found`, 404, ANILIST_GQL);
    }
    return media;
  });
}
