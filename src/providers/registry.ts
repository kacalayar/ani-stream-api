export interface ProviderModule {
  default: {
    fetch: (request: Request, env?: unknown) => Promise<Response>;
  };
}

export interface ProviderDefinition {
  name: string;
  signedStream?: boolean;
  allowDecimalEpisode?: boolean;
  allowSlugEpisode?: boolean;
  rewriteWatchPath?: (id: string, audio: string, ep: string) => string;
  load: () => Promise<ProviderModule>;
}

export const PROVIDERS: Record<string, ProviderDefinition> = {
  anihq: {
    name: "anihq",
    allowDecimalEpisode: true,
    load: () => import("./anihq.js") as Promise<ProviderModule>,
  },
  reanime: {
    name: "reanime",
    rewriteWatchPath: (id, audio, ep) => `/watch/${id}/${audio}/${ep}`,
    load: () => import("./reanime.js") as Promise<ProviderModule>,
  },
  anikoto: {
    name: "anikoto",
    signedStream: true,
    load: () => import("./anikoto.js") as Promise<ProviderModule>,
  },
  animegg: {
    name: "animegg",
    load: () => import("./animegg.js") as Promise<ProviderModule>,
  },
  animenosub: {
    name: "animenosub",
    load: () => import("./animenosub.js") as Promise<ProviderModule>,
  },
  anizone: {
    name: "anizone",
    load: () => import("./anizone.js") as Promise<ProviderModule>,
  },
  aniwaves: {
    name: "aniwaves",
    load: () => import("./aniwaves.js") as Promise<ProviderModule>,
  },
  pahenime: {
    name: "pahenime",
    signedStream: true,
    allowDecimalEpisode: true,
    load: () => import("./pahenime.js") as Promise<ProviderModule>,
  },
  animesalt: {
    name: "animesalt",
    signedStream: true,
    allowSlugEpisode: true,
    load: () => import("./animesalt.js") as Promise<ProviderModule>,
  },
  kaa: {
    name: "kaa",
    load: () => import("./kickassanime.js") as Promise<ProviderModule>,
  },
  animedunya: {
    name: "animedunya",
    load: () => import("./animedunya.js") as Promise<ProviderModule>,
  },
  animeonsen: {
    name: "animeonsen",
    load: () => import("./animeonsen.js") as Promise<ProviderModule>,
  },
  anipm: {
    name: "anipm",
    signedStream: true,
    load: () => import("./anipm.js") as Promise<ProviderModule>,
  },
  animeheaven: {
    name: "animeheaven",
    signedStream: true,
    load: () => import("./animeheaven.js") as Promise<ProviderModule>,
  },
  mmani: {
    name: "mmani",
    signedStream: true,
    load: () => import("./mmani.js") as Promise<ProviderModule>,
  },
};

export function listProviderNames(): string[] {
  return Object.keys(PROVIDERS);
}
