// Builds the Movies & Series catalogue: public/data/movies/home.json + public/data/movies/details/<shard>.json
//
//   TMDB_TOKEN=... node scripts/build-movies.mjs   full build from TMDB (read access token or v3 API key)
//   node scripts/build-movies.mjs                  no token: only the free-to-watch list from the Internet Archive
//
// The token is read from the environment or from a .env file in the project root. It never reaches the browser:
// everything the page needs is written to static JSON here.
//
// home.json:  { updated, genres: [name], items: [item], rows: [{ id, title, subtitle, kind, items: [index] }] }
//   item: [id, kind, title, year, image, rating, genreIndexes, lang]
//     kind: 0 movie, 1 series (TMDB), 2 free film (Internet Archive; id is the archive identifier),
//           3 full movie or drama on an official YouTube channel (id is the video id)
//     image: TMDB poster path (kinds 0, 1); the channel name for kind 3; empty for kind 2
//     rating: for kind 3 it is the day the video was published, in days since 1970
//     rating: TMDB vote average x 10, as a whole number
// details/<n>.json: { "<m|t><id>": detail } with shard n = id % SHARDS, loaded when a title is opened.

import { mkdir, writeFile, readFile, cp, rm } from 'node:fs/promises';

const OUT = new URL('../public/data/movies/', import.meta.url);
const CACHE_FILE = new URL('../node_modules/.cache/torongo-tmdb.json', import.meta.url);
const EMBED_FILE = new URL('../node_modules/.cache/torongo-ytembed.json', import.meta.url);
/** The last complete build, kept so a day when TMDB is down doesn't empty the site. */
const LAST_GOOD = new URL('../node_modules/.cache/torongo-movies/', import.meta.url);
const SHARDS = 16;
const REGIONS = ['BD', 'IN', 'US', 'GB'];
const DETAIL_TTL_DAYS = 6;
const CONCURRENCY = 12;

// ---------- token ----------
async function readToken() {
  if (process.env.TMDB_TOKEN) return process.env.TMDB_TOKEN.trim();
  try {
    const env = await readFile(new URL('../.env', import.meta.url), 'utf8');
    const m = env.match(/^\s*TMDB_TOKEN\s*=\s*["']?([^"'\r\n]+)/m);
    if (m) return m[1].trim();
  } catch { /* no .env */ }
  return '';
}
const TOKEN = await readToken();

// ---------- TMDB ----------
async function tmdb(path, params = {}) {
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  for (const [k, v] of Object.entries({ language: 'en-US', ...params })) url.searchParams.set(k, v);
  const headers = { accept: 'application/json' };
  if (TOKEN.length > 40) headers.authorization = `Bearer ${TOKEN}`;
  else url.searchParams.set('api_key', TOKEN);
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(url, { headers });
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, (Number(res.headers.get('retry-after')) || 2) * 1000));
      continue;
    }
    if (res.status === 401) throw new Error('TMDB rejected the token (401). Check TMDB_TOKEN.');
    if (res.status === 404) return null;
    if (!res.ok) {
      if (res.status >= 500 && attempt < 4) { await new Promise((r) => setTimeout(r, 1000 * (attempt + 1))); continue; }
      throw new Error(`TMDB ${path}: HTTP ${res.status}`);
    }
    return res.json();
  }
  throw new Error(`TMDB ${path}: too many retries`);
}

async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

// ---------- the Internet Archive: films anyone may watch for free ----------
const ADULT = /\b(sex|sexy|nude|nudist|naked|porn|erotic|xxx|adult|strip(tease)?|burlesque|hardcore|orgy|lust|bikini)\b/i;

