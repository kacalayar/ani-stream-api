# Contributing to Ani Stream API

Thank you for your interest in contributing to **Ani Stream API**!

## Development Setup

1. Fork the repository and clone your fork:
   ```bash
   git clone https://github.com/kacalayar/ani-stream-api.git
   cd ani-stream-api
   ```
2. Install dependencies (Node.js `>= 20` required):
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env.local` if you need custom local settings:
   ```bash
   cp .env.example .env.local
   ```
   > **Never commit `.env`, `.env.local`, or any proxy/API credentials.**

## Making Changes

- All source code is strict TypeScript under `src/`.
- Before opening a pull request, make sure all checks pass:
  ```bash
  npm run typecheck
  npm run build
  npm test
  ```

### Adding or Updating a Provider

1. Create or update the provider module in `src/providers/<name>.ts`.
2. Register the provider in `src/providers/registry.ts`.
3. Use `wreqFetch` (`src/core/wreq.ts`) or `httpFetch` (`src/core/http.ts`) so requests respect the outbound proxy pool and configured timeouts.
4. Keep error responses clean — **never** expose internal stack traces (`error.stack`) or raw upstream HTML/bodies in API responses.
5. Avoid unsafe dynamic execution (`node:vm`, `eval`, `execSync`).

### Adding a Video Extractor

1. Add the extractor in `src/extractors/<name>.ts` implementing `matches` and `extract` from `src/extractors/types.ts`.
2. Register it in `src/extractors/index.ts`.
3. Add unit tests in `test/` when adding static decoding or URL matching logic.

## Pull Request Guidelines

- Keep PRs focused and well-scoped.
- Describe what changed, why, and how you tested it.
- Ensure `npm run typecheck`, `npm run build`, and `npm test` pass without errors.

## Contact

Maintainer: **kacalayar** — `kacalayar64@gmail.com`
