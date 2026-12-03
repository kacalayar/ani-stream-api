import type { Dispatcher as UndiciDispatcher } from "undici";
import type { ProxyPool } from "./proxy.js";

export interface HttpFetchOptions extends RequestInit {
  impersonate?: boolean;
  session?: string;
  browser?: string;
  os?: string;
  warm?: Array<{
    url: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    redirect?: string;
  }>;
  timeoutMs?: number;
  proxyPool?: ProxyPool;
}

export class UpstreamHttpError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly url?: string,
    public readonly viaProxy?: string
  ) {
    super(message);
    this.name = "UpstreamHttpError";
  }
}

const isNodeRuntime =
  typeof process !== "undefined" && Boolean(process.versions?.node);

const DEFAULT_BYPASS_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "graphql.anilist.co",
]);

function shouldBypassProxy(url: string, extraBypass: string[] = []): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return DEFAULT_BYPASS_HOSTS.has(host) || extraBypass.some((h) => h.toLowerCase() === host);
  } catch {
    return false;
  }
}

const dispatcherCache = new Map<string, unknown>();

async function getUndiciDispatcher(proxyUrl: string): Promise<unknown> {
  if (dispatcherCache.has(proxyUrl)) return dispatcherCache.get(proxyUrl);

  const { Agent, ProxyAgent, buildConnector } = await import("undici");
  const parsed = new URL(proxyUrl);

  let dispatcher: unknown;
  if (parsed.protocol === "socks5h:" || parsed.protocol === "socks5:") {
    const { SocksClient } = await import("socks");
    const proxy = {
      host: parsed.hostname.replace(/^\[|\]$/g, ""),
      port: Number(parsed.port),
      type: 5 as const,
      ...(parsed.username
        ? {
            userId: decodeURIComponent(parsed.username),
            password: decodeURIComponent(parsed.password),
          }
        : {}),
    };
    const tlsConnect = buildConnector({});
    dispatcher = new Agent({
      connect: (opts, callback) => {
        const isHttps = opts.protocol === "https:";
        const hostname = String(opts.hostname).replace(/^\[|\]$/g, "");
        const port = Number(opts.port) || (isHttps ? 443 : 80);

        SocksClient.createConnection({
          proxy,
          command: "connect",
          destination: { host: hostname, port },
          timeout: 20_000,
        })
          .then(({ socket }) => {
            if (!isHttps) return callback(null, socket);
            tlsConnect({ ...opts, httpSocket: socket }, (err, tlsSocket) => {
              if (err) {
                socket.destroy();
                callback(err, null as never);
                return;
              }
              callback(null, tlsSocket as never);
            });
          })
          .catch((err) => callback(err, null as never));
      },
    });
  } else {
    dispatcher = new ProxyAgent(proxyUrl);
  }

  dispatcherCache.set(proxyUrl, dispatcher);
  return dispatcher;
}

export async function installGlobalProxyPool(
  proxyPool: ProxyPool,
  extraBypassHosts: string[] = []
): Promise<boolean> {
  if (!isNodeRuntime || !proxyPool.hasProxies) return false;
  const { Agent, Dispatcher, setGlobalDispatcher } = await import("undici");
  const bypass = new Set([
    ...DEFAULT_BYPASS_HOSTS,
    ...extraBypassHosts.map((h) => h.toLowerCase()),
  ]);
  const direct = new Agent();

  class PoolRouter extends Dispatcher {
    dispatch(
      opts: UndiciDispatcher.DispatchOptions,
      handler: UndiciDispatcher.DispatchHandlers
    ): boolean {
      let host = "";
      try {
        host = new URL(String(opts.origin)).hostname.toLowerCase();
      } catch {
        // unknown origin -> fail closed via proxy
      }
      if (bypass.has(host)) {
        return direct.dispatch(opts, handler);
      }
      const entry = proxyPool.next();
      if (!entry) {
        return direct.dispatch(opts, handler);
      }
      getUndiciDispatcher(entry.url)
        .then((disp) => {
          (disp as UndiciDispatcher).dispatch(opts, handler);
        })
        .catch((err) => {
          proxyPool.markFailure(entry.url, err instanceof Error ? err.message : String(err));
          handler.onError?.(err instanceof Error ? err : new Error(String(err)));
        });
      return true;
    }
    override async close(): Promise<void> {
      await direct.close();
    }
  }

  setGlobalDispatcher(new PoolRouter());

  const { fetch: undiciFetch } = await import("undici");
  const router = new PoolRouter();
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    undiciFetch(input as Parameters<typeof undiciFetch>[0], {
      ...(init as Parameters<typeof undiciFetch>[1]),
      signal: init?.signal ?? AbortSignal.timeout(60_000),
      dispatcher: (init as { dispatcher?: UndiciDispatcher } | undefined)?.dispatcher ?? router,
    }) as unknown as Promise<Response>) as typeof fetch;

  return true;
}