async function archiveFilms() {
  const q = 'collection:feature_films AND mediatype:movies AND year:[1900 TO 1975]';
  const url = new URL('https://archive.org/advancedsearch.php');
  url.searchParams.set('q', q);
  for (const f of ['identifier', 'title', 'year', 'downloads', 'language', 'subject']) url.searchParams.append('fl[]', f);
  url.searchParams.append('sort[]', 'downloads desc');
  url.searchParams.set('rows', '400');
  url.searchParams.set('output', 'json');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`archive.org: HTTP ${res.status}`);
  const docs = (await res.json()).response.docs;
  const seen = new Set();
  const films = [];
  for (const d of docs) {
    const title = String(Array.isArray(d.title) ? d.title[0] : d.title || '').trim();
    const subject = [].concat(d.subject ?? []).join(' ');
    const year = Number(Array.isArray(d.year) ? d.year[0] : d.year) || 0;
    const language = [].concat(d.language ?? []).join(' ');
    if (!title || !year || ADULT.test(title) || ADULT.test(subject)) continue;
    if (language && !/^(en|eng|english)/i.test(language.trim()) && !/english/i.test(language)) continue;
    const key = title.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (seen.has(key)) continue; // the archive often holds several uploads of one film
    seen.add(key);
    films.push({ id: d.identifier, title, year });
    if (films.length >= 120) break;
  }
  return films;
}

// ---------- assemble ----------
await mkdir(new URL('details/', OUT), { recursive: true });

const genres = []; // name -> index, shared by movies and series
const genreIdx = (name) => { let i = genres.indexOf(name); if (i < 0) i = genres.push(name) - 1; return i; };
const items = [];
const itemIndex = new Map(); // "k<kind>:<id>" -> index in items
const rows = [];

function addItem(item) {
  const key = `${item[1]}:${item[0]}`;
  if (!itemIndex.has(key)) itemIndex.set(key, items.push(item) - 1);
  return itemIndex.get(key);
}

console.log('Internet Archive: free films…');
let free = [];
try { free = await archiveFilms(); } catch (e) { console.warn(`  skipped: ${e.message}`); }
console.log(`  ${free.length} films`);
const freeRow = free.map((f) => addItem([f.id, 2, f.title, f.year, '', 0, [], 'en']));

