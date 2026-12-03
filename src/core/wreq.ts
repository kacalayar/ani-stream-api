import { httpFetch, type HttpFetchOptions } from "./http.js";
import { getRuntime } from "./runtime.js";

export async function wreqFetch(
  url: string,
  options: Omit<HttpFetchOptions, "impersonate" | "proxyPool"> = {}
): Promise<Response> {
  return httpFetch(url, {
    ...options,
    impersonate: true,
    proxyPool: getRuntime().proxyPool,
  });
}