async function fetchViaWreq(
  url: string,
  options: HttpFetchOptions,
  proxyUrl?: string
): Promise<Response | null> {
  if (!isNodeRuntime) return null;
  try {
    const { createSession } = await import("wreq-js");
    const client = await createSession({
      browser: (options.browser as "chrome_149" | undefined) ?? "chrome_149",
      os: (options.os as "windows" | undefined) ?? "windows",
      ...(proxyUrl ? { proxy: proxyUrl } : {}),
    });
    try {
      for (const item of options.warm ?? []) {
        await client.fetch(item.url, {
          method: item.method ?? "GET",
          headers: item.headers,
          body: item.body,
        });
      }
      return (await client.fetch(url, {
        method: options.method ?? "GET",
        headers: options.headers as Record<string, string> | undefined,
        body: typeof options.body === "string" ? options.body : undefined,
      })) as unknown as Response;
    } finally {
      await client.close().catch(() => {});
    }
  } catch (err) {
    const code = (err as { code?: string; cause?: { code?: string } })?.cause?.code
      ?? (err as { code?: string })?.code;
    if (code === "MODULE_NOT_FOUND" || code === "ERR_MODULE_NOT_FOUND") {
      return null; // Graceful fallback on serverless/non-native environments
    }
    throw err;
  }
}

export async function httpFetch(
  url: string,
  options: HttpFetchOptions = {}
): Promise<Response> {
  const { impersonate = false, timeoutMs = 20_000, proxyPool, ...init } = options;
  const proxyEntry = shouldBypassProxy(url) ? null : (proxyPool?.next() ?? null);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Request timeout after ${timeoutMs}ms`)), timeoutMs);

  try {
    if (impersonate) {
      const wreqRes = await fetchViaWreq(url, options, proxyEntry?.url);
      if (wreqRes) {
        if (proxyEntry) proxyPool?.markSuccess(proxyEntry.url);
        return wreqRes;
      }
    }

    const fetchInit: RequestInit & { dispatcher?: unknown } = {
      ...init,
      signal: init.signal ?? controller.signal,
    };

    if (proxyEntry && isNodeRuntime) {
      const { fetch: undiciFetch } = await import("undici");
      fetchInit.dispatcher = await getUndiciDispatcher(proxyEntry.url);
      const res = (await undiciFetch(
        url,
        fetchInit as Parameters<typeof undiciFetch>[1]
      )) as unknown as Response;
      proxyPool?.markSuccess(proxyEntry.url);
      return res;
    }

    const res = await fetch(url, fetchInit);
    if (proxyEntry) proxyPool?.markSuccess(proxyEntry.url);
    return res;
  } catch (err) {
    let cur: unknown = err;
    for (let i = 0; i < 3 && (cur as { cause?: unknown })?.cause; i++) {
      cur = (cur as { cause?: unknown }).cause;
    }
    const reason = cur instanceof Error ? cur.message : String(err);
    if (proxyEntry) {
      proxyPool?.markFailure(proxyEntry.url, reason);
    }
    throw new UpstreamHttpError(
      `Upstream request failed (${url}): ${reason}`,
      undefined,
      url,
      proxyEntry?.masked
    );
  } finally {
    clearTimeout(timer);
  }
}
