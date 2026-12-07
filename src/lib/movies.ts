/** [id, kind, title, year, image, rating x 10, genreIndexes, language]. See scripts/build-movies.mjs. */
export type Kind = 0 | 1 | 2 | 3;
export type ItemTuple = [number | string, Kind, string, number, string, number, number[], string];

export interface Home {
  updated: string; tmdb: boolean; genres: string[]; items: ItemTuple[];
  rows: { id: string; title: string; subtitle: string; kind: Kind; items: number[] }[];
}

export interface Detail {
  about: string; tagline: string; runtime: number; seasons: number; status: string;
  by: string[]; cast: string[]; trailer: string;
  where: Record<string, { link: string; stream: string[]; rent: string[]; buy: string[] }>;
}

export interface Title {
  key: string; id: number | string; kind: Kind; title: string; year: number;
  image: string; rating: number; genres: string[]; lang: string;
  /** YouTube videos: when it was published, in milliseconds since 1970. */
  published?: number;
}

export const KIND_LABEL = { 0: 'Movie', 1: 'Series', 2: 'Free film', 3: 'Full movie' } as const;
export const REGIONS = [
  { code: 'IN', name: 'India' }, { code: 'BD', name: 'Bangladesh' },
  { code: 'US', name: 'United States' }, { code: 'GB', name: 'United Kingdom' },
];

export const SHARDS = 16;
const IMG = 'https://image.tmdb.org/t/p/';

export function decode(t: ItemTuple, genres: string[]): Title {
  const [id, kind, title, year, image, rating, g, lang] = t;
  const base = { key: `${'mtfy'[kind]}${id}`, id, kind, title, year, image, rating, genres: g.map((i) => genres[i]), lang };
  // For YouTube videos the rating slot carries the publish day.
  return kind === 3 ? { ...base, rating: 0, published: rating > 0 ? rating * 864e5 : undefined } : base;
}

/** Poster URL at a given TMDB width; the Internet Archive thumbnail for free films; the video frame for YouTube. */
export function poster(t: Title, width: 185 | 342 | 500 = 342): string {
  if (t.kind === 3) return `https://i.ytimg.com/vi/${t.id}/hqdefault.jpg`;
  return t.kind === 2 ? `https://archive.org/services/img/${t.id}` : t.image ? `${IMG}w${width}${t.image}` : '';
}

export const archiveEmbed = (id: string | number) => `https://archive.org/embed/${id}`;
export const youtubeEmbed = (id: string | number) => `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`;
export const youtubePage = (id: string | number) => `https://www.youtube.com/watch?v=${id}`;
export const archivePage = (id: string | number) => `https://archive.org/details/${id}`;

/** Lower case, accents stripped: what search compares. */
export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function runtimeText(d: Detail, kind: Kind) {
  if (kind === 1 && d.seasons) return `${d.seasons} ${d.seasons === 1 ? 'season' : 'seasons'}`;
  if (d.runtime) return d.runtime >= 60 ? `${Math.floor(d.runtime / 60)}h ${d.runtime % 60}m` : `${d.runtime}m`;
  return '';
}

// The watchlist and the chosen region live in the browser: no account needed.
const LIST = 'torongo:watchlist';
const REGION = 'torongo:region';

export const store = {
  list(): Title[] {
    try {
      const v = JSON.parse(localStorage.getItem(LIST) ?? '[]');
      return Array.isArray(v) ? v.filter((t) => t && t.key && t.title) : [];
    } catch { return []; }
  },
  saveList(l: Title[]) { try { localStorage.setItem(LIST, JSON.stringify(l)); } catch { /* storage full or blocked */ } },
  region(): string {
    try { const r = localStorage.getItem(REGION); if (r && REGIONS.some((x) => x.code === r)) return r; } catch { /* blocked */ }
    return 'IN';
  },
  saveRegion(r: string) { try { localStorage.setItem(REGION, r); } catch { /* blocked */ } },
};

const shards = new Map<number, Promise<Record<string, Detail>>>();
/** The extra facts for one title (cast, trailer, where to watch), from its shard file. */
export async function loadDetail(base: string, t: Title): Promise<Detail | null> {
  if (t.kind >= 2) return null;
  const n = (t.id as number) % SHARDS;
  if (!shards.has(n)) {
    shards.set(n, fetch(`${base}data/movies/details/${n}.json`).then((r) => (r.ok ? r.json() : {})).catch(() => { shards.delete(n); return {}; }));
  }
  return (await shards.get(n)!)[t.key] ?? null;
}
