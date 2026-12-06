export type Tuple = [number, string, string, string, number[], string, string[], string, number];

export interface Channel {
  num: number; id: string; name: string; country: string; cats: string[];
  logo: string; urls: string[]; quality: string; geo: boolean; part: boolean;
  /** plays only from YouTube (no HLS stream) */ yt: boolean;
  /** has a TV guide */ guide: boolean;
}

export interface Meta {
  updated: string; total: number;
  categories: { id: string; name: string; count: number }[];
  countries: { code: string; name: string; flag: string; count: number }[];
  featured: { id: string; title: string; subtitle: string; channels: Tuple[] }[];
  tz?: Record<string, string>;
  guideShards?: number;
}

/** A programme in the guide: [start, end, title], times in minutes since the Unix epoch. */
export type Programme = [number, number, string];
export type GuideShard = Record<string, Programme[]>;

export interface WorldMap { w: number; h: number; paths: Record<string, string>; dots: Record<string, [number, number]> }

export interface Lineup { label: string; channels: Channel[] }

export function decode(t: Tuple, catIds: string[]): Channel {
  const [num, id, name, country, cats, logo, urls, quality, flags] = t;
  return {
    num, id, name, country, cats: cats.map((i) => catIds[i]), logo, urls, quality,
    geo: !!(flags & 1), part: !!(flags & 2), yt: !!(flags & 4), guide: !!(flags & 8),
  };
}

/** Same hash as scripts/lib/epg.mjs: which guide file holds a channel. */
export function shardOf(id: string, shards: number) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % shards;
}

/** What's on now and next, from a channel's programmes. */
export function nowNext(list: Programme[] | undefined, at = Date.now()) {
  if (!list) return null;
  const m = at / 60000;
  const i = list.findIndex((p) => p[0] <= m && m < p[1]);
  if (i < 0) return null;
  return { now: list[i], next: list[i + 1] && list[i + 1][0] - list[i][1] < 30 ? list[i + 1] : undefined };
}

export const isYouTube = (url: string) => url.startsWith('yt:');

export const pad = (n: number) => String(n).padStart(4, '0');

// Favourites and recently watched live in the browser: no account needed.
const FAV = 'torongo:favorites';
const RECENT = 'torongo:recent';
const RECENT_MAX = 20;

function read(key: string): Channel[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((c) => c && c.id && Array.isArray(c.urls)) : [];
  } catch { return []; }
}
function write(key: string, list: Channel[]) {
  try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* storage full or blocked */ }
}

export const store = {
  favorites: () => read(FAV),
  recent: () => read(RECENT),
  saveFavorites: (l: Channel[]) => write(FAV, l),
  pushRecent(ch: Channel): Channel[] {
    const next = [ch, ...read(RECENT).filter((c) => c.id !== ch.id)].slice(0, RECENT_MAX);
    write(RECENT, next);
    return next;
  },
  clearRecent() { write(RECENT, []); },
};

/** Saved channels keep their old stream links; refresh them from today's list. */
export function refresh(saved: Channel[], byId: Map<string, Channel>): Channel[] {
  return saved.map((c) => byId.get(c.id) ?? c);
}
