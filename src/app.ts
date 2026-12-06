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
  <title>ASA — Ani Stream API v${API_VERSION}</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0c0a12;
      --surface: rgba(23, 17, 34, 0.82);
      --surface-solid: #171122;
      --border: rgba(253, 164, 175, 0.14);
      --border-hover: rgba(255, 59, 107, 0.42);
      --text: #fff5f7;
      --muted: #a89bb9;
      --accent: #ff3b6b;
      --accent-2: #fbbf24;
      --sakura: #fda4af;
      --accent-soft: rgba(255, 59, 107, 0.14);
      --green: #34d399;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background-color: var(--bg);
      background-image:
        radial-gradient(760px 380px at 15% -5%, rgba(255, 59, 107, 0.20), transparent 68%),
        radial-gradient(620px 340px at 90% 8%, rgba(251, 191, 36, 0.11), transparent 65%),
        radial-gradient(rgba(253, 164, 175, 0.065) 1px, transparent 1px);
      background-size: auto, auto, 18px 18px;
      color: var(--text);
      line-height: 1.6;
      -webkit-font-smoothing: antialiased;
      position: relative;
      overflow-x: hidden;
    }
    .sakura-layer {
      position: fixed;
      inset: 0;
      pointer-events: none;
      overflow: hidden;
      z-index: 0;
    }
    .petal {
      position: absolute;
      width: 14px;
      height: 10px;
      border-radius: 70% 30% 70% 30%;
      background: linear-gradient(135deg, #fda4af, #ff3b6b);
      opacity: 0.22;
      animation: drift 14s linear infinite;
    }
    .petal:nth-child(1) { left: 10%; top: -10%; animation-duration: 15s; animation-delay: 0s; }
    .petal:nth-child(2) { left: 28%; top: -12%; width: 11px; height: 8px; animation-duration: 18s; animation-delay: -4s; }
    .petal:nth-child(3) { left: 52%; top: -8%;  width: 16px; height: 11px; animation-duration: 16s; animation-delay: -8s; }
    .petal:nth-child(4) { left: 74%; top: -14%; width: 12px; height: 9px; animation-duration: 19s; animation-delay: -2s; }
    .petal:nth-child(5) { left: 89%; top: -10%; width: 15px; height: 10px; animation-duration: 17s; animation-delay: -11s; }
    @keyframes drift {
      0%   { transform: translate3d(0, 0, 0) rotate(0deg); opacity: 0; }
      12%  { opacity: 0.28; }
      85%  { opacity: 0.22; }
      100% { transform: translate3d(-90px, 112vh, 0) rotate(260deg); opacity: 0; }
    }
    @media (prefers-reduced-motion: reduce) {
      .petal { animation: none; display: none; }
    }
    .wrap {
      position: relative;
      z-index: 1;
      max-width: 820px;
      margin: 0 auto;
      padding: 56px 20px 48px;
    }
    .top-badges { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 22px; }
    .badge {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 4px 11px; border-radius: 999px;
      font-size: 12px; font-weight: 500; text-decoration: none;
      background: var(--surface); border: 1px solid var(--border); color: var(--muted);
      transition: border-color .15s, color .15s;
    }
    a.badge:hover { border-color: var(--border-hover); color: var(--text); }
    .badge.version {
      background: var(--accent-soft);
      border-color: rgba(255, 59, 107, 0.36);
      color: var(--sakura);
    }
    .dot {
      width: 7px; height: 7px; border-radius: 50%;
      background: var(--green);
      box-shadow: 0 0 8px rgba(52, 211, 153, 0.65);
    }
    .hero {
      display: flex;
      align-items: center;
      gap: 20px;
      margin-bottom: 18px;
    }
    .crest {
      flex: 0 0 68px;
      width: 68px;
      height: 68px;
      border-radius: 18px;
      background: #151020;
      border: 1.5px solid rgba(255, 59, 107, 0.55);
      box-shadow: 0 0 28px rgba(255, 59, 107, 0.22);
      display: grid;
      place-items: center;
    }
    .title-group h1 {
      font-size: clamp(2rem, 4.5vw, 2.7rem);
      margin: 0;
      letter-spacing: -0.02em;
      font-weight: 850;
      line-height: 1.1;
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 12px;
    }
    .asa-mark {
      background: linear-gradient(120deg, #fff5f7 15%, #fda4af 65%, #fbbf24 100%);
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
    }
    .jp-sub {
      font-size: 13px;
      font-weight: 600;
      letter-spacing: 0.14em;
      color: var(--sakura);
      opacity: 0.85;
      margin-top: 4px;
    }
    p.lead { color: var(--muted); margin: 0 0 26px; font-size: 1rem; max-width: 62ch; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 34px; }
    .btn {
      display: inline-flex; align-items: center; gap: 8px;
      padding: 9px 17px; border-radius: 10px;
      text-decoration: none; font-weight: 600; font-size: 13.5px;
      border: 1px solid var(--border); color: var(--text); background: var(--surface);
      transition: border-color .15s, background .15s, transform .15s, box-shadow .15s;
    }
    .btn:hover { border-color: var(--border-hover); background: #211830; transform: translateY(-1px); }
    .btn.primary {
      background: linear-gradient(135deg, #ff3b6b, #e11d48);
      border-color: #ff3b6b;
      color: #fff;
      box-shadow: 0 6px 20px rgba(255, 59, 107, 0.28);
    }
    .btn.primary:hover {
      background: linear-gradient(135deg, #ff4d79, #f43f5e);
      box-shadow: 0 8px 24px rgba(255, 59, 107, 0.38);
    }
    .card {
      position: relative;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 20px;
      margin-bottom: 16px;
      backdrop-filter: blur(10px);
      overflow: hidden;
    }
    .card::before {
      content: "";
      position: absolute;
      inset: 0 0 auto 0;
      height: 2px;
      background: linear-gradient(90deg, var(--accent), var(--accent-2), transparent 85%);
      opacity: 0.7;
    }
    .card-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; gap: 8px; }
    .card h2 {
      margin: 0; font-size: 12.5px; font-weight: 700;
      text-transform: uppercase; letter-spacing: 0.08em; color: var(--sakura);
    }
    .card h2 .jp { color: var(--muted); font-weight: 500; margin-left: 6px; letter-spacing: 0.06em; }
    .count {
      font-size: 11.5px; color: var(--muted);
      padding: 2px 8px; border-radius: 999px;
      background: rgba(255, 59, 107, 0.10); border: 1px solid rgba(255, 59, 107, 0.22);
    }
    .endpoints { display: grid; gap: 8px; }
    .ep {
      display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px;
      padding: 10px 12px; background: rgba(12, 10, 18, 0.72);
      border: 1px solid var(--border); border-radius: 10px; font-size: 13px;
      transition: border-color .15s;
    }
    .ep:hover { border-color: var(--border-hover); }
    .ep span { color: var(--muted); font-size: 12.5px; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; color: #ffe4e6; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; }
    .tag {
      font-size: 12px; padding: 3px 9px; border-radius: 7px;
      background: rgba(255, 59, 107, 0.07);
      border: 1px solid rgba(253, 164, 175, 0.18);
      color: #f8e9ee;
    }
    footer {
      margin-top: 32px; padding-top: 20px; border-top: 1px solid var(--border);
      display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px;
      font-size: 12.5px; color: var(--muted);
    }
    footer a { color: var(--muted); text-decoration: none; }
    footer a:hover { color: var(--sakura); }
  </style>
</head>
<body>
  <div class="sakura-layer" aria-hidden="true">
    <span class="petal"></span>
    <span class="petal"></span>
    <span class="petal"></span>
    <span class="petal"></span>
    <span class="petal"></span>
  </div>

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

    <div class="hero">
      <div class="crest" aria-hidden="true">
        <svg width="44" height="44" viewBox="0 0 64 64" fill="none">
          <defs>
            <linearGradient id="g" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#ff3b6b" />
              <stop offset="100%" stop-color="#fbbf24" />
            </linearGradient>
          </defs>
          <polygon points="32,6 56,32 32,58 8,32" fill="#ff3b6b" fill-opacity="0.12" stroke="#ff3b6b" stroke-opacity="0.3" stroke-width="1" />
          <polygon points="32,12 14,50 22,50 32,27" fill="url(#g)" />
          <polygon points="32,12 50,50 42,50 32,27" fill="url(#g)" opacity="0.88" />
          <polygon points="28,34 39,40.5 28,47" fill="#fff5f7" />
          <path d="M13 11 L14.2 14.8 L18 16 L14.2 17.2 L13 21 L11.8 17.2 L8 16 L11.8 14.8 Z" fill="#fbbf24" />
        </svg>
      </div>
      <div class="title-group">
        <h1><span class="asa-mark">ASA</span> <span>Ani Stream API</span></h1>
        <div class="jp-sub">アニメストリーム API · MULTI-RUNTIME</div>
      </div>
    </div>

    <p class="lead">Fast, type-safe anime metadata, episode aggregation, and stream extraction API with built-in proxy rotation and interactive OpenAPI documentation.</p>

    <div class="actions">
      <a class="btn primary" href="/docs">Interactive Docs</a>
      <a class="btn" href="/doc">OpenAPI JSON</a>
      <a class="btn" href="/providers">Providers</a>
      <a class="btn" href="${GITHUB_REPO}" target="_blank" rel="noreferrer">GitHub Repo</a>
    </div>

    <div class="card">
      <div class="card-head">
        <h2>Endpoints <span class="jp">// エンドポイント</span></h2>
        <span class="count">REST · JSON</span>
      </div>
      <div class="endpoints">
        <div class="ep"><code>GET /map/:anilistId</code><span>Cross-provider ID mapping</span></div>
        <div class="ep"><code>GET /episodes/:anilistId</code><span>All provider episodes</span></div>
        <div class="ep"><code>GET /episodes/:provider/:anilistId</code><span>Filtered provider episodes</span></div>
        <div class="ep"><code>GET /watch/:provider/:anilistId/:audio/:provider-:ep</code><span>Streams &amp; subtitles</span></div>
        <div class="ep"><code>GET /stream/animesalt/:slug/:audio</code><span>AnimeSalt HLS proxy</span></div>
      </div>
    </div>

    <div class="grid">
      <div class="card">
        <div class="card-head">
          <h2>Providers <span class="jp">// プロバイダー</span></h2>
          <span class="count">${providers.length} active</span>
        </div>
        <div class="tags">${providers.map((p) => `<span class="tag">${p}</span>`).join("")}</div>
      </div>
      <div class="card">
        <div class="card-head">
          <h2>Extractors <span class="jp">// エクストラクター</span></h2>
          <span class="count">${extractors.length} active</span>
        </div>
        <div class="tags">${extractors.map((e) => `<span class="tag">${e}</span>`).join("")}</div>
      </div>
    </div>

    <footer>
      <span>Built by <a href="https://github.com/kacalayar" target="_blank" rel="noreferrer">kacalayar</a> · ASA</span>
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
  <title>ASA — Ani Stream API Docs</title>
</head>
<body>
  <script id="api-reference" data-url="/doc"></script>
  <script>
    document.getElementById("api-reference").dataset.configuration = JSON.stringify({
      theme: "default",
      darkMode: true,
      layout: "modern",
      metaData: {
        title: "ASA — Ani Stream API"
      },
      customCss: \`
        .dark-mode, :root {
          --scalar-background-1: #0c0a12;
          --scalar-background-2: #151020;
          --scalar-background-3: #1f172e;
          --scalar-background-accent: rgba(255, 59, 107, 0.14);
          --scalar-color-1: #fff5f7;
          --scalar-color-2: #cbbdd8;
          --scalar-color-3: #9a8baf;
          --scalar-color-accent: #ff3b6b;
          --scalar-border-color: rgba(253, 164, 175, 0.15);
          --scalar-button-1: #ff3b6b;
          --scalar-button-1-hover: #f43f5e;
          --scalar-button-1-color: #ffffff;
          --scalar-sidebar-background-1: #0f0b17;
          --scalar-sidebar-color-1: #fff5f7;
          --scalar-sidebar-color-2: #b9aac9;
          --scalar-sidebar-color-active: #fda4af;
          --scalar-sidebar-item-hover-background: rgba(255, 59, 107, 0.09);
          --scalar-sidebar-item-active-background: rgba(255, 59, 107, 0.16);
          --scalar-sidebar-border-color: rgba(253, 164, 175, 0.14);
          --scalar-sidebar-search-background: #171122;
          --scalar-sidebar-search-border-color: rgba(253, 164, 175, 0.22);
        }
        body {
          background-color: #0c0a12;
          background-image: radial-gradient(rgba(253, 164, 175, 0.05) 1px, transparent 1px);
          background-size: 18px 18px;
        }
      \`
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
  description:
    "Resolves playable HLS/MP4/DASH or embed streams for a given provider episode. Use `<provider>-<number>` for standard providers (or `<provider>-<slug>` for `animesalt`).",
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

const AnimeSaltStreamRoute = createRoute({
  method: "get",
  path: "/stream/animesalt/{slug}/{audio}",
  tags: ["Stream"],
  summary: "Proxy AnimeSalt Ravok HLS manifest & media segments",
  request: {
    params: z.object({
      slug: z.string().openapi({ example: "attack-on-titan-1x1" }),
      audio: z.enum(["sub", "dub"]).openapi({ example: "sub" }),
    }),
    query: z.object({
      lang: z.string().optional().openapi({ example: "ja" }),
      resource: z.string().optional().openapi({ description: "Base64url-encoded upstream segment or playlist URL" }),
    }),
  },
  responses: {
    200: {
      description: "Rewritten HLS manifest or media segment",
      content: {
        "application/vnd.apple.mpegurl": {
          schema: z.string(),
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

  app.openapi(AnimeSaltStreamRoute, async (c) => {
    const mod = await PROVIDERS.animesalt.load();
    return (await mod.default.fetch(c.req.raw)) as any;
  });

  app.on(["HEAD", "OPTIONS"], "/stream/animesalt/:slug/:audio", async (c) => {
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
      title: "ASA — Ani Stream API",
      version: API_VERSION,
      description:
        "Fast, type-safe, multi-runtime anime metadata, episode aggregation (15 providers), and stream extraction (8 extractors) API.",
    },
  });

  return { app, config, proxyPool, cache };
}
