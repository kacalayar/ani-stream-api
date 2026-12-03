# Ani Stream API

Type-safe, multi-runtime Anime Streaming & Metadata API built with **Hono**, **@hono/zod-openapi**, **TypeScript**, and **Node.js 20+**.

- **Author:** [kacalayar](https://github.com/kacalayar) (`kacalayar64@gmail.com`)
- **Version:** `3.0.0`
- **Interactive Docs:** `/docs` (Scalar UI) & `/doc` (OpenAPI 3.1 JSON)

## Features

- **14 Anime Providers:** `anihq`, `reanime`, `anikoto`, `animegg`, `animenosub`, `anizone`, `aniwaves`, `pahenime`, `kaa`, `animedunya`, `animeonsen`, `anipm`, `animeheaven`, `mmani`
- **8 Video Extractors:** `byse`, `datasv`, `megaplay`, `vidplay`, `vidmoly`, `voe`, `nova`, `flixcloud`
- **AniList Metadata & Smart Mapping:** Automatic title matching, season/episode normalization, and smart caching
- **Outbound Proxy Pool:** Round-robin rotation with automatic cooldown/failover (`http://`, `https://`, `socks5://`, `socks5h://`, `host:port:user:pass`, `user:pass:host:port`)
- **TLS Impersonation (`wreq-js`):** Browser-grade TLS fingerprinting for Cloudflare-protected sources
- **Multi-Runtime:** Runs on Node.js / Docker (`dist/server.js`), Serverless (`api/index.ts`), or Edge/Worker (`src/worker.ts`)
- **Optional Distributed Cache:** Upstash Redis REST support with in-memory fallback

## Quick Start

### Prerequisites

- **Node.js** `>= 20` (recommended: Node.js 22+)
- **npm**

### Local Development

```bash
git clone https://github.com/kacalayar/ani-stream-api.git
cd ani-stream-api

npm install
cp .env.example .env.local
```

Run in development mode (with watch):

```bash
npm run dev
```

Or build and start in production mode:

```bash
npm run typecheck
npm run build
npm start
```

Server starts on `http://localhost:4000` by default.

### Docker

```bash
docker build -t ani-stream-api .
docker run -d -p 4000:4000 --env-file .env.local --name ani-stream-api ani-stream-api
```

## Environment Variables

See [`.env.example`](./.env.example):

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `4000` | HTTP server port |
| `BASE_PATH` | `""` | Optional base path prefix (e.g. `/api`) |
| `LOG_LEVEL` | `info` | Pino logger level (`debug`, `info`, `warn`, `error`) |
| `CORS_ORIGINS` | `*` | Allowed CORS origins (comma-separated or `*`) |
| `PROXY_URL` | `""` | Single outbound proxy URL |
| `PROXY_URLS` | `""` | Comma-separated proxy list for round-robin rotation + failover (takes precedence over `PROXY_URL` if non-empty) |
| `UPSTASH_REDIS_REST_URL` | `""` | Optional Upstash Redis REST URL for shared caching |
| `UPSTASH_REDIS_REST_TOKEN` | `""` | Optional Upstash Redis REST token |
| `PLAYWRIGHT_EXECUTABLE_PATH` | `""` | Optional Chromium binary path for JS-rendered providers |

### Supported Proxy Formats

- `http://user:pass@host:port` / `https://user:pass@host:port`
- `socks5://user:pass@host:port` (automatically normalized to `socks5h://` for remote DNS)
- `host:port:username:password`
- `username:password:host:port`

> **Note:** Direct AniList GraphQL requests (`graphql.anilist.co`) bypass the outbound proxy pool automatically.

## API Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/` | Landing page with active providers & extractors |
| `GET` | `/docs` | Interactive Scalar API documentation |
| `GET` | `/doc` | OpenAPI 3.1 JSON specification |
| `GET` | `/health` | Health status and proxy pool status |
| `GET` | `/providers` | List registered providers and video extractors |
| `GET` | `/map/{anilistId}` | Map an AniList ID across providers |
| `GET` | `/episodes/{anilistId}` | Fetch aggregated episodes across providers |
| `GET` | `/episodes/{provider}/{anilistId}` | Fetch episodes from a specific provider (supports `?map=false`) |
| `GET` | `/watch/{provider}/{anilistId}/{audio}/{epSpec}` | Resolve stream URLs and subtitles (`audio`: `sub` \| `dub`) |
| `GET` | `/stream/reanime/{id}/{audio}/{ep}` | Reanime stream alias |

## Scripts

```bash
npm run dev        # Start development server with tsx watch
npm run typecheck  # Run TypeScript type checking (tsc --noEmit)
npm run build      # Compile TypeScript to dist/
npm start          # Run compiled server (node dist/server.js)
npm test           # Run unit tests (node --import tsx --test test/*.test.ts)
```

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) before submitting a pull request.

## Security

If you discover a security vulnerability, please see [SECURITY.md](./SECURITY.md) or email **kacalayar64@gmail.com**.

## License

This project is licensed under the [MIT License](./LICENSE).
