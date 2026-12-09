// Refreshes scripts/youtube-videos.json: the long videos (full movies, drama serials) on the official
// channels listed in scripts/youtube-movies.json.
//
//   YT_API_KEY=... npm run curate:youtube     the YouTube Data API: newest uploads, exact length and publish day
//   npm run curate:youtube                    no key: scrapes each channel's public Videos tab (may fail on servers)
//
// The key is read from the environment or from a .env file in the project root. In GitHub Actions this runs
// on the 1st and 15th of each month (.github/workflows/curate.yml), commits the result and redeploys, so
// new uploads reach the top of the Movies page by themselves.
//
// New videos are merged into the saved list; the oldest of a channel drop out once it holds PER_CHANNEL (80).
// Only public, embeddable, not-age-restricted, not-live videos of at least the channel's minMinutes are kept,
// and titles that look like trailers, clips, songs or shorts are skipped.

import { readFile, writeFile } from 'node:fs/promises';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36',
  'Accept-Language': 'en', Cookie: 'CONSENT=YES+1; SOCS=CAI',
};
const PER_CHANNEL = 80;
const API_PAGES = 2; // 2 x 50 newest uploads per channel
const OUT = new URL('./youtube-videos.json', import.meta.url);
/** Not a full movie or episode: clips, promos, songs, shorts. */
const NOT_FULL = /\b(trailers?|teasers?|promos?|songs?|jukebox|shorts?|making|behind the scenes|bts|review|scenes?|clips?|status|reaction)\b/i;

async function readKey() {
  if (process.env.YT_API_KEY) return process.env.YT_API_KEY.trim();
  try {
    const env = await readFile(new URL('../.env', import.meta.url), 'utf8');
    const m = env.match(/^\s*YT_API_KEY\s*=\s*["']?([^"'\r\n]+)/m);
    if (m) return m[1].trim();
  } catch { /* no .env */ }
  return '';
}
const KEY = await readKey();

const minutes = (s) => {
  const p = String(s || '').split(':').map(Number);
  if (!p.length || p.some(Number.isNaN)) return 0;
  return p.length === 3 ? p[0] * 60 + p[1] : p.length === 2 ? p[0] : 0;
};
/** "PT1H30M5S" -> 90 */
const isoMinutes = (d) => {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(d || '');
  return m ? Number(m[1] || 0) * 1440 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : 0;
};

// ---------- the YouTube Data API ----------
async function api(path, params) {
  const url = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
  for (const [k, v] of Object.entries({ ...params, key: KEY })) url.searchParams.set(k, v);
  const res = await fetch(url, { signal: AbortSignal.timeout(25000) });
  if (!res.ok) {
    const why = (await res.json().catch(() => ({})))?.error?.message ?? '';
    throw new Error(`YouTube API ${path}: HTTP ${res.status} ${why}`.trim());
  }
  return res.json();
}

async function apiVideos(c) {
  const ch = await api('channels', { part: 'contentDetails', forHandle: `@${c.handle}` });
  const uploads = ch.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) throw new Error('channel not found');
  const ids = [];
  let pageToken = '';
  for (let p = 0; p < API_PAGES; p++) {
    const page = await api('playlistItems', { part: 'contentDetails', playlistId: uploads, maxResults: 50, ...(pageToken && { pageToken }) });
    ids.push(...(page.items ?? []).map((i) => i.contentDetails.videoId));
    pageToken = page.nextPageToken;
    if (!pageToken) break;
  }
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const { items = [] } = await api('videos', { part: 'contentDetails,status,snippet', id: ids.slice(i, i + 50).join(',') });
    for (const v of items) {
      if (v.status?.privacyStatus !== 'public' || v.status?.embeddable === false) continue;
      if (v.snippet?.liveBroadcastContent !== 'none') continue;
      if (v.contentDetails?.contentRating?.ytRating === 'ytAgeRestricted') continue;
      out.push({ id: v.id, title: v.snippet.title, min: isoMinutes(v.contentDetails.duration), published: String(v.snippet.publishedAt).slice(0, 10) });
    }
  }
  return out;
}

