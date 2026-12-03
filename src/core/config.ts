export interface AppConfig {
  port: number;
  basePath: string;
  corsOrigins: string[];
  logLevel: string;
  proxyUrls: string[];
  upstashUrl?: string;
  upstashToken?: string;
  playwrightExecutablePath?: string;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const rawProxies = env.PROXY_URLS?.trim() || env.PROXY_URL?.trim() || "";
  const proxyUrls = rawProxies
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const corsRaw = (env.CORS_ORIGINS ?? "*").trim();
  const corsOrigins = corsRaw === "*" ? ["*"] : corsRaw.split(",").map((s) => s.trim()).filter(Boolean);

  return {
    port: Number(env.PORT) || 4000,
    basePath: (env.BASE_PATH ?? "").replace(/\/+$/, ""),
    corsOrigins,
    logLevel: env.LOG_LEVEL ?? "info",
    proxyUrls,
    upstashUrl: env.UPSTASH_REDIS_REST_URL?.trim() || undefined,
    upstashToken: env.UPSTASH_REDIS_REST_TOKEN?.trim() || undefined,
    playwrightExecutablePath: env.PLAYWRIGHT_EXECUTABLE_PATH?.trim() || undefined,
    rateLimitMax: Number(env.RATE_LIMIT_MAX) || 60,
    rateLimitWindowMs: Number(env.RATE_LIMIT_WINDOW_MS) || 60_000,
  };
}
