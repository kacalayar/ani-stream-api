import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { installGlobalProxyPool } from "./core/http.js";

const { app, config, proxyPool } = createApp();

if (proxyPool.hasProxies) {
  const bypass = config.upstashUrl ? [new URL(config.upstashUrl).hostname] : [];
  await installGlobalProxyPool(proxyPool, bypass);
}

const server = serve(
  {
    fetch: app.fetch,
    port: config.port,
  },
  (info) => {
    console.log(`Ani Stream API v3 listening on http://localhost:${info.port}`);
    if (proxyPool.hasProxies) {
      console.log(`Outbound proxy pool configured (${proxyPool.status().length} entries)`);
    }
  }
);

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
