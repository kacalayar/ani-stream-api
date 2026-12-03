const SOCKS_PROTOCOLS = new Set(["socks5:", "socks5h:"]);
const HTTP_PROTOCOLS = new Set(["http:", "https:"]);
const DEFAULT_COOLDOWN_MS = 60_000;

export interface ProxyEntry {
  url: string;
  masked: string;
  protocol: string;
  failures: number;
  cooldownUntil: number;
  lastError?: string;
}

export function normalizeProxyUrl(raw: string): string {
  let trimmed = raw.trim();

  // Support `host:port:user:pass`, `user:pass:host:port`, or with `scheme://`
  const hostFirst = trimmed.match(
    /^(?:(https?|socks5h?):\/\/)?([^/:@]+):(\d+):([^:@]+):(.+)$/i
  );
  const userFirst = !hostFirst
    ? trimmed.match(/^(?:(https?|socks5h?):\/\/)?([^/:@]+):([^:@]+):([^/:@]+):(\d+)$/i)
    : null;
  if (hostFirst) {
    const [, scheme = "http", host, port, user, pass] = hostFirst;
    trimmed = `${scheme.toLowerCase()}://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}`;
  } else if (userFirst) {
    const [, scheme = "http", user, pass, host, port] = userFirst;
    trimmed = `${scheme.toLowerCase()}://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}`;
  } else if (/^[^/:@]+:\d+$/.test(trimmed)) {
    trimmed = `http://${trimmed}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      `Invalid proxy URL "${raw.trim()}". Expected socks5://, http://, https://, or host:port:user:pass`
    );
  }

  if (!SOCKS_PROTOCOLS.has(parsed.protocol) && !HTTP_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(
      `Unsupported proxy protocol "${parsed.protocol}". Use socks5://, http://, or https://`
    );
  }

  if (SOCKS_PROTOCOLS.has(parsed.protocol) && (!parsed.hostname || !parsed.port)) {
    throw new Error(`SOCKS5 proxy URL must include host and port`);
  }

  return trimmed.replace(/^socks5:\/\//i, "socks5h://");
}

export function maskProxyUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.port ? `…:${parsed.port}` : "…"}`;
  } catch {
    return "invalid-proxy";
  }
}

export class ProxyPool {
  private entries: ProxyEntry[];
  private cursor = 0;

  constructor(rawUrls: string[]) {
    this.entries = rawUrls.map((raw) => {
      const url = normalizeProxyUrl(raw);
      return {
        url,
        masked: maskProxyUrl(url),
        protocol: new URL(url).protocol,
        failures: 0,
        cooldownUntil: 0,
      };
    });
  }

  get hasProxies(): boolean {
    return this.entries.length > 0;
  }

  next(): ProxyEntry | null {
    if (!this.entries.length) return null;
    const now = Date.now();
    const healthy = this.entries.filter((e) => e.cooldownUntil <= now);
    const pool = healthy.length ? healthy : this.entries;
    const picked = pool[this.cursor % pool.length];
    this.cursor = (this.cursor + 1) % Number.MAX_SAFE_INTEGER;
    return picked;
  }

  markSuccess(url: string): void {
    const entry = this.entries.find((e) => e.url === url);
    if (!entry) return;
    entry.failures = 0;
    entry.cooldownUntil = 0;
    entry.lastError = undefined;
  }

  markFailure(url: string, reason: string, cooldownMs = DEFAULT_COOLDOWN_MS): void {
    const entry = this.entries.find((e) => e.url === url);
    if (!entry) return;
    entry.failures += 1;
    entry.cooldownUntil = Date.now() + cooldownMs;
    entry.lastError = reason;
  }

  status(): Array<Omit<ProxyEntry, "url">> {
    const now = Date.now();
    return this.entries.map(({ url: _url, ...rest }) => ({
      ...rest,
      cooldownUntil: rest.cooldownUntil > now ? rest.cooldownUntil : 0,
    }));
  }
}
