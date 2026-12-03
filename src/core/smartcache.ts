import { getRuntime } from "./runtime.js";

export const SHOW_IDENTITY_TTL = 24 * 60 * 60 * 1000;
export const WATCH_TTL = 15 * 60 * 1000;
export const _CACHE_ENABLED = true;

export interface SmartCacheEntry<T = unknown> {
  data: T;
  ts: number;
  ttl: number;
  refreshAfter?: number;
}

export function isFresh(entry: SmartCacheEntry | null | undefined): entry is SmartCacheEntry {
  if (!entry) return false;
  if (!Number.isFinite(entry.ttl)) return true;
  return Date.now() - entry.ts < entry.ttl;
}

export function needsRefresh(entry: SmartCacheEntry | null | undefined): boolean {
  if (!entry || !entry.refreshAfter) return false;
  return Date.now() - entry.ts >= entry.refreshAfter;
}

export function mapTTL(status?: string): number {
  return status === "FINISHED" ? 7 * 24 * 60 * 60 * 1000 : 6 * 60 * 60 * 1000;
}

export function episodeTTL(status?: string): [number, number] {
  if (status === "FINISHED") return [24 * 60 * 60 * 1000, 12 * 60 * 60 * 1000];
  return [15 * 60 * 1000, 5 * 60 * 1000];
}

export function get<T = any>(key: string): SmartCacheEntry<T> | null {
  return getRuntime().cache.get<SmartCacheEntry<T>>(key);
}

export function set<T = unknown>(
  key: string,
  data: T,
  ttl = WATCH_TTL,
  refreshAfter?: number
): void {
  const entry: SmartCacheEntry<T> = { data, ts: Date.now(), ttl, refreshAfter };
  getRuntime().cache.set(key, entry, Number.isFinite(ttl) ? ttl : SHOW_IDENTITY_TTL);
}

export function del(key: string): void {
  getRuntime().cache.delete(key);
}

export async function delAsync(key: string): Promise<void> {
  del(key);
  const { upstashUrl, upstashToken } = getRuntime().config;
  if (!upstashUrl || !upstashToken) return;
  await fetch(upstashUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${upstashToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(["DEL", key]),
  }).catch(() => {});
}

export async function delByPrefixAsync(prefix: string): Promise<number> {
  return getRuntime().cache.deleteByPrefix(prefix);
}

export async function getAsync<T = any>(key: string): Promise<SmartCacheEntry<T> | null> {
  const local = get<T>(key);
  if (local) return local;

  const { upstashUrl, upstashToken } = getRuntime().config;
  if (!upstashUrl || !upstashToken) return null;

  try {
    const res = await fetch(upstashUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${upstashToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(["GET", key]),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { result?: string | null };
    if (!json.result) return null;
    const parsed = JSON.parse(json.result) as SmartCacheEntry<T>;
    if (isFresh(parsed)) {
      getRuntime().cache.set(key, parsed, Number.isFinite(parsed.ttl) ? parsed.ttl : WATCH_TTL);
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export async function setAsync<T = unknown>(
  key: string,
  data: T,
  ttl = WATCH_TTL,
  refreshAfter?: number
): Promise<void> {
  set(key, data, ttl, refreshAfter);

  const { upstashUrl, upstashToken } = getRuntime().config;
  if (!upstashUrl || !upstashToken) return;

  const entry: SmartCacheEntry<T> = { data, ts: Date.now(), ttl, refreshAfter };
  const ttlMs = Number.isFinite(ttl) && ttl > 0 ? Math.ceil(ttl) : WATCH_TTL;
  await fetch(upstashUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${upstashToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(["SET", key, JSON.stringify(entry), "PX", ttlMs]),
  }).catch(() => {});
}
