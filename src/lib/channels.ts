export type Tuple = [number, string, string, string, number[], string, string[], string, number];

export interface Channel {
  num: number; id: string; name: string; country: string; cats: string[];
  logo: string; urls: string[]; quality: string; geo: boolean; part: boolean;
}

export interface Meta {
  updated: string; total: number;
  categories: { id: string; name: string; count: number }[];
  countries: { code: string; name: string; flag: string; count: number }[];
  featured: { id: string; title: string; subtitle: string; channels: Tuple[] }[];
  tz?: Record<string, string>;
}

export interface Lineup { label: string; channels: Channel[] }

export function decode(t: Tuple, catIds: string[]): Channel {
  const [num, id, name, country, cats, logo, urls, quality, flags] = t;
  return { num, id, name, country, cats: cats.map((i) => catIds[i]), logo, urls, quality, geo: !!(flags & 1), part: !!(flags & 2) };
}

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
