import { type ExtractorOptions } from "./types.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface FlixcloudOptions extends ExtractorOptions {
  apiBase?: string;
  headers?: Record<string, string>;
}

export interface FlixcloudResult {
  url: string;
  key: string | null;
  playlist_key: string | null;
  subtitles: unknown[];
  thumbnails_vtt: unknown;
  video_title: unknown;
  intro_chapter: unknown;
  outro_chapter: unknown;
  video_id: unknown;
}

async function sha256hex(value: string | BufferSource): Promise<string> {
  const bytes = await globalThis.crypto.subtle.digest(
    "SHA-256",
    typeof value === "string" ? encoder.encode(value) : value
  );
  return Array.from(new Uint8Array(bytes))
    .map((item) => item.toString(16).padStart(2, "0"))
    .join("");
}

function b64toU8(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function readLeb(bytes: Uint8Array, position: number): [number, number] {
  let value = 0;
  let shift = 0;
  let next: number;
  do {
    next = bytes[position++];
    value |= (next & 127) << shift;
    shift += 7;
  } while (next & 128);
  return [value, position];
}

function extractPlaylistKey(wasmBytes: Uint8Array): string | null {
  let position = 8;
  while (position < wasmBytes.length) {
    const section = wasmBytes[position++];
    const [size, nextPosition] = readLeb(wasmBytes, position);
    position = nextPosition;
    if (section === 11) {
      const end = position + size;
      let dataPosition = position;
      const [count, countPosition] = readLeb(wasmBytes, dataPosition);
      dataPosition = countPosition;
      for (let i = 0; i < count && dataPosition < end; i++) {
        const [, flagsPosition] = readLeb(wasmBytes, dataPosition);
        dataPosition = flagsPosition;
        if (wasmBytes[dataPosition] !== 65) break;
        dataPosition++;
        const [, offsetPosition] = readLeb(wasmBytes, dataPosition);
        dataPosition = offsetPosition;
        if (wasmBytes[dataPosition] === 11) dataPosition++;
        const [dataLength, lengthPosition] = readLeb(wasmBytes, dataPosition);
        dataPosition = lengthPosition;
        const segment = wasmBytes.slice(dataPosition, dataPosition + dataLength);
        dataPosition += dataLength;
        if (segment.length >= 64) {
          const out = new Uint8Array(32);
          for (let j = 0; j < 32; j++) out[j] = segment[j] ^ segment[j + 32];
          return btoa(String.fromCharCode(...out));
        }
      }
    }
    position += size;
  }
  return null;
}

async function deriveFields(seed: string) {
  let first = seed;
  for (let i = 0; i < 3; i++) first = await sha256hex(first + i);
  let second = first;
  for (let i = 0; i < 3; i++) second = await sha256hex(second + i);
  return {
    keyField: "kf_" + first.substring(8, 16),
    ivField: "ivf_" + first.substring(16, 24),
    containerName: "cd_" + first.substring(24, 32),
    arrayName: "ad_" + first.substring(32, 40),
    objectName: "od_" + first.substring(40, 48),
    tokenField: first.substring(48, 64) + "_" + first.substring(56, 64),
    keyFrag2Field: second.substring(0, 16) + "_" + second.substring(16, 24),
  };
}

function extractSsrObj(html: string): string {
  const match = html.match(/\{type:"data",data:(\{)/);
  if (!match || match.index === undefined) throw new Error("SSR data block not found");
  let depth = 0;
  const start = html.indexOf("{", match.index + match[0].length - 1);
  for (let i = start; i < html.length; i++) {
    if (html[i] === "{") depth++;
    else if (html[i] === "}" && --depth === 0) return html.slice(start, i + 1);
  }
  throw new Error("SSR brace matching failed");
}

function parseJsLiteral(source: string): Record<string, unknown> {
  let index = 0;
  function whitespace() {
    while (index < source.length && /\s/.test(source[index])) index++;
  }
  function doubleString(): string {
    let out = "";
    index++;
    while (index < source.length && source[index] !== '"') {
      if (source[index] === "\\") {
        index++;
        out += ({ n: "\n", t: "\t", r: "\r", '"': '"', "\\": "\\" } as Record<string, string>)[source[index]] ?? source[index];
        index++;
      } else out += source[index++];
    }
    index++;
    return out;
  }
  function singleString(): string {
    let out = "";
    index++;
    while (index < source.length && source[index] !== "'") {
      if (source[index] === "\\") {
        index++;
        out +=
          source[index] === "'"
            ? "'"
            : ({ n: "\n", t: "\t", r: "\r", "\\": "\\" } as Record<string, string>)[source[index]] ?? source[index];
        index++;
      } else out += source[index++];
    }
    index++;
    return out;
  }
  function key(): string {
    whitespace();
    if (source[index] === '"') return doubleString();
    if (source[index] === "'") return singleString();
    const match = source.slice(index).match(/^[a-zA-Z_$][a-zA-Z0-9_$]*/);
    if (!match) throw new Error(`Bad key at pos ${index}: ${source.slice(index, index + 20)}`);
    index += match[0].length;
    return match[0];
  }
  function object(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    index++;
    whitespace();
    while (index < source.length && source[index] !== "}") {
      if (source[index] === ",") {
        index++;
        whitespace();
        continue;
      }
      const property = key();
      whitespace();
      index++;
      out[property] = value();
      whitespace();
    }
    index++;
    return out;
  }
  function array(): unknown[] {
    const out: unknown[] = [];
    index++;
    whitespace();
    while (index < source.length && source[index] !== "]") {
      if (source[index] === ",") {
        index++;
        whitespace();
        continue;
      }
      out.push(value());
      whitespace();
    }
    index++;
    return out;
  }
  function value(): unknown {
    whitespace();
    if (source[index] === "{") return object();
    if (source[index] === "[") return array();
    if (source[index] === '"') return doubleString();
    if (source[index] === "'") return singleString();
    if (source.startsWith("true", index)) {
      index += 4;
      return true;
    }
    if (source.startsWith("false", index)) {
      index += 5;
      return false;
    }
    if (source.startsWith("null", index)) {
      index += 4;
      return null;
    }
    if (source.startsWith("undefined", index)) {
      index += 9;
      return null;
    }
    if (source.startsWith("!0", index)) {
      index += 2;
      return true;
    }
    if (source.startsWith("!1", index)) {
      index += 2;
      return false;
    }
    const match = source.slice(index).match(/^-?[\d.]+([eE][+-]?\d+)?/);
    if (match) {
      index += match[0].length;
      return parseFloat(match[0]);
    }
    throw new Error(`JS parse error at pos ${index}: ...${source.slice(index, index + 20)}`);
  }
  return value() as Record<string, unknown>;
}

function parseWasmDecrypt(bytes: Uint8Array) {
  let position = 8;
  while (position < bytes.length) {
    const section = bytes[position++];
    let size = 0;
    let shift = 0;
    let next: number;
    do {
      next = bytes[position++];
      size |= (next & 127) << shift;
      shift += 7;
    } while (next & 128);
    if (section === 10) {
      position++;
      let bodySize = 0;
      let bodyShift = 0;
      do {
        next = bytes[position++];
        bodySize |= (next & 127) << bodyShift;
        bodyShift += 7;
      } while (next & 128);
      position += bodySize;
      break;
    }
    position += size;
  }
  let functionSize = 0;
  let functionShift = 0;
  let next: number;
  do {
    next = bytes[position++];
    functionSize |= (next & 127) << functionShift;
    functionShift += 7;
  } while (next & 128);
  const body = bytes.slice(position, position + functionSize);
  function leb(array: Uint8Array, index: number): [number, number] {
    let value = 0;
    let shift = 0;
    let b: number;
    do {
      b = array[index++];
      value |= (b & 127) << shift;
      shift += 7;
    } while (b & 128);
    return [value, index];
  }
  const xorEnd = [32, 2, 32, 5, 106, 45, 0, 0, 115, 33, 6];
  let transformStart = -1;
  outer: for (let i = 0; i < body.length - xorEnd.length; i++) {
    for (let j = 0; j < xorEnd.length; j++) if (body[i + j] !== xorEnd[j]) continue outer;
    transformStart = i + xorEnd.length;
    break;
  }
  if (transformStart < 0) throw new Error("WASM: transform start not found");
  let transformEnd = -1;
  let step = 36;
  for (let i = transformStart; i < body.length - 4; i++) {
    if (body[i] === 32 && body[i + 1] === 5 && body[i + 2] === 65) {
      const [value, nextIndex] = leb(body, i + 3);
      if (body[nextIndex] === 108) {
        transformEnd = i;
        step = value;
        break;
      }
    }
  }
  if (transformEnd < 0) throw new Error("WASM: keystream not found");
  const code = body.slice(transformStart, transformEnd);
  function transform(inputByte: number): number {
    let local = inputByte & 255;
    const stack: number[] = [];
    let index = 0;
    while (index < code.length) {
      const opcode = code[index++];
      if (opcode === 32) {
        const [localIndex, nextIndex] = leb(code, index);
        index = nextIndex;
        stack.push(localIndex === 6 ? local : 0);
      } else if (opcode === 33) {
        const [localIndex, nextIndex] = leb(code, index);
        index = nextIndex;
        const value = stack.pop() ?? 0;
        if (localIndex === 6) local = value & 255;
      } else if (opcode === 65) {
        const [value, nextIndex] = leb(code, index);
        index = nextIndex;
        stack.push(value);
      } else if (opcode === 106) {
        const right = stack.pop() ?? 0;
        const left = stack.pop() ?? 0;
        stack.push((left + right) & 255);
      } else if (opcode === 107) {
        const right = stack.pop() ?? 0;
        const left = stack.pop() ?? 0;
        stack.push((left - right + 256) & 255);
      } else if (opcode === 113) {
        const right = stack.pop() ?? 0;
        const left = stack.pop() ?? 0;
        stack.push((left & right) & 255);
      } else if (opcode === 114) {
        const right = stack.pop() ?? 0;
        const left = stack.pop() ?? 0;
        stack.push(left | (right & 255));
      } else if (opcode === 115) {
        const right = stack.pop() ?? 0;
        const left = stack.pop() ?? 0;
        stack.push(left ^ (right & 255));
      } else if (opcode === 116) {
        const right = stack.pop() ?? 0;
        const left = stack.pop() ?? 0;
        stack.push((left << (right & 7)) & 255);
      } else if (opcode === 118) {
        const right = stack.pop() ?? 0;
        const left = stack.pop() ?? 0;
        stack.push((left >>> (right & 7)) & 255);
      }
    }
    return local;
  }
  return { step, transform };
}

function runDecrypt(
  wasmBytes: Uint8Array,
  fragment: Uint8Array,
  keyFragment: Uint8Array,
  token: Uint8Array,
  seed: number
): Uint8Array<ArrayBuffer> {
  const { step, transform } = parseWasmDecrypt(wasmBytes);
  const out = new Uint8Array(new ArrayBuffer(fragment.length));
  for (let i = 0; i < fragment.length; i++) {
    const value = fragment[i] ^ keyFragment[i] ^ (token[i] & 255);
    out[i] = transform(value) ^ ((i * step + seed) & 255);
  }
  return out;
}

export async function extractFlixcloud(
  embedHtml: string,
  { fetchImpl = fetch, apiBase = "https://flixcloud.cc", headers = {}, referer }: FlixcloudOptions = {}
): Promise<FlixcloudResult> {
  const data = parseJsLiteral(extractSsrObj(embedHtml));
  const seed = data.obfuscation_seed as string | undefined;
  if (!seed) throw new Error("obfuscation_seed missing");

  const fields = await deriveFields(seed);
  const cryptoData = data.obfuscated_crypto_data as Record<string, Record<string, Array<Record<string, Record<string, string>>>>> | undefined;
  if (!cryptoData) throw new Error("obfuscated_crypto_data missing");

  const container = cryptoData[fields.containerName];
  if (!container) throw new Error(`containerName "${fields.containerName}" not in ocd`);
  const array = container[fields.arrayName];
  if (!array) throw new Error(`arrayName "${fields.arrayName}" not in container`);
  const object = array[0]?.[fields.objectName];
  if (!object) throw new Error(`objectName "${fields.objectName}" not in arr[0]`);

  const fragment = b64toU8(object[fields.keyField]);
  const iv = b64toU8(object[fields.ivField]);
  const keyFragmentRaw = data[fields.keyFrag2Field] as string | undefined;
  if (!keyFragmentRaw) throw new Error(`kf2 field "${fields.keyFrag2Field}" not in data`);
  const keyFragment = b64toU8(keyFragmentRaw);

  const token = data[fields.tokenField] as string | undefined;
  if (!token) throw new Error(`tokenField "${fields.tokenField}" missing`);

  const tokenResponse = await fetchImpl(`${apiBase}/api/m3u8/${token}`, {
    headers: { ...headers, ...(referer ? { Referer: referer } : {}) },
  });
  if (!tokenResponse.ok) throw new Error(`Token API ${tokenResponse.status}`);

  const tokenData = (await tokenResponse.json()) as Record<string, string>;
  const videoKey = (await sha256hex(token + "vid")).substring(0, 10);
  const tokenKey = (await sha256hex(token + "key")).substring(0, 10);
  const videoBytes = b64toU8(tokenData[videoKey]);
  const tokenBytes = b64toU8(tokenData[tokenKey]);
  if (!videoBytes.length || !tokenBytes.length) {
    throw new Error(`Token fields missing. vidKey="${videoKey}" keyKey="${tokenKey}"`);
  }

  const seedNumber = parseInt(seed.substring(0, 8), 16);
  const wasmPayload = b64toU8((data.w_payload as string) ?? "");
  if (!wasmPayload.length) throw new Error("w_payload missing from embed data");

  const playlistKey = extractPlaylistKey(wasmPayload);
  const wasmOut = runDecrypt(wasmPayload, fragment, keyFragment, tokenBytes, seedNumber);

  const material = await globalThis.crypto.subtle.importKey(
    "raw",
    wasmOut,
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const derived = new Uint8Array(
    await globalThis.crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: encoder.encode(seed), iterations: 1e3, hash: "SHA-256" },
      material,
      256
    )
  );
  for (let i = 0; i < 32; i++) derived[i] ^= seed.charCodeAt(i % seed.length);
  const aesKeyBytes = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", derived));
  const aesKey = await globalThis.crypto.subtle.importKey(
    "raw",
    aesKeyBytes,
    { name: "AES-CBC" },
    false,
    ["decrypt"]
  );
  const plain = await globalThis.crypto.subtle.decrypt(
    { name: "AES-CBC", iv },
    aesKey,
    videoBytes
  );
  const url = decoder.decode(plain).trim().replace(/\0+$/, "");
  if (!url.startsWith("http")) {
    throw new Error(`Unexpected decrypted value: ${url.substring(0, 60)}`);
  }

  return {
    url,
    key: playlistKey,
    playlist_key: playlistKey,
    subtitles: (data.subtitles as unknown[]) ?? [],
    thumbnails_vtt: data.thumbnails_vtt ?? null,
    video_title: data.video_title ?? null,
    intro_chapter: data.intro_chapter ?? null,
    outro_chapter: data.outro_chapter ?? null,
    video_id: data.video_id ?? null,
  };
}
