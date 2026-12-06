<div align="center">

<img src="./assets/logo.svg" alt="ASA — Ani Stream API" width="760" />

<br />

**ASA (Ani Stream API)** — Fast, type-safe, multi-runtime Anime Metadata, Episode Aggregation & Stream Extraction API.

Built with **Hono**, **@hono/zod-openapi**, **TypeScript**, and **Node.js 22**.

[![Version](https://img.shields.io/badge/version-3.0.0-ff3b6b?style=flat-square)](https://github.com/kacalayar/ani-stream-api)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Hono](https://img.shields.io/badge/Hono-4.6-e36002?style=flat-square&logo=hono&logoColor=white)](https://hono.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Providers](https://img.shields.io/badge/providers-15_active-10b981?style=flat-square)](#providers-15)
[![Extractors](https://img.shields.io/badge/extractors-8_active-0ea5e9?style=flat-square)](#video-extractors-8)
[![Docker](https://img.shields.io/badge/Docker-node%3A22--alpine-2496ed?style=flat-square&logo=docker&logoColor=white)](#docker)
[![License: MIT](https://img.shields.io/badge/License-MIT-f59e0b?style=flat-square)](./LICENSE)

[Features](#features) · [Architecture](#architecture) · [Providers](#providers-15) · [API Reference](#api-reference) · [Quick Start](#quick-start) · [Configuration](#configuration)

</div>

---

## Features

- **15 Anime Providers** — Unified episode catalogs and stream resolution keyed by AniList ID, including `animesalt`, `pahenime`, `mmani`, `animeheaven`, `anikoto`, `anihq`, and more.
- **8 Video Extractors** — Built-in embed resolution for `byse`, `datasv`, `megaplay`, `vidplay`, `vidmoly`, `voe`, `nova`, and `flixcloud`.
- **AniList-First Mapping & Smart Caching** — Automatic cross-site ID mapping, season/installment normalization, stale-while-revalidate background refresh, and optional **Upstash Redis** shared cache.
- **Outbound Proxy Pool & Failover** — Round-robin rotation across HTTP, HTTPS, and SOCKS5/SOCKS5h proxies with automatic cooldown on failures and credential masking in logs/health checks.
- **Browser-Grade TLS Impersonation** — Optional `wreq-js` support for Cloudflare-protected upstreams, with graceful fallback on serverless runtimes.
- **Interactive OpenAPI 3.1 Docs** — Built-in **Scalar UI** at `/docs`, machine-readable OpenAPI schema at `/doc`, and strict request validation powered by Zod.
- **Multi-Runtime Ready** — Deploy on **Node.js / Docker** (`dist/server.js`), **Vercel Serverless** (`api/index.ts`), or **Edge / Workers** (`src/worker.ts`).

---

## Architecture

```mermaid
flowchart LR
    Client["Client / Player"] --> App["ASA (Hono + Zod OpenAPI)<br/>CORS · Rate Limit · /docs"]
    App --> Cache["SmartCache<br/>In-Memory / Upstash Redis"]
    App --> Meta["AniList + AniZip<br/>Metadata & ID Mapper"]
    App --> Strategy["Episode Strategy<br/>15 Parallel Providers"]
    Strategy --> Pool["HTTP Layer<br/>ProxyPool · wreq-js TLS"]
    Pool --> Providers["15 Upstream Providers"]
    Pool --> Extractors["8 Video Extractors"]
```

---

## Providers (15)

| Provider | Route Key | Episode Format | Highlights |
| --- | --- | --- | --- |
| **AniHQ** | `anihq` | `anihq-<num>` (supports decimals) | Sub/dub catalog with AniList matching |
| **ReAnime** | `reanime` | `reanime-<num>` | Direct stream alias via `/stream/reanime/...` |
| **AniKoto** | `anikoto` | `anikoto-<num>` | Signed streams, sub/dub, multi-server |
| **AnimeGG** | `animegg` | `animegg-<num>` | Sub/dub episodes & embed extraction |
| **AnimeNoSub** | `animenosub` | `animenosub-<num>` | Sub and dub episode catalogs |
| **AniZone** | `anizone` | `anizone-<num>` | Sub, HLS streams, and subtitle tracks |
| **AniWaves** | `aniwaves` | `aniwaves-<num>` | HLS, MP4, and embed fallbacks |
| **Pahenime** | `pahenime` | `pahenime-<num>` (supports decimals) | AniList-ID-verified catalog; signed streams |
| **AnimeSalt** | `animesalt` | `animesalt-<slug>` | Season-aware matching; Ravok HLS proxy & multi-language embeds |
| **Kickassanime** | `kaa` | `kaa-<num>` | Fuzzy title matching |
| **AnimeDunya** | `animedunya` | `animedunya-<num>` | MAL-backed; sub, HLS, and subtitles |
| **AnimeOnsen** | `animeonsen` | `animeonsen-<num>` | AniList/MAL matching; sub, DASH, and subtitles |
| **AniPM** | `anipm` | `anipm-<num>` | Signed streams with AniList mapping |
| **AnimeHeaven** | `animeheaven` | `animeheaven-<num>` | Signed streams & direct episode sources |
| **MMani** | `mmani` | `mmani-<num>` | Signed multi-source streaming provider |

---

## Video Extractors (8)

`byse` · `datasv` · `megaplay` · `vidplay` · `vidmoly` · `voe` · `nova` · `flixcloud`

---

## API Reference

> Interactive documentation is served at **`/docs`** (Scalar UI) and **`/doc`** (OpenAPI 3.1 JSON).

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/` | Landing page with active providers & extractors |
| `GET` | `/docs` | Interactive Scalar API reference |
| `GET` | `/doc` | OpenAPI 3.1 JSON specification |
| `GET` | `/health` | Service health, runtime info, and masked proxy pool status |
| `GET` | `/providers` | List all registered providers and video extractors |
| `GET` | `/map/{anilistId}` | Resolve cross-site anime ID mappings for an AniList ID |
| `GET` | `/episodes/{anilistId}` | Fetch aggregated episodes from all 15 providers |
| `GET` | `/episodes/{provider}/{anilistId}` | Fetch episodes from one or more providers (e.g. `/episodes/animesalt/anikoto/16498?map=false`) |
| `GET` | `/watch/{provider}/{anilistId}/{audio}/{epSpec}` | Resolve playable stream URLs & subtitles (`audio`: `sub` \| `dub`) |
| `GET` | `/stream/reanime/{id}/{audio}/{ep}` | Reanime stream proxy alias |
| `GET` | `/stream/animesalt/{episodeSlug}/{audio}` | AnimeSalt Ravok HLS manifest & segment proxy (`GET` / `HEAD` / `OPTIONS`) |

### Quick Examples

```bash
# Check health & registered providers
curl http://localhost:4000/health
curl http://localhost:4000/providers

# Map AniList ID (Attack on Titan: 16498)
curl http://localhost:4000/map/16498

# Fetch episodes from specific providers (skip mapping payload)
curl "http://localhost:4000/episodes/animesalt/anikoto/16498?map=false"

# Resolve watch streams (standard numeric episode)
curl http://localhost:4000/watch/anikoto/16498/sub/anikoto-1

# Resolve watch streams (AnimeSalt slug episode)
curl http://localhost:4000/watch/animesalt/16498/sub/animesalt-attack-on-titan-1x1
```

---

## Quick Start

### Prerequisites

- **Node.js** `>= 20` (recommended: **Node.js 22+**)
- **npm**

### Local Development

```bash
git clone https://github.com/kacalayar/ani-stream-api.git
cd ani-stream-api

npm install
cp .env.example .env.local
npm run dev
```

The server starts on **`http://localhost:4000`** — open **`http://localhost:4000/docs`** to explore endpoints interactively.

### Production Build

```bash
npm run typecheck
npm run build
npm start
```

### Docker

Built on a hardened multi-stage **`node:22-alpine`** image running as non-root user `node`:

```bash
docker build -t ani-stream-api .
docker run -d \
  -p 4000:4000 \
  --env-file .env.local \
  --name ani-stream-api \
  ani-stream-api
```

### Multi-Runtime Entrypoints

| Target | Entrypoint | Notes |
| --- | --- | --- |
| **Node.js / Docker / VPS** | `src/server.ts` → `dist/server.js` | Full support: global proxy pool, `wreq-js`, Playwright |
| **Vercel Serverless** | `api/index.ts` | Hono Vercel adapter |
| **Cloudflare Workers / Edge** | `src/worker.ts` | Standard Web Fetch `export default { fetch }` |

---

## Configuration

Copy [`.env.example`](./.env.example) to `.env.local` and configure as needed:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `4000` | HTTP server port |
| `BASE_PATH` | `""` | Optional base path prefix (e.g. `/api`) |
| `LOG_LEVEL` | `info` | Pino logger level (`debug`, `info`, `warn`, `error`) |
| `CORS_ORIGINS` | `*` | Allowed CORS origins (`*` or comma-separated allow-list) |
| `PROXY_URL` | `""` | Single outbound proxy URL |
| `PROXY_URLS` | `""` | Comma-separated proxy list for round-robin rotation + failover (overrides `PROXY_URL` when set) |
| `UPSTASH_REDIS_REST_URL` | `""` | Optional Upstash Redis REST URL for shared caching |
| `UPSTASH_REDIS_REST_TOKEN` | `""` | Optional Upstash Redis REST token |
| `PLAYWRIGHT_EXECUTABLE_PATH` | `""` | Optional Chromium binary path for JS-rendered providers |

### Supported Proxy Formats

```text
http://user:pass@host:port
https://user:pass@host:port
socks5://user:pass@host:port     # auto-normalized to socks5h:// (remote DNS)
host:port:username:password
username:password:host:port
```

> **Note:** Requests to `graphql.anilist.co` and localhost automatically bypass the outbound proxy pool.

---

## Project Structure

```text
├── assets/logo.svg           # ASA SVG hero logo
├── api/index.ts              # Vercel serverless handler
├── src/
│   ├── app.ts                # Hono + OpenAPI routes, CORS, rate limiting, Scalar UI
│   ├── server.ts             # Node.js server entrypoint + global proxy pool setup
│   ├── worker.ts             # Edge / Cloudflare Worker entrypoint
│   ├── core/                 # AniList, mapper, smartcache, proxy pool, HTTP/wreq, episode strategy
│   ├── extractors/           # 8 video host extractors
│   ├── providers/            # 15 anime streaming providers + registry
│   └── types/                # Shared TypeScript interfaces
├── test/app.test.ts          # Unit & route tests (node:test)
└── Dockerfile                # Multi-stage hardened node:22-alpine image
```

---

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start development server with `tsx watch` |
| `npm run typecheck` | Run TypeScript strict type checking (`tsc --noEmit`) |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Start compiled production server (`node dist/server.js`) |
| `npm test` | Run unit & integration test suite (`node --import tsx --test test/*.test.ts`) |

---

## Contributing & Security

- **Contributing:** PRs and issues are welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull request.
- **Security:** Found a vulnerability? Please review [SECURITY.md](./SECURITY.md) or email **kacalayar64@gmail.com**.
- **License:** Distributed under the [MIT License](./LICENSE).

---

<div align="center">
  Built with ♥ by <a href="https://github.com/kacalayar">kacalayar</a>
</div>
