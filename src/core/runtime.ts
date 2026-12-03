import { loadConfig, type AppConfig } from "./config.js";
import { MemoryCache } from "./cache.js";
import { ProxyPool } from "./proxy.js";

export interface AppRuntime {
  config: AppConfig;
  cache: MemoryCache;
  proxyPool: ProxyPool;
}

let activeRuntime: AppRuntime | null = null;

export function getRuntime(): AppRuntime {
  if (!activeRuntime) {
    const config = loadConfig();
    activeRuntime = {
      config,
      cache: new MemoryCache(),
      proxyPool: new ProxyPool(config.proxyUrls),
    };
  }
  return activeRuntime;
}

export function configureRuntime(runtime: AppRuntime): void {
  activeRuntime = runtime;
}
