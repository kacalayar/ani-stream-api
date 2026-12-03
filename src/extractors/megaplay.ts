import crypto from "node:crypto";
import { DEFAULT_USER_AGENT, type ExtractorOptions, type FetchLike } from "./types.js";

export interface MegaPlaySource {
  url: string;
  variant: "modern" | "legacy";
}

export interface MegaPlayDetails {
  origin: string;
  sources: MegaPlaySource[];
  tracks: unknown[];
  intro: unknown;
  outro: unknown;
}

function decodeScriptString(value: string): string {
  return value.replace(
    /\\u([\dA-Fa-f]{4})|\\x([\dA-Fa-f]{2})|\\([\\'"bnfrtv0])/g,
    (_, unicode, hex, escaped) => {
      if (unicode) return String.fromCharCode(Number.parseInt(unicode, 16));
      if (hex) return String.fromCharCode(Number.parseInt(hex, 16));
      return (
        ({ b: "\b", n: "\n", f: "\f", r: "\r", t: "\t", v: "\v", 0: "\0" } as Record<string, string>)[
          escaped
        ] ?? escaped
      );
    }
  );
}

function getScriptStrings(script: string): string[] {
  const strings: string[] = [];
  let index = 0;
  let previous = "";
  while (index < script.length) {
    const char = script[index];
    if (char === "/" && script[index + 1] === "/") {
      index = script.indexOf("\n", index + 2);
      if (index < 0) break;
      continue;
    }
    if (char === "/" && script[index + 1] === "*") {
      index = script.indexOf("*/", index + 2);
      if (index < 0) break;
      index += 2;
      continue;
    }
    if (char === "/" && /[=(:,[!&|?{};]/.test(previous)) {
      index++;
      let inClass = false;
      while (index < script.length) {
        if (script[index] === "\\") {
          index += 2;
          continue;
        }
        if (script[index] === "[") inClass = true;
        if (script[index] === "]") inClass = false;
        if (script[index] === "/" && !inClass) {
          index++;
          while (/[a-z]/i.test(script[index] ?? "")) index++;
          break;
        }
        index++;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      const quote = char;
      let value = "";
      index++;
      while (index < script.length && script[index] !== quote) {
        if (script[index] === "\\" && index + 1 < script.length) value += script[index++];
        value += script[index++];
      }
      strings.push(decodeScriptString(value));
      index++;
      continue;
    }
    if (char === "`") {
      index++;
      while (index < script.length && script[index] !== "`") {
        index += script[index] === "\\" ? 2 : 1;
      }
      index++;
      continue;
    }
    if (!/\s/.test(char)) previous = char;
    index++;
  }
  return [...new Set(strings)];
}

function getMegaPlayRoutes(script: string) {
  const routes = getScriptStrings(script)
    .filter((value) => /^stream\/getSources[\w/-]*$/i.test(value))
    .sort((left, right) => left.length - right.length);
  const legacy = routes[0] ?? null;
  const modern = routes.find((route) => route !== legacy && route.startsWith(legacy)) ?? null;
  return { legacy, modern };
}

function decryptMegaPlaySource(value: string | undefined, script: string): string | null {
  if (!value) return null;
  const encrypted = Buffer.from(value, "base64url");
  if (!encrypted.length || encrypted.length % 16) return null;
  const values = getScriptStrings(script).filter(
    (item) => Buffer.byteLength(item) > 0 && Buffer.byteLength(item) <= 32
  );
  const ivs = values.filter((item) => Buffer.byteLength(item) === 16);
  for (const keyValue of values) {
    const key = Buffer.alloc(32);
    Buffer.from(keyValue).copy(key);
    for (const ivValue of ivs) {
      try {
        const decipher = crypto.createDecipheriv("aes-256-cbc", key, Buffer.from(ivValue));
        const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
        const data = JSON.parse(decrypted.toString("utf8")) as {
          file?: string;
          url?: string;
          sources?: { file?: string } | Array<{ file?: string }>;
        };
        const nested = Array.isArray(data?.sources) ? data.sources[0]?.file : data?.sources?.file;
        const source = data?.file ?? data?.url ?? nested;
        if (typeof source === "string" && source) return source;
      } catch {}
    }
  }
  return null;
}

function extractStringArray(prefix: string): string[] | null {
  const match = prefix.match(/=\s*\[\s*((?:["'](?:[^"'\\]|\\.)*["']\s*,?\s*){4,})\]/);
  if (!match) return null;
  const items: string[] = [];
  for (const m of match[1].matchAll(/(["'])((?:[^"'\\]|\\.)*)\1/g)) {
    items.push(decodeScriptString(m[2]));
  }
  return items.length ? items : null;
}

export function getMegaPlaySigningKey(script: string): string | null {
  const encoderIndex = script.indexOf("new TextEncoder();return");
  if (encoderIndex < 0) return null;

  const keyVar = script
    .slice(encoderIndex, encoderIndex + 1600)
    .match(/new TextEncoder\(\);return[\s\S]{0,1200}?(?:\]|\.encode)\(([A-Za-z_$][\w$]*)\),\{/i)?.[1];
  if (!keyVar) return null;

  const literal = script.match(
    new RegExp(`(?:const|let|var)\\s+${keyVar}\\s*=\\s*["']([^"']+)["']`)
  )?.[1];
  if (literal) return decodeScriptString(literal);

  const objectName = script.match(/\blet\s+([A-Za-z_$][\w$]*)\s*;\s*!\s*function\s*\(\)\s*\{/i)?.[1];
  const entry = script.match(/\bconst\s+[A-Za-z_$][\w$]*\s*=\s*new URLSearchParams\b/);
  if (!objectName || !entry || entry.index === undefined) return null;

  const callMatch = script.match(
    new RegExp(
      `(?:const|let|var)\\s+${keyVar}\\s*=\\s*${objectName}\\.([A-Za-z_$][\\w$]*)\\((\\d+)\\)`
    )
  );
  if (!callMatch) return null;

  const methodName = callMatch[1];
  const rawIndex = Number(callMatch[2]);
  const prefix = script.slice(0, entry.index);

  // 1) Direct object map: objectName = { methodName: () => "..." } or { methodName: "..." }
  const directProp = prefix.match(
    new RegExp(`${methodName}\\s*:\\s*(?:\\([^)]*\\)\\s*=>\\s*)?["']([^"']+)["']`)
  )?.[1];
  if (directProp) return decodeScriptString(directProp);

  // 2) String-table array lookup with optional numeric offset (e.g. arr[i - 100])
  const table = extractStringArray(prefix);
  if (!table) return null;

  const offsetMatch = prefix.match(
    new RegExp(`${methodName}\\s*\\([^)]*\\)\\s*\\{[\\s\\S]{0,200}?\\[\\s*[A-Za-z_$][\\w$]*\\s*-\\s*(\\d+)\\s*\\]`)
  );
  const offset = offsetMatch ? Number(offsetMatch[1]) : 0;
  const resolved = table[rawIndex - offset];
  return typeof resolved === "string" && resolved ? resolved : null;
}

function signMegaPlayUrl(value: string | null | undefined, signingKey: string | null): string | null {
  if (!value) return null;
  if (!signingKey || /[?&]token=/i.test(value)) return value;
  const match = String(value).match(/\/([a-f0-9]{32})\/([a-f0-9]{32})\//i);
  if (!match) return value;

  const pathKey = `${match[1].toLowerCase()}/${match[2].toLowerCase()}`;
  const payload = `${Math.floor(Date.now() / 1000) + 90}|${pathKey}`;
  const signature = crypto.createHmac("sha256", signingKey).update(payload).digest("base64url");
  const token = `${Buffer.from(payload).toString("base64url")}.${signature}`;
  const endpoint = new URL(value);
  endpoint.searchParams.set("token", token);
  return endpoint.href;
}

function buildSourceUrl(origin: string, path: string, fileId: string): URL {
  const endpoint = new URL(path, origin);
  endpoint.searchParams.append("id", fileId);
  endpoint.searchParams.append("id", fileId);
  return endpoint;
}

async function fetchText(fetchImpl: FetchLike, url: string | URL, headers: Record<string, string>) {
  const response = await fetchImpl(url, { headers });
  if (!response.ok) throw new Error(`MegaPlay HTTP ${response.status}: ${url}`);
  return response.text();
}

async function fetchJson(fetchImpl: FetchLike, url: string | URL, headers: Record<string, string>) {
  const response = await fetchImpl(url, { headers });
  if (!response.ok) throw new Error(`MegaPlay HTTP ${response.status}: ${url}`);
  return response.json();
}

export function canExtractMegaPlay(url: string): boolean {
  return /megaplay\.[^/]+\/stream\//i.test(String(url));
}

export async function extractMegaPlayDetails(
  embedUrl: string,
  { fetchImpl = fetch, userAgent = DEFAULT_USER_AGENT, referer }: ExtractorOptions = {}
): Promise<MegaPlayDetails> {
  const pageUrl = new URL(String(embedUrl));
  const pageHeaders = {
    "User-Agent": userAgent,
    Accept: "text/html,*/*",
    Referer: referer ?? `${pageUrl.origin}/`,
  };
  const pageHtml = await fetchText(fetchImpl, pageUrl, pageHeaders);
  const fileId = pageHtml.match(/data-id=["']([^"']+)["']/i)?.[1];
  if (!fileId) throw new Error(`MegaPlay file id not found: ${embedUrl}`);

  const scriptUrls = [...pageHtml.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map(
    (match) => new URL(match[1], pageUrl).href
  );
  const scripts = await Promise.all(
    scriptUrls.map(async (url) => {
      try {
        return await fetchText(fetchImpl, url, { "User-Agent": userAgent, Referer: pageUrl.href });
      } catch {
        return null;
      }
    })
  );

  const script = scripts.find((value): value is string =>
    Boolean(value && /getSources/i.test(value) && /AES-CBC/i.test(value))
  );
  const signingScript = scripts.find((value): value is string =>
    Boolean(value && value.includes("[a-f0-9]{32}") && value.includes("token="))
  );
  if (!script) throw new Error(`MegaPlay client script not found: ${embedUrl}`);

  const { legacy, modern } = getMegaPlayRoutes(script);
  if (!legacy && !modern) throw new Error(`MegaPlay source routes not found: ${embedUrl}`);

  const sourceHeaders = {
    "User-Agent": userAgent,
    Accept: "application/json,*/*",
    Referer: pageUrl.href,
    "X-Requested-With": "XMLHttpRequest",
  };

  type SourceResp = {
    sources?: { file?: string };
    enc?: string;
    tracks?: unknown[];
    intro?: unknown;
    outro?: unknown;
  } | null;

  const [modernData, legacyData] = (await Promise.all([
    modern
      ? fetchJson(fetchImpl, buildSourceUrl(pageUrl.origin, modern, fileId), sourceHeaders).catch(() => null)
      : null,
    legacy
      ? fetchJson(fetchImpl, buildSourceUrl(pageUrl.origin, legacy, fileId), sourceHeaders).catch(() => null)
      : null,
  ])) as [SourceResp, SourceResp];

  const signingKey = signingScript ? getMegaPlaySigningKey(signingScript) : null;
  const modernUrl = signMegaPlayUrl(
    modernData?.sources?.file ?? decryptMegaPlaySource(modernData?.enc, script),
    signingKey
  );
  const legacyUrl = signMegaPlayUrl(
    legacyData?.sources?.file ?? decryptMegaPlaySource(legacyData?.enc, script),
    signingKey
  );

  const sources = [
    modernUrl ? ({ url: modernUrl, variant: "modern" } as const) : null,
    legacyUrl ? ({ url: legacyUrl, variant: "legacy" } as const) : null,
  ].filter(
    (source, index, all): source is MegaPlaySource =>
      Boolean(source) && all.findIndex((candidate) => candidate?.url === source?.url) === index
  );

  if (!sources.length) throw new Error(`MegaPlay response has no sources: ${embedUrl}`);
  const metadata = modernData ?? legacyData ?? {};
  return {
    origin: pageUrl.origin,
    sources,
    tracks: Array.isArray(metadata.tracks) ? metadata.tracks : [],
    intro: metadata.intro ?? null,
    outro: metadata.outro ?? null,
  };
}

export async function extractMegaPlay(
  embedUrl: string,
  options: ExtractorOptions = {}
): Promise<string[]> {
  const details = await extractMegaPlayDetails(embedUrl, options);
  return details.sources.map((source) => source.url);
}
