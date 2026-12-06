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

const GITHUB_REPO = "https://github.com/kacalayar/ani-stream-api";

const LANDING_HTML = (providers: string[], extractors: string[]) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Ani Stream API v${API_VERSION}</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #090b10;
      --surface: rgba(17, 21, 31, 0.78);
      --surface-solid: #11151f;
      --border: rgba(255, 255, 255, 0.08);
      --border-hover: rgba(255, 255, 255, 0.16);
      --text: #eef2f8;
      --muted: #94a0b8;
      --accent: #7c5cff;
      --accent-soft: rgba(124, 92, 255, 0.14);
      --green: #34d399;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background:
        radial-gradient(800px 420px at 50% -10%, rgba(124, 92, 255, 0.16), transparent 70%),
        var(--bg);
      color: var(--text);
      line-height: 1.6;
      -webkit-font-smoothing: antialiased;
    }
    .wrap { max-width: 780px; margin: 0 auto; padding: 64px 20px 48px; }
    .top-badges { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 18px; }
    .badge {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 4px 11px; border-radius: 999px;
      font-size: 12px; font-weight: 500; text-decoration: none;
      background: var(--surface); border: 1px solid var(--border); color: var(--muted);
      transition: border-color .15s, color .15s;
    }
    a.badge:hover { border-color: var(--border-hover); color: var(--text); }
    .badge.version { background: var(--accent-soft); border-color: rgba(124, 92, 255, 0.28); color: #c4b5fd; }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--green); box-shadow: 0 0 8px rgba(52, 211, 153, 0.6); }
    h1 { font-size: clamp(2rem, 4vw, 2.5rem); margin: 0 0 10px; letter-spacing: -0.03em; font-weight: 700; }
    p.lead { color: var(--muted); margin: 0 0 28px; font-size: 1rem; max-width: 60ch; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 36px; }
    .btn {
      display: inline-flex; align-items: center; gap: 8px;
      padding: 9px 16px; border-radius: 10px;
      text-decoration: none; font-weight: 500; font-size: 13.5px;
      border: 1px solid var(--border); color: var(--text); background: var(--surface);
      transition: border-color .15s, background .15s, transform .15s;
    }
    .btn:hover { border-color: var(--border-hover); background: #161b28; transform: translateY(-1px); }
    .btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
    .btn.primary:hover { background: #6e4cf5; border-color: #6e4cf5; }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 20px;
      margin-bottom: 16px;
      backdrop-filter: blur(8px);
    }
    .card-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
    .card h2 { margin: 0; font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
    .count { font-size: 12px; color: var(--muted); }
    .endpoints { display: grid; gap: 8px; }
    .ep {
      display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px;
      padding: 10px 12px; background: rgba(9, 11, 16, 0.65);
      border: 1px solid var(--border); border-radius: 10px; font-size: 13px;
    }
    .ep span { color: var(--muted); font-size: 12.5px; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; color: #dbeafe; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; }
    .tag {
      font-size: 12px; padding: 3px 9px; border-radius: 7px;
      background: rgba(255, 255, 255, 0.03); border: 1px solid var(--border); color: #cbd5e1;
    }
    footer {
      margin-top: 32px; padding-top: 20px; border-top: 1px solid var(--border);
      display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px;
      font-size: 12.5px; color: var(--muted);
    }
    footer a { color: var(--muted); text-decoration: none; }
    footer a:hover { color: var(--text); }
  </style>
</head>
<body>
  <main class="wrap">
    <div class="top-badges">
      <span class="badge version">v${API_VERSION} · TypeScript + Hono</span>
      <a class="badge" href="/health"><span class="dot"></span>Operational</a>
      <a class="badge" href="${GITHUB_REPO}" target="_blank" rel="noreferrer">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.09 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.06.78 2.14 0 1.55-.01 2.8-.01 3.18 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z"/></svg>
        kacalayar/ani-stream-api
      </a>
      <a class="badge" href="${GITHUB_REPO}/blob/main/LICENSE" target="_blank" rel="noreferrer">MIT License</a>
    </div>

    <h1>Ani Stream API</h1>
    <p class="lead">Fast, type-safe anime metadata, episode aggregation, and stream extraction API with built-in proxy rotation and OpenAPI documentation.</p>

    <div class="actions">
      <a class="btn primary" href="/docs">Interactive Docs</a>
      <a class="btn" href="/doc">OpenAPI JSON</a>
      <a class="btn" href="/providers">Providers</a>
      <a class="btn" href="${GITHUB_REPO}" target="_blank" rel="noreferrer">GitHub Repo</a>
    </div>

    <div class="card">
      <div class="card-head">
        <h2>Endpoints</h2>
        <span class="count">REST · JSON</span>
      </div>
      <div class="endpoints">
        <div class="ep"><code>GET /map/:anilistId</code><span>Cross-provider ID mapping</span></div>
        <div class="ep"><code>GET /episodes/:anilistId</code><span>All provider episodes</span></div>
        <div class="ep"><code>GET /episodes/:provider/:anilistId</code><span>Filtered provider episodes</span></div>
        <div class="ep"><code>GET /watch/:provider/:anilistId/:audio/:provider-:ep</code><span>Streams &amp; subtitles</span></div>
      </div>
    </div>

    <div class="grid">
      <div class="card">
        <div class="card-head">
          <h2>Providers</h2>
          <span class="count">${providers.length} active</span>
        </div>
        <div class="tags">${providers.map((p) => `<span class="tag">${p}</span>`).join("")}</div>
      </div>
      <div class="card">
        <div class="card-head">
          <h2>Extractors</h2>
          <span class="count">${extractors.length} active</span>
        </div>
        <div class="tags">${extractors.map((e) => `<span class="tag">${e}</span>`).join("")}</div>
      </div>
    </div>

    <footer>
      <span>Built by <a href="https://github.com/kacalayar" target="_blank" rel="noreferrer">kacalayar</a></span>
      <span><a href="/docs">Docs</a> · <a href="/health">Health</a> · <a href="${GITHUB_REPO}" target="_blank" rel="noreferrer">GitHub</a></span>
    </footer>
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
      allowMethods: ["GET", "HEAD", "OPTIONS"],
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

  app.on(["GET", "HEAD", "OPTIONS"], "/stream/animesalt/:slug/:audio", async (c) => {
    const mod = await PROVIDERS.animesalt.load();
    return mod.default.fetch(c.req.raw);
  });

  app.openapi(WatchRoute, async (c) => {
    const { provider, anilistId, audio, epSpec } = c.req.valid("param");
    const def = PROVIDERS[provider];
    if (!def) return c.json({ error: `Unknown provider: ${provider}` }, 404);

    const epPattern = def.allowSlugEpisode
      ? new RegExp(`^${provider}-([a-z0-9-]+)$`, "i")
      : def.allowDecimalEpisode
        ? new RegExp(`^${provider}-(\\d+(?:\\.\\d+)?)$`)
        : new RegExp(`^${provider}-(\\d+)$`);
    const epMatch = epSpec.match(epPattern);
    if (!epMatch) {
      const expected = def.allowSlugEpisode ? `${provider}-<slug>` : `${provider}-<number>`;
      return c.json({ error: `Invalid episode format, expected ${expected}` }, 400);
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
