// TV guide: what's on now and next, from the free XMLTV files at epgshare01.online.
// The guide is split into small shards so the page loads only the shard for the channel playing.

import { createGunzip } from 'node:zlib';
import { Readable } from 'node:stream';

const SOURCE = 'https://epgshare01.online/epgshare01/epg_ripper_';
// Files whose channels overlap with Torongo's list. Ids ending in a country code (.in, .us) must match that country.
const FILES = ['IN1', 'IN4', 'US2', 'UK1', 'PLEX1', 'SG1', 'AE1'];
export const SHARDS = 64;
const WINDOW_BEFORE_H = 1;
const WINDOW_AFTER_H = 36;

export const norm = (s) => s.toLowerCase()
  .normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/\(.*?\)|\[.*?\]/g, '')
  .replace(/&amp;/g, '&').replace(/&/g, 'and')
  .replace(/\b(tv|television|channel|hd|sd|uhd|4k|fhd|live)\b/g, '')
  .replace(/[^a-z0-9]/g, '');

export function shardOf(id) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % SHARDS;
}

const unescape = (s) => s.replace(/<!\[CDATA\[(.*?)\]\]>/gs, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&').trim();

// XMLTV time: 20261207013000 +0000
function parseTime(s) {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-]\d{4})?/.exec(s);
  if (!m) return NaN;
  const [, y, mo, d, h, mi, se = '00', tz = '+0000'] = m;
  const off = (tz[0] === '-' ? -1 : 1) * (parseInt(tz.slice(1, 3), 10) * 60 + parseInt(tz.slice(3), 10));
  return Date.UTC(+y, +mo - 1, +d, +h, +mi, +se) - off * 60000;
}

/** Streams one gzipped XMLTV file, calling onChannel / onProgramme for each element. */
async function readFile(name, onChannel, onProgramme) {
  const res = await fetch(`${SOURCE}${name}.xml.gz`, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = Readable.fromWeb(res.body).pipe(createGunzip());
  text.setEncoding('utf8');
  let buf = '';
  for await (const chunk of text) {
    buf += chunk;
    let cut = 0;
    const re = /<channel id="([^"]+)">([\s\S]*?)<\/channel>|<programme([^>]*)>([\s\S]*?)<\/programme>/g;
    let m;
    while ((m = re.exec(buf))) {
      cut = re.lastIndex;
      if (m[1]) {
        const names = [...m[2].matchAll(/<display-name[^>]*>([\s\S]*?)<\/display-name>/g)].map((x) => unescape(x[1]));
        onChannel(unescape(m[1]), names);
      } else {
        const attrs = m[3];
        const ch = /channel="([^"]+)"/.exec(attrs)?.[1];
        const start = parseTime(/start="([^"]+)"/.exec(attrs)?.[1] ?? '');
        const stop = parseTime(/stop="([^"]+)"/.exec(attrs)?.[1] ?? '');
        const title = /<title[^>]*>([\s\S]*?)<\/title>/.exec(m[4])?.[1];
        if (ch && title && start < stop) onProgramme(unescape(ch), start, stop, unescape(title));
      }
    }
    buf = buf.slice(cut);
  }
}

/**
 * Matches guide channels to Torongo's channels by name (and country when the guide id carries one).
 * Returns shards: shard index -> { channelId: [[startMinute, endMinute, title], ...] } with times in
 * minutes since the Unix epoch (UTC).
 */
export async function buildGuide(list) {
  const now = Date.now();
  const from = now - WINDOW_BEFORE_H * 3600e3;
  const to = now + WINDOW_AFTER_H * 3600e3;

  // name|country -> our channel ids, and name -> ids for guides without a country
  const byNameCountry = new Map();
  const byName = new Map();
  for (const c of list) {
    for (const n of new Set([c.name, ...(c.altNames ?? [])].map(norm))) {
      if (!n) continue;
      const k = `${n}|${c.country.toLowerCase()}`;
      if (!byNameCountry.has(k)) byNameCountry.set(k, c.id);
      if (!byName.has(n)) byName.set(n, new Set());
      byName.get(n).add(c.id);
    }
  }

  const guide = new Map(); // our id -> programmes
  const stats = {};
  for (const file of FILES) {
    const link = new Map(); // guide channel id -> our id
    let progs = 0;
    try {
      await readFile(file, (gid, names) => {
        if (link.has(gid)) return;
        const cc = /\.([a-z]{2})$/i.exec(gid)?.[1]?.toLowerCase();
        for (const n of names.map(norm)) {
          if (!n) continue;
          const hit = cc ? byNameCountry.get(`${n}|${cc}`) : undefined;
          const loose = byName.get(n);
          const id = cc ? hit : (loose?.size === 1 ? [...loose][0] : undefined);
          if (id && !guide.has(id)) { link.set(gid, id); guide.set(id, []); return; }
        }
      }, (gid, start, stop, title) => {
        const id = link.get(gid);
        if (!id || stop < from || start > to) return;
        guide.get(id).push([Math.round(start / 60000), Math.round(stop / 60000), title.slice(0, 64)]);
        progs++;
      });
      stats[file] = `${link.size} channels, ${progs} programmes`;
    } catch (e) {
      stats[file] = `failed: ${e.message}`;
    }
  }

  const shards = Array.from({ length: SHARDS }, () => ({}));
  let count = 0;
  for (const [id, ps] of guide) {
    if (!ps.length) continue;
    ps.sort((a, b) => a[0] - b[0]);
    const clean = ps.filter((p, i) => i === 0 || p[0] >= ps[i - 1][0] + 1); // drop duplicate slots
    shards[shardOf(id)][id] = clean;
    count++;
  }
  return { shards, count, stats };
}
