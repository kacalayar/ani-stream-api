import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/core/config.js";
import { ProxyPool, normalizeProxyUrl, maskProxyUrl } from "../src/core/proxy.js";
import { MemoryCache } from "../src/core/cache.js";
import { createApp } from "../src/app.js";
import { findVideoExtractor, listVideoExtractors } from "../src/extractors/index.js";
import { getMegaPlaySigningKey } from "../src/extractors/megaplay.js";
import { listProviderNames } from "../src/providers/registry.js";

describe("ProxyPool", () => {
  it("normalizes socks5:// to socks5h://, host:port:user:pass, and masks credentials", () => {
    const normalized = normalizeProxyUrl("socks5://user:pass@1.2.3.4:1080");
    assert.equal(normalized, "socks5h://user:pass@1.2.3.4:1080");
    assert.equal(maskProxyUrl(normalized), "socks5h://…:1080");
    assert.equal(
      normalizeProxyUrl("proxy.example.com:8080:myuser:mypass"),
      "http://myuser:mypass@proxy.example.com:8080"
    );
    assert.equal(
      normalizeProxyUrl("socks5://1.2.3.4:1080:u:p"),
      "socks5h://u:p@1.2.3.4:1080"
    );
    assert.equal(
      normalizeProxyUrl("http://myuser:mypass:proxy.example.com:8080"),
      "http://myuser:mypass@proxy.example.com:8080"
    );
  });

  it("rotates round-robin and skips proxies in cooldown", () => {
    const pool = new ProxyPool(["http://p1:8080", "http://p2:8080"]);
    const first = pool.next();
    const second = pool.next();
    assert.notEqual(first?.url, second?.url);

    pool.markFailure("http://p1:8080", "TTLExpired", 60_000);
    assert.equal(pool.next()?.url, "http://p2:8080");
    assert.equal(pool.next()?.url, "http://p2:8080");
  });

  it("loadConfig falls back to PROXY_URL when PROXY_URLS is empty string", () => {
    const cfg = loadConfig({ PROXY_URLS: "", PROXY_URL: "http://p1:8080" });
    assert.deepEqual(cfg.proxyUrls, ["http://p1:8080"]);
  });
});

describe("MemoryCache", () => {
  it("deduplicates concurrent getOrCompute calls", async () => {
    const cache = new MemoryCache();
    let calls = 0;
    const fn = async () => {
      calls += 1;
      return { ok: true };
    };

    const [a, b] = await Promise.all([
      cache.getOrCompute("k1", 5000, fn),
      cache.getOrCompute("k1", 5000, fn),
    ]);
    assert.equal(calls, 1);
    assert.deepEqual(a, b);
  });
});

describe("Extractors & Providers Registry", () => {
  it("registers all 14 providers and 8 extractors", () => {
    assert.equal(listProviderNames().length, 14);
    assert.equal(listVideoExtractors().length, 8);
    assert.equal(findVideoExtractor("https://voe.sx/e/abc123")?.name, "voe");
    assert.equal(findVideoExtractor("https://nova.upn.one/#xyz")?.name, "nova");
  });

  it("extracts MegaPlay signing key statically without node:vm", () => {
    const tableScript = `
      let _M;
      !function(){
        const _t = ["foo", "bar", "secret-signing-key", "baz"];
        _M = { get(n){ return _t[n - 100]; } };
      }();
      const q = new URLSearchParams();
      const myKey = _M.get(102);
      function sign(){ new TextEncoder();return crypto.subtle.importKey("raw", enc["encode"](myKey),{name:"HMAC"}); }
    `;
    assert.equal(getMegaPlaySigningKey(tableScript), "secret-signing-key");
  });
});

describe("Hono App", () => {
  it("serves /health, /providers, /doc and validates /map & /watch", async () => {
    const { app } = createApp({
      port: 4000,
      basePath: "",
      corsOrigins: ["*"],
      logLevel: "info",
      proxyUrls: [],
    });

    const health = await app.request("/health");
    assert.equal(health.status, 200);
    const body = (await health.json()) as {
      ok: boolean;
      version: string;
      providersCount: number;
      extractorsCount: number;
    };
    assert.equal(body.ok, true);
    assert.equal(body.version, "3.0.0");
    assert.equal(body.providersCount, 14);
    assert.equal(body.extractorsCount, 8);

    const home = await app.request("/");
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-type") ?? "", /text\/html/);

    const docs = await app.request("/docs");
    assert.equal(docs.status, 200);
    assert.match(await docs.text(), /@scalar\/api-reference/);

    const providersRes = await app.request("/providers");
    assert.equal(providersRes.status, 200);

    const doc = await app.request("/doc");
    assert.equal(doc.status, 200);

    const badMap = await app.request("/map/not-a-number");
    assert.equal(badMap.status, 400);

    const badWatch = await app.request("/watch/unknown/16498/sub/unknown-1");
    assert.equal(badWatch.status, 404);
  });

  it("enforces rate limiting on /episodes/*", async () => {
    const { app } = createApp({
      port: 4000,
      basePath: "",
      corsOrigins: ["*"],
      logLevel: "info",
      proxyUrls: [],
      rateLimitMax: 2,
      rateLimitWindowMs: 60_000,
    });

    const r1 = await app.request("/episodes/not-a-number");
    const r2 = await app.request("/episodes/not-a-number");
    const r3 = await app.request("/episodes/not-a-number");
    assert.equal(r1.status, 400);
    assert.equal(r2.status, 400);
    assert.equal(r3.status, 429);
  });
});
