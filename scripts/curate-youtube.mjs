// Refreshes scripts/youtube-videos.json: the long videos (full movies, drama serials) on the official
// channels listed in scripts/youtube-movies.json. Run it now and then, and commit the result:
//
//   npm run curate:youtube
//
// It reads each channel's public Videos tab (most popular, then newest). It is a manual step on purpose:
// YouTube serves unreliable pages to GitHub's servers, so the daily build only checks that each saved
// video can still be embedded and doesn't depend on this scrape.

import { readFile, writeFile } from 'node:fs/promises';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36',
  'Accept-Language': 'en', Cookie: 'CONSENT=YES+1; SOCS=CAI',
};
const PER_CHANNEL = 36;

const minutes = (s) => {
  const p = String(s || '').split(':').map(Number);
  if (!p.length || p.some(Number.isNaN)) return 0;
  return p.length === 3 ? p[0] * 60 + p[1] : p.length === 2 ? p[0] : 0;
};

function collect(node, out) {
  if (!node || typeof node !== 'object') return;
  if (node.lockupViewModel?.contentId) out.push(node.lockupViewModel);
  for (const k in node) collect(node[k], out);
}

async function videos(handle, sort) {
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

const cfg = JSON.parse(await readFile(new URL('./youtube-movies.json', import.meta.url), 'utf8'));
const out = [];
for (const c of cfg.channels) {
  const seen = new Set();
  const picked = [];
  for (const sort of ['?view=0&sort=p', '']) {
    try {
      for (const v of await videos(c.handle, sort)) {
        if (!v.title || v.min < c.minMinutes || seen.has(v.id)) continue;
        seen.add(v.id);
        picked.push({ id: v.id, title: v.title, channel: c.name, row: c.row, lang: c.lang, min: v.min });
      }
    } catch (e) { console.warn(`  @${c.handle}${sort}: ${e.message}`); }
  }
  console.log(`@${c.handle}: ${picked.length} videos`);
  out.push(...picked.slice(0, PER_CHANNEL));
}
if (!out.length) throw new Error('Nothing found: keeping the old list.');
await writeFile(new URL('./youtube-videos.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(`Wrote ${out.length} videos.`);
