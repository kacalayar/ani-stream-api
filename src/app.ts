import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { cors } from "hono/cors";
import { loadConfig, type AppConfig } from "./core/config.js";
import { ProxyPool } from "./core/proxy.js";
import { MemoryCache } from "./core/cache.js";
import { configureRuntime } from "./core/runtime.js";
import { getMedia } from "./core/anilist.js";
import { UpstreamHttpError } from "./core/http.js";
import { mapAnimeIds } from "./core/mapper.js";
import { getEpisodesResponse, getFilteredEpisodesResponse } from "./core/episode-cache.js";
import { resolveProviders } from "./core/episode-strategy.js";
import { getAsync, setAsync, isFresh, mapTTL, WATCH_TTL } from "./core/smartcache.js";
import { listVideoExtractors } from "./extractors/index.js";
import { PROVIDERS, listProviderNames } from "./providers/registry.js";

const SIGNED_STREAM_WATCH_TTL = 60_000;
const API_VERSION = "3.0.0";

const LANDING_HTML = (providers: string[], extractors: string[]) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Ani Stream API v${API_VERSION}</title>
  <style>
    :root { color-scheme: dark; --bg: #0b0d12; --card: #131722; --border: #23293a; --text: #e6ebf5; --muted: #9aa4b8; --accent: #7c5cff; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: var(--bg); color: var(--text); line-height: 1.6; }
    .wrap { max-width: 880px; margin: 0 auto; padding: 48px 20px; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; background: rgba(124,92,255,.15); color: #b5a4ff; font-size: 12px; font-weight: 600; border: 1px solid rgba(124,92,255,.3); }
    h1 { font-size: 2.2rem; margin: 14px 0 8px; letter-spacing: -0.02em; }
    p.lead { color: var(--muted); margin: 0 0 28px; font-size: 1.05rem; }
    .actions { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 36px; }
    .btn { display: inline-flex; align-items: center; gap: 8px; padding: 10px 18px; border-radius: 10px; text-decoration: none; font-weight: 600; font-size: 14px; border: 1px solid var(--border); color: var(--text); background: var(--card); }
    .btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; margin-bottom: 28px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 18px; }
    .card h3 { margin: 0 0 8px; font-size: 15px; }
    .card p, .card code { color: var(--muted); font-size: 13px; }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .tag { font-size: 12px; padding: 2px 8px; border-radius: 6px; background: #1a2030; border: 1px solid var(--border); color: #cbd5e1; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: #1a2030; padding: 2px 6px; border-radius: 6px; color: #cbd5e1; }
    .endpoints { display: grid; gap: 8px; }
    .ep { display: flex; justify-content: space-between; gap: 12px; padding: 10px 12px; background: #0f131d; border: 1px solid var(--border); border-radius: 10px; font-size: 13px; }
  </style>
</head>
<body>
  <main class="wrap">
    <span class="badge">v${API_VERSION} · TypeScript + Hono</span>
    <h1>Ani Stream API</h1>
    <p class="lead">Multi-runtime anime metadata, episode aggregation, and stream extraction API with built-in proxy rotation and OpenAPI docs.</p>
    <div class="actions">
      <a class="btn primary" href="/docs">Open Interactive API Docs</a>
      <a class="btn" href="/doc">OpenAPI JSON</a>
      <a class="btn" href="/health">Health & Proxy Status</a>
      <a class="btn" href="/providers">Providers JSON</a>
    </div>
    <div class="grid">
      <div class="card">
        <h3>Providers (${providers.length})</h3>
        <div class="tags">${providers.map((p) => `<span class="tag">${p}</span>`).join("")}</div>
      </div>
      <div class="card">
        <h3>Extractors (${extractors.length})</h3>
        <div class="tags">${extractors.map((e) => `<span class="tag">${e}</span>`).join("")}</div>
      </div>
    </div>
    <div class="card">
      <h3>Quick Endpoints</h3>
      <div class="endpoints">
        <div class="ep"><code>GET /map/:anilistId</code><span>Cross-site ID mappings</span></div>
        <div class="ep"><code>GET /episodes/:anilistId</code><span>All provider episodes</span></div>
        <div class="ep"><code>GET /episodes/:provider/:anilistId</code><span>Filtered provider episodes</span></div>
        <div class="ep"><code>GET /watch/:provider/:anilistId/:audio/:provider-:ep</code><span>Resolve playable streams</span></div>
      </div>
    </div>
  </main>
</body>
</html>`;

const SCALAR_DOCS_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Ani Stream API — Interactive Docs</title>
</head>
<body>
  <script id="api-reference" data-url="/doc"></script>
  <script>
    document.getElementById("api-reference").dataset.configuration = JSON.stringify({
      theme: "kepler",
      darkMode: true,
      layout: "modern"
    });
  </script>
  <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.25.0"></script>
</body>
</html>`;

const HealthRoute = createRoute({
  method: "get",
  path: "/health",
  tags: ["System"],
  summary: "Service health & proxy pool status",
  responses: {
    200: {
      description: "Service health & proxy pool status",
      content: {
        "application/json": {
          schema: z.object({
            ok: z.boolean(),
            version: z.string(),
            runtime: z.string(),
            providersCount: z.number(),
            extractorsCount: z.number(),
            proxies: z.array(
              z.object({
                masked: z.string(),
                protocol: z.string(),
                failures: z.number(),
                cooldownUntil: z.number(),
                lastError: z.string().optional(),
              })
            ),
          }),
        },
      },
    },
  },
});

const ProvidersRoute = createRoute({
  method: "get",
  path: "/providers",
  tags: ["System"],
  summary: "List supported providers and video extractors",
  responses: {
    200: {
      description: "List of providers and extractors",
      content: {
        "application/json": {
          schema: z.object({
            providers: z.array(z.string()),
            extractors: z.array(z.string()),
          }),
        },
      },
    },
  },
});

const MapRoute = createRoute({
  method: "get",
  path: "/map/{anilistId}",
  tags: ["Metadata"],
  summary: "Resolve AniList & cross-site anime ID mappings",
  request: {
    params: z.object({
      anilistId: z.string().regex(/^\d+$/, "anilistId must be numeric").openapi({ example: "16498" }),
    }),
  },
  responses: {
    200: {
      description: "Resolved AniList & cross-site anime ID mappings",
      content: {
        "application/json": {
          schema: z.any(),
        },
      },
    },
  },
});

const EpisodesRoute = createRoute({
  method: "get",
  path: "/episodes/{anilistId}",
  tags: ["Episodes"],
  summary: "Fetch aggregated episodes from all providers",
  request: {
    params: z.object({
      anilistId: z.string().regex(/^\d+$/, "anilistId must be numeric").openapi({ example: "16498" }),
    }),
  },
  responses: {
    200: {
      description: "Aggregated episodes across all providers",
      content: {
        "application/json": {
          schema: z.any(),
        },
      },
    },
  },
});

const WatchRoute = createRoute({
  method: "get",
  path: "/watch/{provider}/{anilistId}/{audio}/{epSpec}",
  tags: ["Watch"],
  summary: "Resolve stream URLs for a provider episode",
  request: {
    params: z.object({
      provider: z.string().openapi({ example: "anikoto" }),
      anilistId: z.string().regex(/^\d+$/).openapi({ example: "16498" }),
      audio: z.enum(["sub", "dub"]).openapi({ example: "sub" }),
      epSpec: z.string().openapi({ example: "anikoto-1" }),
    }),
  },
  responses: {
    200: {
      description: "Resolved playable stream sources and subtitles",
      content: {
        "application/json": {
          schema: z.any(),
        },
      },
    },
  },
});

function rewriteRequest(request: Request, newPath: string): Request {
  const u = new URL(request.url);
  u.pathname = newPath;
  return new Request(u.toString(), { method: request.method, headers: request.headers });
}

export function createApp(customConfig?: AppConfig) {
  const config = customConfig ?? loadConfig();
  const proxyPool = new ProxyPool(config.proxyUrls);
  const cache = new MemoryCache();
  configureRuntime({ config, cache, proxyPool });

  const app = new OpenAPIHono({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json({ error: "Validation failed", details: result.error.flatten() }, 400);
      }
    },
  });

  app.use(
    "*",
    cors({
      origin: config.corsOrigins.includes("*") ? "*" : config.corsOrigins,
      allowMethods: ["GET", "OPTIONS"],
      allowHeaders: ["*"],
    })
  );

  const maxReq = config.rateLimitMax ?? 60;
  const windowMs = config.rateLimitWindowMs ?? 60_000;
  const rateBuckets = new Map<string, { count: number; resetAt: number }>();

  app.use("/episodes/*", async (c, next) => {
    const ip =
      c.req.header("cf-connecting-ip") ??
      c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ??
      "local";
    const now = Date.now();
    const bucket = rateBuckets.get(ip);
    if (!bucket || now >= bucket.resetAt) {
      if (rateBuckets.size >= 10_000) {
        const first = rateBuckets.keys().next().value;
        if (first) rateBuckets.delete(first);
      }
      rateBuckets.set(ip, { count: 1, resetAt: now + windowMs });
    } else if (bucket.count >= maxReq) {
      return c.json({ error: "Too many requests, please slow down." }, 429);
    } else {
      bucket.count += 1;
    }
    return next();
  });

  app.onError((err, c) => {
    if (err instanceof UpstreamHttpError) {
      const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 502;
      return c.json(
        {
          error: err.message,
          viaProxy: err.viaProxy ?? null,
        },
        status as 502
      );
    }
    return c.json({ error: err.message || "Internal Server Error" }, 500);
  });

  app.get("/", (c) => c.html(LANDING_HTML(listProviderNames(), listVideoExtractors())));

  app.get("/docs", (c) => c.html(SCALAR_DOCS_HTML));

  app.openapi(ProvidersRoute, (c) =>
    c.json({
      providers: listProviderNames(),
      extractors: listVideoExtractors(),
    })
  );

  app.openapi(HealthRoute, (c) => {
    const runtime =
      typeof process !== "undefined" && process.versions?.node
        ? `node ${process.versions.node}`
        : "edge";
    return c.json({
      ok: true,
      version: API_VERSION,
      runtime,
      providersCount: listProviderNames().length,
      extractorsCount: listVideoExtractors().length,
      proxies: proxyPool.status(),
    });
  });

  app.openapi(MapRoute, async (c) => {
    const { anilistId } = c.req.valid("param");
    const cacheKey = `map:${anilistId}`;
    const entry = await getAsync<Record<string, unknown>>(cacheKey);
    if (entry && isFresh(entry)) return c.json(entry.data, 200);

    const [data, media] = await Promise.all([
      mapAnimeIds(anilistId),
      getMedia(anilistId).catch(() => null),
    ]);
    await setAsync(cacheKey, data, mapTTL(media?.status ?? "RELEASING"));
    return c.json(data, 200);
  });

  app.openapi(EpisodesRoute, async (c) => {
    const { anilistId } = c.req.valid("param");
    const data = await getEpisodesResponse(anilistId, { API_VERSION });
    return c.json(data, 200);
  });

  app.get("/episodes/*", async (c) => {
    const path = new URL(c.req.url).pathname;
    const match = path.match(/^\/episodes\/((?:[\w-]+\/)+)(\d+)\/?$/i);
    if (!match) {
      return c.json({ error: "Invalid episodes route" }, 404);
    }
    const rawNames = match[1].replace(/\/$/, "").split("/");
    const anilistId = match[2];
    const includeMap = c.req.query("map") !== "false";
    const { resolved, unknown } = resolveProviders(rawNames);
    if (resolved.size === 0) {
      return c.json({ error: "No valid providers specified", unknown }, 400);
    }
    const data = (await getFilteredEpisodesResponse(anilistId, resolved, includeMap)) as Record<
      string,
      unknown
    >;
    if (unknown.length) data._unknownProviders = unknown;
    return c.json(data);
  });

  app.get("/stream/reanime/:id/:audio/:ep", async (c) => {
    const { id, audio, ep } = c.req.param();
    const mod = await PROVIDERS.reanime.load();
    return mod.default.fetch(rewriteRequest(c.req.raw, `/stream/${id}/${audio}/${ep}`));
  });

  app.openapi(WatchRoute, async (c) => {
    const { provider, anilistId, audio, epSpec } = c.req.valid("param");
    const def = PROVIDERS[provider];
    if (!def) return c.json({ error: `Unknown provider: ${provider}` }, 404);

    const epPattern = def.allowDecimalEpisode
      ? new RegExp(`^${provider}-(\\d+(?:\\.\\d+)?)$`)
      : new RegExp(`^${provider}-(\\d+)$`);
    const epMatch = epSpec.match(epPattern);
    if (!epMatch) {
      return c.json({ error: `Invalid episode format, expected ${provider}-<number>` }, 400);
    }

    const ep = epMatch[1];
    const cacheKey = `watch:${provider}:${anilistId}:${audio}:${ep}`;
    const ttl = def.signedStream ? SIGNED_STREAM_WATCH_TTL : WATCH_TTL;

    const cached = await getAsync(cacheKey);
    if (cached && isFresh(cached)) return c.json(cached.data, 200);

    const mod = await def.load();
    const targetReq = def.rewriteWatchPath
      ? rewriteRequest(c.req.raw, def.rewriteWatchPath(anilistId, audio, ep))
      : c.req.raw;
    const response = await mod.default.fetch(targetReq, { API_VERSION });
    if (response.status === 200) {
      try {
        const payload = await response.clone().json();
        await setAsync(cacheKey, payload, ttl);
      } catch {
        // non-JSON response
      }
    }
    return response as any;
  });

  app.doc("/doc", {
    openapi: "3.1.0",
    info: {
      title: "Ani Stream API",
      version: API_VERSION,
      description: "Multi-runtime anime metadata, episodes, and stream resolution API.",
    },
  });

  return { app, config, proxyPool, cache };
}
