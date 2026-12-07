// Builds the channel data Torongo serves: public/data/meta.json + public/data/channels.json
//
//   node scripts/build-data.mjs            fetch iptv-org, health-check every stream, write data
//   node scripts/build-data.mjs --no-check reuse the last check results (fast, for local work)
//
// Output tuple per channel (keeps the JSON small):
//   [num, id, name, country, categoryIndexes[], logo, streams[], quality, flags]
//   flags: 1 = geo-blocked somewhere, 2 = not on air 24/7, 4 = plays from YouTube, 8 = has a TV guide
//   streams: HLS playlist URLs, or "yt:<channelId>" for a broadcaster's live stream on YouTube
//
// Also writes: public/data/map.json (world map) and public/data/guide/<shard>.json (what's on now and next).
// The full list is ordered most popular first; channel numbers stay in country, then name, order.

import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { youtubeChannels } from './lib/youtube.mjs';
import { popularity } from './lib/popularity.mjs';
import { buildGuide, norm, shardOf, SHARDS } from './lib/epg.mjs';
import { buildMap } from './lib/map.mjs';

const API = 'https://iptv-org.github.io/api';
const OUT = new URL('../public/data/', import.meta.url);
const ORIGIN = 'https://nizamchy.github.io';
const CHECK = !process.argv.includes('--no-check');
const CONCURRENCY = 48;
const TIMEOUT_MS = 12000;

const exclude = JSON.parse(await readFile(new URL('./exclude.json', import.meta.url), 'utf8'));
const ownerRe = new RegExp(exclude.owners.map(escapeRe).join('|'), 'i');
const nameRe = new RegExp(exclude.names.join('|'), 'i');

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

async function get(name) {
  const res = await fetch(`${API}/${name}.json`);
  if (!res.ok) throw new Error(`${name}.json: HTTP ${res.status}`);
  return res.json();
}

console.log('Fetching iptv-org data…');
const [channels, streams, feeds, logos, countries, categories, blocklist] = await Promise.all(
  ['channels', 'streams', 'feeds', 'logos', 'countries', 'categories', 'blocklist'].map(get),
);

const channelById = new Map(channels.map((c) => [c.id, c]));
const blocked = new Set(blocklist.map((b) => b.channel));
const mainFeed = new Map(feeds.filter((f) => f.is_main).map((f) => [f.channel, f]));

const logoByChannel = new Map();
for (const l of logos) {
  if (l.feed || !l.in_use || logoByChannel.has(l.channel)) continue;
  if (!l.url.startsWith('https:')) continue;
  logoByChannel.set(l.channel, l.url);
}

const qualityRank = (q) => parseInt(q || '0', 10) || 0;

// 1. Static filter: what a browser on an https page can play, minus paid / nsfw / closed channels.
const candidates = new Map(); // channelId -> stream[]
const dropped = { noChannel: 0, http: 0, headers: 0, nsfw: 0, closed: 0, blocklist: 0, paid: 0 };
for (const s of streams) {
  const c = s.channel && channelById.get(s.channel);
  if (!c) { dropped.noChannel++; continue; }
  if (!s.url.startsWith('https:')) { dropped.http++; continue; }
  if (s.user_agent || s.referrer) { dropped.headers++; continue; }
  if (c.is_nsfw || c.categories.includes('xxx')) { dropped.nsfw++; continue; }
  if (c.closed || c.replaced_by) { dropped.closed++; continue; }
  if (blocked.has(c.id)) { dropped.blocklist++; continue; }
  if (nameRe.test(c.name) || c.owners.some((o) => ownerRe.test(o))) { dropped.paid++; continue; }
  if (!candidates.has(c.id)) candidates.set(c.id, []);
  candidates.get(c.id).push(s);
}
const allStreams = [...candidates.values()].flat();
console.log(`Candidates: ${candidates.size} channels, ${allStreams.length} streams. Dropped:`, dropped);