// ---------- the fallback: the public Videos tab ----------
function collect(node, out) {
  if (!node || typeof node !== 'object') return;
  if (node.lockupViewModel?.contentId) out.push(node.lockupViewModel);
  for (const k in node) collect(node[k], out);
}

async function scrapeVideos(handle, sort) {
  const res = await fetch(`https://www.youtube.com/@${handle}/videos${sort}`, { headers: HEADERS, signal: AbortSignal.timeout(25000) });
  const m = /var ytInitialData = (\{.*?\});<\/script>/s.exec(await res.text());
  if (!m) throw new Error('page had no data');
  const raw = [];
  collect(JSON.parse(m[1]), raw);
  return raw.map((v) => ({
    id: v.contentId,
    title: v.metadata?.lockupMetadataViewModel?.title?.content ?? '',
    min: minutes(JSON.stringify(v.contentImage ?? {}).match(/"thumbnailBadgeViewModel":\{"text":"([\d:]+)"/)?.[1]),
  }));
}

async function scrapeChannel(c) {
  const found = [];
  for (const sort of ['?view=0&sort=p', '']) {
    try { found.push(...await scrapeVideos(c.handle, sort)); } catch (e) { console.warn(`  @${c.handle}${sort}: ${e.message}`); }
  }
  return found;
}

/** The day each video went up, from its watch page (the Videos tab only says "3 years ago"). */
async function addScrapedDates(list) {
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < list.length) {
      const v = list[next++];
      if (v.published) continue;
      try {
        const html = await (await fetch(`https://www.youtube.com/watch?v=${v.id}`, { headers: HEADERS, signal: AbortSignal.timeout(20000) })).text();
        const day = /<meta itemprop="uploadDate" content="([0-9]{4}-[0-9]{2}-[0-9]{2})/.exec(html)?.[1];
        if (day) v.published = day;
      } catch { /* leave the date out */ }
    }
  }));
}

// ---------- run ----------
const cfg = JSON.parse(await readFile(new URL('./youtube-movies.json', import.meta.url), 'utf8'));
let saved = [];
try { saved = JSON.parse(await readFile(OUT, 'utf8')); } catch { /* first run */ }
const handles = new Set(cfg.channels.map((c) => c.name));
const byId = new Map(saved.filter((v) => handles.has(v.channel)).map((v) => [v.id, v]));
console.log(KEY ? 'Using the YouTube Data API.' : 'No YT_API_KEY: scraping the Videos tabs (this can fail on a server).');

let failed = 0;
let added = 0;
for (const c of cfg.channels) {
  let found = [];
  try { found = KEY ? await apiVideos(c) : await scrapeChannel(c); } catch (e) { failed++; console.warn(`  @${c.handle}: ${e.message}`); }
  const fresh = [];
  const seen = new Set();
  for (const v of found) {
    if (!v.title || v.min < c.minMinutes || NOT_FULL.test(v.title) || seen.has(v.id)) continue;
    seen.add(v.id);
    fresh.push({ id: v.id, title: v.title, channel: c.name, row: c.row, lang: c.lang, min: v.min, ...(v.published && { published: v.published }) });
  }
  if (!KEY) await addScrapedDates(fresh);
  let isNew = 0;
  for (const v of fresh) {
    const old = byId.get(v.id);
    if (!old) isNew++;
    byId.set(v.id, { ...old, ...v, published: v.published ?? old?.published });
  }
  added += isNew;
  console.log(`@${c.handle}: ${fresh.length} videos, ${isNew} new`);
}
if (failed === cfg.channels.length) throw new Error('Every channel failed: keeping the old list.');

// Per channel, newest first; once a channel holds PER_CHANNEL the oldest drop out.
const out = [];
for (const c of cfg.channels) {
  const mine = [...byId.values()].filter((v) => v.channel === c.name)
    .sort((a, b) => String(b.published ?? '').localeCompare(String(a.published ?? '')));
  out.push(...mine.slice(0, PER_CHANNEL));
}
if (!out.length) throw new Error('Nothing found: keeping the old list.');
console.log(`${out.filter((v) => v.published).length} of ${out.length} have a publish date.`);
await writeFile(OUT, JSON.stringify(out, null, 1) + '\n');
console.log(`Wrote ${out.length} videos (${added} new).`);