// ---------- full movies on official YouTube channels ----------
// The list comes from scripts/youtube-videos.json (npm run curate:youtube). Here we only keep videos that
// YouTube still lets other sites embed, and cache the answer for a week.
const ytCfg = JSON.parse(await readFile(new URL('./youtube-movies.json', import.meta.url), 'utf8'));
let ytVideos = [];
try { ytVideos = JSON.parse(await readFile(new URL('./youtube-videos.json', import.meta.url), 'utf8')); } catch { /* not curated yet */ }
let embedCache = {};
try { embedCache = JSON.parse(await readFile(EMBED_FILE, 'utf8')); } catch { /* first run */ }
async function embeddable(id) {
  const hit = embedCache[id];
  if (hit && Date.now() - hit.at < 7 * 864e5) return hit.ok;
  try {
    const res = await fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${id}&format=json`, { signal: AbortSignal.timeout(15000) });
    if (res.ok) { embedCache[id] = { ok: true, at: Date.now() }; return true; }
    if ([401, 403, 404].includes(res.status)) { embedCache[id] = { ok: false, at: Date.now() }; return false; }
  } catch { /* offline or throttled: don't decide */ }
  return hit ? hit.ok : true;
}
/** "Mayor Sahab Full Movie | Kamal Haasan" -> "Mayor Sahab" */
function cleanTitle(t) {
  const head = t.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').split('|')[0];
  const c = head
    .replace(/[(]?full +(?:hd +|4k +)?(?:hindi +|bangla +|english +)?(?:hd +)?(?:movie|film|natok|drama)s?[)]?/gi, ' ')
    .replace(/4k/gi, ' ')
    .replace(/ {2,}/g, ' ').replace(/[ :-]+$/, '').trim();
  return (c.length >= 3 ? c : head.trim()).slice(0, 80);
}
async function youtubeRows() {
  const ok = await pool(ytVideos, 8, (v) => embeddable(v.id));
  const rowsOut = [];
  for (const [id, def] of Object.entries(ytCfg.rows)) {
    const picked = ytVideos.filter((v, i) => ok[i] && v.row === id);
    const clean = picked.map((v) => cleanTitle(v.title));
    const list = picked.map((v, i) => {
      // Serials share one title across many videos: keep the part after the bar to tell them apart.
      const dup = clean.filter((c) => c === clean[i]).length > 1;
      const title = dup ? v.title.replace(/&amp;/g, '&').split('|').slice(0, 3).join(' · ').slice(0, 90) : clean[i];
      // No rating for these: the rating slot holds the publish day (days since 1970) instead.
      const day = v.published ? Math.floor(Date.parse(v.published) / 864e5) : 0;
      return addItem([v.id, 3, title, v.published ? Number(v.published.slice(0, 4)) : 0, v.channel, day, [], v.lang]);
    });
    if (list.length) rowsOut.push({ id, title: def.title, subtitle: def.subtitle, kind: 3, items: list });
  }
  await mkdir(new URL('./', EMBED_FILE), { recursive: true });
  await writeFile(EMBED_FILE, JSON.stringify(embedCache));
  return rowsOut;
}

// ---------- TMDB ----------
const afterFree = { items: items.length };
let restored = false;
if (!TOKEN) {
  console.warn('No TMDB_TOKEN: writing the free-to-watch list only.');
} else try {
  const { genres: mg } = await tmdb('/genre/movie/list');
  const { genres: tg } = await tmdb('/genre/tv/list');
  const genreName = { 0: new Map(mg.map((g) => [g.id, g.name])), 1: new Map(tg.map((g) => [g.id, g.name])) };

  const toItem = (kind) => (r) => {
    const title = kind === 0 ? r.title : r.name;
    const date = kind === 0 ? r.release_date : r.first_air_date;
    if (!r.id || !title || !r.poster_path) return null; // a card without a poster looks broken
    return [r.id, kind, title, Number(String(date || '').slice(0, 4)) || 0, r.poster_path,
      Math.round((r.vote_average || 0) * 10), (r.genre_ids || []).map((g) => genreName[kind].get(g)).filter(Boolean).map(genreIdx),
      r.original_language || ''];
  };

  /** rows: [id, title, subtitle, path, params, pages] for one kind */
  async function buildRows(kind, defs) {
    const results = await pool(defs, 6, async ([, , , path, params, pages]) => {
      const out = [];
      for (let p = 1; p <= pages; p++) {
        const data = await tmdb(path, { ...params, page: p });
        out.push(...(data?.results ?? []));
      }
      return out;
    });
    defs.forEach(([id, title, subtitle], i) => {
      const list = [...new Set(results[i].map(toItem(kind)).filter(Boolean).map(addItem))];
      if (list.length) rows.push({ id, title, subtitle, kind, items: list });
    });
  }

  const POP = { sort_by: 'popularity.desc', 'vote_count.gte': 200 };
  console.log('TMDB: building rows…');
  await buildRows(0, [
    ['m-trending', 'Trending movies', 'What the world is watching this week', '/trending/movie/week', {}, 2],
    ['m-popular', 'Popular movies', 'Most watched right now', '/movie/popular', {}, 3],
    ['m-cinema', 'In cinemas now', 'New releases on the big screen', '/movie/now_playing', {}, 2],
    ['m-top', 'All-time favourites', 'The highest rated films ever made', '/movie/top_rated', {}, 3],
    ['m-classic', 'Classics', 'Before 1990, still worth your evening', '/discover/movie', { sort_by: 'vote_average.desc', 'vote_count.gte': 1500, 'primary_release_date.lte': '1989-12-31' }, 2],
    ['m-bd', 'Made in Bangladesh', 'Dhallywood and independent films', '/discover/movie', { sort_by: 'popularity.desc', with_origin_country: 'BD' }, 3],
    ['m-bn', 'Bangla cinema', 'Films from Bangladesh and West Bengal', '/discover/movie', { ...POP, 'vote_count.gte': 5, with_original_language: 'bn' }, 3],
    ['m-hi', 'Bollywood', 'Hindi films, old and new', '/discover/movie', { ...POP, with_original_language: 'hi' }, 2],
    ['m-ko', 'Korean cinema', 'From Seoul to the Oscars', '/discover/movie', { ...POP, with_original_language: 'ko' }, 1],
    ['m-ja', 'Japanese cinema', 'Live action and anime films', '/discover/movie', { ...POP, with_original_language: 'ja' }, 1],
    ['m-action', 'Action', '', '/discover/movie', { ...POP, 'vote_count.gte': 500, with_genres: 28 }, 2],
    ['m-comedy', 'Comedy', '', '/discover/movie', { ...POP, 'vote_count.gte': 500, with_genres: 35 }, 2],
    ['m-drama', 'Drama', '', '/discover/movie', { ...POP, 'vote_count.gte': 500, with_genres: 18 }, 2],
    ['m-thriller', 'Thriller', '', '/discover/movie', { ...POP, 'vote_count.gte': 500, with_genres: 53 }, 2],
    ['m-horror', 'Horror', '', '/discover/movie', { ...POP, 'vote_count.gte': 500, with_genres: 27 }, 2],
    ['m-scifi', 'Science fiction', '', '/discover/movie', { ...POP, 'vote_count.gte': 500, with_genres: 878 }, 2],
    ['m-romance', 'Romance', '', '/discover/movie', { ...POP, 'vote_count.gte': 500, with_genres: 10749 }, 2],
    ['m-anim', 'Animation', 'For all ages', '/discover/movie', { ...POP, 'vote_count.gte': 500, with_genres: 16 }, 2],
    ['m-doc', 'Documentaries', '', '/discover/movie', { ...POP, 'vote_count.gte': 150, with_genres: 99 }, 1],
  ]);
  await buildRows(1, [
    ['t-trending', 'Trending series', 'What the world is watching this week', '/trending/tv/week', {}, 2],
    ['t-popular', 'Popular series', 'Most watched right now', '/tv/popular', {}, 3],
    ['t-air', 'On air now', 'New episodes this week', '/tv/on_the_air', {}, 2],
    ['t-top', 'All-time favourites', 'The highest rated series ever made', '/tv/top_rated', {}, 3],
    ['t-bd', 'Made in Bangladesh', 'Series and shows from Bangladesh', '/discover/tv', { sort_by: 'popularity.desc', with_origin_country: 'BD' }, 3],
    ['t-bn', 'Bangla series', 'Dramas and shows in Bangla', '/discover/tv', { sort_by: 'popularity.desc', with_original_language: 'bn' }, 3],
    ['t-hi', 'Hindi series', 'From the biggest Indian studios', '/discover/tv', { ...POP, 'vote_count.gte': 30, with_original_language: 'hi' }, 2],
    ['t-ko', 'Korean dramas', 'K-drama, thrillers and more', '/discover/tv', { ...POP, with_original_language: 'ko' }, 2],
    ['t-anime', 'Anime', 'Japanese animation', '/discover/tv', { ...POP, with_original_language: 'ja', with_genres: 16 }, 2],
    ['t-drama', 'Drama', '', '/discover/tv', { ...POP, 'vote_count.gte': 400, with_genres: 18 }, 2],
    ['t-crime', 'Crime', '', '/discover/tv', { ...POP, 'vote_count.gte': 400, with_genres: 80 }, 2],
    ['t-comedy', 'Comedy', '', '/discover/tv', { ...POP, 'vote_count.gte': 400, with_genres: 35 }, 2],
    ['t-scifi', 'Sci-fi and fantasy', '', '/discover/tv', { ...POP, 'vote_count.gte': 400, with_genres: 10765 }, 2],
    ['t-action', 'Action and adventure', '', '/discover/tv', { ...POP, 'vote_count.gte': 400, with_genres: 10759 }, 2],
    ['t-mystery', 'Mystery', '', '/discover/tv', { ...POP, 'vote_count.gte': 300, with_genres: 9648 }, 1],
    ['t-doc', 'Documentary series', '', '/discover/tv', { ...POP, 'vote_count.gte': 100, with_genres: 99 }, 1],
    ['t-kids', 'Kids', '', '/discover/tv', { ...POP, 'vote_count.gte': 200, with_genres: 10762 }, 1],
  ]);

  // ---------- details, fetched once per title and reused for a few days ----------
  let cache = {};
  try { cache = JSON.parse(await readFile(CACHE_FILE, 'utf8')); } catch { /* first run */ }
  const fresh = (e) => e && Date.now() - e.at < DETAIL_TTL_DAYS * 864e5;

  const tmdbItems = items.filter((it) => it[1] < 2);
  console.log(`TMDB: ${tmdbItems.length} titles, details for each…`);
  let fetched = 0;
  const details = await pool(tmdbItems, CONCURRENCY, async (it) => {
    const [id, kind] = it;
    const key = `${kind === 0 ? 'm' : 't'}${id}`;
    if (fresh(cache[key])) return [key, id, cache[key].d];
    let r;
    try { r = await tmdb(`/${kind === 0 ? 'movie' : 'tv'}/${id}`, { append_to_response: 'videos,credits,watch/providers' }); }
    catch (e) { if (/401/.test(e.message)) throw e; return [key, id, cache[key]?.d ?? null]; } // keep the stale copy
    if (!r) return [key, id, null];
    fetched++;
    const vids = (r.videos?.results ?? []).filter((v) => v.site === 'YouTube');
    const trailer = vids.find((v) => v.type === 'Trailer' && v.official) ?? vids.find((v) => v.type === 'Trailer') ?? vids.find((v) => v.type === 'Teaser');
    const wp = r['watch/providers']?.results ?? {};
    const where = {};
    for (const cc of REGIONS) {
      const p = wp[cc];
      if (!p) continue;
      where[cc] = { link: p.link, stream: (p.flatrate ?? []).map((x) => x.provider_name), rent: (p.rent ?? []).map((x) => x.provider_name), buy: (p.buy ?? []).map((x) => x.provider_name) };
    }
    const d = {
      about: r.overview || '',
      tagline: r.tagline || '',
      runtime: kind === 0 ? r.runtime || 0 : (r.episode_run_time?.[0] || 0),
      seasons: kind === 1 ? r.number_of_seasons || 0 : 0,
      status: r.status || '',
      by: kind === 0
        ? (r.credits?.crew ?? []).filter((c) => c.job === 'Director').map((c) => c.name).slice(0, 2)
        : (r.created_by ?? []).map((c) => c.name).slice(0, 2),
      cast: (r.credits?.cast ?? []).slice(0, 8).map((c) => c.name),
      trailer: trailer?.key ?? '',
      where,
    };
    cache[key] = { at: Date.now(), d };
    return [key, id, d];
  });
  console.log(`  ${fetched} fetched, ${tmdbItems.length - fetched} from cache`);

  const shards = Array.from({ length: SHARDS }, () => ({}));
  for (const [key, id, d] of details) if (d) shards[id % SHARDS][key] = d;
  await Promise.all(shards.map((s, i) => writeFile(new URL(`details/${i}.json`, OUT), JSON.stringify(s))));

  // Keep only the details of titles still in the catalogue.
  const live = new Set(details.map(([k]) => k));
  for (const k of Object.keys(cache)) if (!live.has(k)) delete cache[k];
  await mkdir(new URL('./', CACHE_FILE), { recursive: true });
  await writeFile(CACHE_FILE, JSON.stringify(cache));
} catch (e) {
  console.warn(`TMDB failed: ${e.message}`);
  try {
    await rm(OUT, { recursive: true, force: true });
    await cp(LAST_GOOD, OUT, { recursive: true });
    restored = true;
    console.warn('Kept the last complete movie data from the previous build.');
  } catch {
    console.warn('No earlier build to fall back on: writing the free films only.');
    items.length = afterFree.items; rows.length = 0; genres.length = 0;
    itemIndex.clear();
    items.forEach((it, i) => itemIndex.set(`${it[1]}:${it[0]}`, i));
    await mkdir(new URL('details/', OUT), { recursive: true });
  }
}
if (restored) process.exit(0);

// What people can press play on right here goes first: free films, then full movies from YouTube.
rows.unshift(...await youtubeRows());
if (freeRow.length) {
  rows.unshift({
    id: 'free', title: 'Free to watch here',
    subtitle: 'Classic films from the Internet Archive, played right on this page', kind: 2, items: freeRow,
  });
}

await writeFile(new URL('home.json', OUT), JSON.stringify({ updated: new Date().toISOString(), tmdb: !!TOKEN, genres, items, rows }));
console.log(`Wrote ${items.length} titles in ${rows.length} rows.`);
if (TOKEN) {
  await rm(LAST_GOOD, { recursive: true, force: true });
  await cp(OUT, LAST_GOOD, { recursive: true });
}
