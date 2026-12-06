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
  return { channelId, logo: logo.startsWith('https:') ? logo : '', videoId: videoId ?? null, checked: Date.now() };
}

/** Returns [{ ...entry, channelId, logo, videoId }] for accounts that are live (or were in the last 2 days). */
export async function youtubeChannels(entries) {
  let cache = {};
  try { cache = JSON.parse(await readFile(CACHE, 'utf8')); } catch { /* first run */ }
  const out = [];
  const stats = { live: 0, offline: 0, cached: 0, failed: 0 };
  await Promise.all(entries.map(async (e) => {
    try {
      const r = await lookup(e.handle);
      cache[e.handle] = { ...cache[e.handle], ...r, ...(r.videoId ? { lastLive: Date.now() } : {}) };
      if (r.videoId) { stats.live++; out.push({ ...e, ...r }); } else stats.offline++;
    } catch {
      const c = cache[e.handle];
      if (c?.lastLive && Date.now() - c.lastLive < 2 * 86400e3) { stats.cached++; out.push({ ...e, ...c }); } else stats.failed++;
    }
  }));
  await mkdir(new URL('./', CACHE), { recursive: true });
  await writeFile(CACHE, JSON.stringify(cache));
  out.sort((a, b) => entries.indexOf(entries.find((x) => x.handle === a.handle)) - entries.indexOf(entries.find((x) => x.handle === b.handle)));
  return { channels: out, stats };
}
