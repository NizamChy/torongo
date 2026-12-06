// Live channels from official broadcaster accounts on YouTube (scripts/youtube.json).
// For each account we look up its channel id and logo, and the video id of its live stream right now.
// Results are cached so a run where YouTube refuses the lookup still keeps yesterday's channels.

import { readFile, writeFile, mkdir } from 'node:fs/promises';

const CACHE = new URL('../../node_modules/.cache/torongo-youtube.json', import.meta.url);
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36', 'Accept-Language': 'en' };

async function page(url) {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function lookup(handle) {
  const home = await page(`https://www.youtube.com/@${handle}`);
  const channelId = /<meta itemprop="identifier" content="(UC[\w-]{22})"/.exec(home)?.[1]
    ?? /"externalId":"(UC[\w-]{22})"/.exec(home)?.[1];
  const logo = /<meta property="og:image" content="([^"]+)"/.exec(home)?.[1] ?? '';
  if (!channelId) throw new Error('no channel id');
  const live = await page(`https://www.youtube.com/@${handle}/live`);
  const isLive = live.includes('"isLiveNow":true');
  const videoId = isLive ? /<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/.exec(live)?.[1] : undefined;
  const hint = isLive ? '' : `${live.length}b, canonical ${/<link rel="canonical" href="([^"]+)"/.exec(live)?.[1] ?? 'none'}`;
  return { channelId, logo: logo.startsWith('https:') ? logo : '', videoId: videoId ?? null, checked: Date.now(), hint };
}

/**
 * Returns [{ ...entry, channelId, logo, videoId, live }] for every account whose channel id is known.
 * The page embeds YouTube's live player by channel id, which needs no video id and shows YouTube's own
 * "offline" notice when nothing is on. Live detection only orders the list: from datacenter IPs YouTube
 * often serves the /live page without the live marker, so a missing marker can't prove a channel is off.
 */
export async function youtubeChannels(entries) {
  let cache = {};
  try { cache = JSON.parse(await readFile(CACHE, 'utf8')); } catch { /* first run */ }
  const out = [];
  const stats = { live: 0, unconfirmed: 0, cached: 0, failed: 0 };
  let hinted = false;
  await Promise.all(entries.map(async (e) => {
    try {
      const r = await lookup(e.handle);
      cache[e.handle] = { ...cache[e.handle], ...r, ...(r.videoId ? { lastLive: Date.now() } : {}) };
      if (r.videoId) stats.live++;
      else { stats.unconfirmed++; if (!hinted) { hinted = true; console.log(`  YouTube @${e.handle} /live: ${r.hint}`); } }
      out.push({ ...e, ...r, live: !!r.videoId });
    } catch {
      const c = cache[e.handle];
      if (c?.channelId) { stats.cached++; out.push({ ...e, ...c, live: false }); } else stats.failed++;
    }
  }));
  await mkdir(new URL('./', CACHE), { recursive: true });
  await writeFile(CACHE, JSON.stringify(cache));
  const order = (x) => entries.findIndex((y) => y.handle === x.handle);
  out.sort((a, b) => (b.live - a.live) || (order(a) - order(b)));
  return { channels: out, stats };
}
