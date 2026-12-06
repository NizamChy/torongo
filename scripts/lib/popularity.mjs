// A rough popularity score per channel: how many Wikipedia languages have an article about it
// (Wikidata "sitelinks"). Matched by official website, or by name and country.
// Cached, so a run where Wikidata is slow keeps the last scores.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { norm } from './epg.mjs';

const CACHE = new URL('../../node_modules/.cache/torongo-wikidata.json', import.meta.url);
const ENDPOINT = 'https://query.wikidata.org/sparql';
const UA = 'TorongoDataBuild/1.0 (https://github.com/NizamChy/torongo)';

const QUERIES = {
  // television channels (and their subclasses) with an official website
  site: 'SELECT ?site ?links WHERE { ?item wdt:P31/wdt:P279* wd:Q2001305; wdt:P856 ?site; wikibase:sitelinks ?links. }',
  // television channels by English name and country
  channel: 'SELECT ?label ?cc ?links WHERE { ?item wdt:P31/wdt:P279* wd:Q2001305; wikibase:sitelinks ?links. FILTER(?links > 1) ?item rdfs:label ?label. FILTER(LANG(?label) = "en") OPTIONAL { ?item wdt:P17/wdt:P297 ?cc } }',
  // television stations by English name and country
  station: 'SELECT ?label ?cc ?links WHERE { ?item wdt:P31 wd:Q1616075; wikibase:sitelinks ?links. FILTER(?links > 1) ?item rdfs:label ?label. FILTER(LANG(?label) = "en") OPTIONAL { ?item wdt:P17/wdt:P297 ?cc } }',
};

async function sparql(q) {
  const res = await fetch(`${ENDPOINT}?query=${encodeURIComponent(q)}`, {
    headers: { Accept: 'application/sparql-results+json', 'User-Agent': UA },
    signal: AbortSignal.timeout(90000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()).results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])));
}

const domain = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return null; } };

async function load() {
  let cache = {};
  try { cache = JSON.parse(await readFile(CACHE, 'utf8')); } catch { /* first run */ }
  for (const [k, q] of Object.entries(QUERIES)) {
    try { cache[k] = await sparql(q).catch(() => sparql(q)); } catch (e) { console.log(`  Wikidata ${k}: ${e.message}${cache[k] ? ' (using last result)' : ''}`); }
  }
  await mkdir(new URL('./', CACHE), { recursive: true });
  await writeFile(CACHE, JSON.stringify(cache));
  return cache;
}

/** Returns Map(channelId -> score). `list` items need id, name, altNames, country, website. */
export async function popularity(list) {
  const data = await load();
  const bySite = new Map();
  for (const r of data.site ?? []) {
    const d = domain(r.site);
    if (d) bySite.set(d, Math.max(bySite.get(d) ?? 0, +r.links));
  }
  const byName = new Map();
  for (const r of [...(data.channel ?? []), ...(data.station ?? [])]) {
    const cc = r.cc === 'GB' ? 'UK' : r.cc ?? ''; // iptv-org writes the United Kingdom as UK
    const k = `${norm(r.label)}|${cc}`;
    byName.set(k, Math.max(byName.get(k) ?? 0, +r.links));
  }
  // Several channels can share one website (a network's sub-channels): split the site's score among them.
  const siteUsers = new Map();
  for (const c of list) { const d = domain(c.website); if (d) siteUsers.set(d, (siteUsers.get(d) ?? 0) + 1); }

  const scores = new Map();
  for (const c of list) {
    const d = domain(c.website);
    let s = d && bySite.has(d) ? bySite.get(d) / siteUsers.get(d) : 0;
    for (const n of [c.name, ...(c.altNames ?? [])]) {
      s = Math.max(s, byName.get(`${norm(n)}|${c.country}`) ?? 0);
    }
    if (s) scores.set(c.id, Math.round(s * 10) / 10);
  }
  return scores;
}