// 2. Health check: the playlist must load, be HLS, stay on https and allow cross-origin playback.
async function check(s) {
  try {
    const res = await fetch(s.url, {
      headers: { Origin: ORIGIN, 'User-Agent': 'Mozilla/5.0 (Torongo stream check)' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'follow',
    });
    const acao = res.headers.get('access-control-allow-origin');
    const cors = acao === '*' || acao === ORIGIN;
    if ((res.status === 403 || res.status === 451) && s.labels.includes('Geo-blocked')) {
      res.body?.cancel();
      return 'geo';
    }
    if (!res.ok || !cors || !res.url.startsWith('https:')) { res.body?.cancel(); return 'dead'; }
    const text = (await res.text()).slice(0, 20000);
    if (!text.includes('#EXTM3U')) return 'dead';
    if (/^http:\/\//m.test(text)) return 'dead'; // variants on plain http get blocked as mixed content
    return 'ok';
  } catch {
    return 'dead';
  }
}

const CACHE = new URL('../node_modules/.cache/torongo-status.json', import.meta.url);
const status = new Map();
if (!CHECK) {
  try {
    const saved = JSON.parse(await readFile(CACHE, 'utf8'));
    for (const s of allStreams) if (saved[s.url]) status.set(s, saved[s.url]);
    console.log(`Reusing ${status.size} saved check results.`);
  } catch { console.log('No saved check results: keeping every stream.'); }
}
if (CHECK) {
  console.log(`Checking ${allStreams.length} streams (${CONCURRENCY} at a time)…`);
  let i = 0, done = 0;
  const started = Date.now();
  async function worker() {
    while (i < allStreams.length) {
      const s = allStreams[i++];
      status.set(s, await check(s));
      if (++done % 1000 === 0) console.log(`  ${done}/${allStreams.length} (${Math.round((Date.now() - started) / 1000)}s)`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const tally = {};
  for (const v of status.values()) tally[v] = (tally[v] || 0) + 1;
  console.log('Check result:', tally);
  await mkdir(new URL('./', CACHE), { recursive: true });
  await writeFile(CACHE, JSON.stringify(Object.fromEntries([...status].map(([st, v]) => [st.url, v]))));
}

// 3. Assemble channels.
const catIds = categories.map((c) => c.id).filter((id) => id !== 'xxx');
const catIndex = new Map(catIds.map((id, i) => [id, i]));
const list = [];
for (const [id, ss] of candidates) {
  const live = ss.filter((s) => status.get(s) !== 'dead');
  if (!live.length) continue;
  live.sort((a, b) => (status.get(a) === 'geo') - (status.get(b) === 'geo') || qualityRank(b.quality) - qualityRank(a.quality));
  const c = channelById.get(id);
  const best = live[0];
  let flags = 0;
  if (live.every((s) => s.labels.includes('Geo-blocked') || status.get(s) === 'geo')) flags |= 1;
  if (live.every((s) => s.labels.includes('Not 24/7'))) flags |= 2;
  list.push({
    id,
    name: c.name,
    altNames: c.alt_names ?? [],
    website: c.website ?? '',
    country: c.country,
    cats: c.categories.filter((k) => catIndex.has(k)),
    langs: mainFeed.get(id)?.languages ?? [],
    logo: logoByChannel.get(id) ?? '',
    urls: [...new Set(live.map((s) => s.url))].slice(0, 3),
    quality: best.quality ?? '',
    flags,
  });
}

// 3b. Official live streams on YouTube: a fallback for channels we already have, or a channel of their own.
const ytEntries = JSON.parse(await readFile(new URL('./youtube.json', import.meta.url), 'utf8')).channels;
const yt = await youtubeChannels(ytEntries);
console.log('YouTube:', yt.stats);
for (const y of yt.channels) {
  const key = norm(y.name);
  const same = list.find((c) => c.country === y.country && [c.name, ...c.altNames].some((n) => norm(n) === key));
  const url = `yt:${y.channelId}`; // the channel's live embed follows it when a stream restarts with a new video id
  if (same) { same.urls.push(url); same.ytLive = true; same.ytOn = y.live; continue; }
  list.push({
    id: `YT.${y.handle}`, name: y.name, altNames: [], website: '', country: y.country,
    cats: y.cats.filter((k) => catIndex.has(k)), langs: [], logo: y.logo, urls: [url], quality: '', flags: 4, ytLive: true, ytOn: y.live,
  });
}

list.sort((a, b) => a.country.localeCompare(b.country) || a.name.localeCompare(b.name));
list.forEach((c, i) => (c.num = i + 1));

// 3c. Popularity, to put the channels people know first.
const pop = await popularity(list);
console.log(`Popularity: scores for ${pop.size} channels`);
for (const c of list) c.pop = pop.get(c.id) ?? 0;
const rank = (c) => c.pop * 10 + (c.ytOn ? 25 : 0) + (c.ytLive ? 5 : 0) + (c.logo ? 3 : 0) + Math.min(qualityRank(c.quality), 1080) / 540
  - (c.flags & 1 ? 8 : 0) - (c.flags & 2 ? 4 : 0);
list.sort((a, b) => rank(b) - rank(a) || a.num - b.num);

// 3d. TV guide.
const guide = await buildGuide(list);
console.log(`Guide: ${guide.count} channels`, guide.stats);
for (const c of list) if (guide.shards[shardOf(c.id)][c.id]) c.flags |= 8;

const tuple = (c) => [c.num, c.id, c.name, c.country, c.cats.map((k) => catIndex.get(k)), c.logo, c.urls, c.quality, c.flags];

// 4. Featured rows: Bollywood, then Hollywood, then Bangladesh.
const has = (c, ks) => c.cats.some((k) => ks.includes(k));
const score = (c, preferred) =>
  (has(c, preferred) ? 1000 : 0) + (c.logo ? 200 : 0) + qualityRank(c.quality) / 10 - (c.flags & 1 ? 300 : 0) - (c.flags & 2 ? 100 : 0)
  + c.pop * 15 + (c.ytOn ? 150 : c.ytLive ? 60 : 0);
function row(id, title, subtitle, filter, preferred, limit, bonus = () => 0) {
  const s = (c) => score(c, preferred) + bonus(c);
  const picked = list.filter(filter).sort((a, b) => s(b) - s(a)).slice(0, limit);
  return { id, title, subtitle, channels: picked.map(tuple) };
}
const ENT = ['entertainment', 'movies', 'music', 'comedy', 'series', 'family'];
// The page opens on the first channel of the first row, so this row is the front door: cartoons in a language
// most visitors follow, in good quality, never geo-locked. The named ones win when they are on air.
const CARTOON_FIRST = ['KartoonChannel.us', 'TinyPop.uk', 'MrBeanAnimated.uk', 'MoonbugKids.uk', 'EpicKids.in'];
const featured = [
  row('cartoons', 'Cartoons and animation', 'Kids and family favourites, in HD',
    (c) => has(c, ['animation', 'kids']) && c.langs.some((l) => ['eng', 'hin', 'ben'].includes(l))
      && qualityRank(c.quality) >= 720 && !(c.flags & 1) && !(c.flags & 2),
    ['animation', 'kids'], 30, (c) => (CARTOON_FIRST.includes(c.id) ? 5000 - CARTOON_FIRST.indexOf(c.id) * 100 : 0) + (qualityRank(c.quality) >= 1080 ? 400 : 0)),
  row('bollywood', 'Bollywood', 'Hindi movies, music and shows',
    (c) => c.country === 'IN' && c.langs.includes('hin') && has(c, ENT), ['movies', 'entertainment'], 40),
  row('hollywood', 'Hollywood', 'American movies and series',
    (c) => c.country === 'US' && c.langs.includes('eng') && has(c, ['movies', 'series', 'entertainment', 'classic']), ['movies'], 40),
  row('bangladesh', 'Bangladesh', 'Bangla entertainment, music and more',
    (c) => c.country === 'BD' && !(c.ytLive && has(c, ['news'])), ['entertainment', 'music', 'general'], 40),
  row('bangla-news', 'Bangla news, live', 'Bangladesh and West Bengal news channels, around the clock',
    (c) => has(c, ['news']) && (c.country === 'BD' || (c.ytLive && /bangla/i.test(c.name))), ['news'], 30, (c) => (c.country === 'BD' ? 500 : 0)),
];

// 5. Write.
const countryCount = {};
for (const c of list) countryCount[c.country] = (countryCount[c.country] || 0) + 1;
const catCount = {};
for (const c of list) for (const k of c.cats) catCount[k] = (catCount[k] || 0) + 1;

// Timezone -> most common country, so the page can open on the viewer's own country.
const tzVotes = {};
for (const f of feeds) {
  const c = channelById.get(f.channel)?.country;
  if (!c || !countryCount[c]) continue;
  for (const tz of f.timezones) (tzVotes[tz] ??= {})[c] = (tzVotes[tz][c] || 0) + 1;
}
const tz = Object.fromEntries(Object.entries(tzVotes).map(([z, v]) => [z, Object.entries(v).sort((a, b) => b[1] - a[1])[0][0]]));

const meta = {
  updated: new Date().toISOString(),
  checked: CHECK || status.size > 0,
  total: list.length,
  categories: catIds.map((id) => ({ id, name: categories.find((c) => c.id === id).name, count: catCount[id] || 0 })),
  countries: countries
    .filter((c) => countryCount[c.code])
    .map((c) => ({ code: c.code, name: c.name, flag: c.flag, count: countryCount[c.code] }))
    .sort((a, b) => a.name.localeCompare(b.name)),
  featured,
  tz,
  guideShards: SHARDS,
};

await mkdir(OUT, { recursive: true });
await writeFile(new URL('meta.json', OUT), JSON.stringify(meta));
await writeFile(new URL('channels.json', OUT), JSON.stringify(list.map(tuple)));
await writeFile(new URL('map.json', OUT), JSON.stringify(await buildMap(Object.keys(countryCount))));
await mkdir(new URL('guide/', OUT), { recursive: true });
await Promise.all(guide.shards.map((sh, i) => writeFile(new URL(`guide/${i}.json`, OUT), JSON.stringify(sh))));
console.log(`Wrote ${list.length} channels. Featured: ${featured.map((r) => `${r.title} ${r.channels.length}`).join(', ')}`);
