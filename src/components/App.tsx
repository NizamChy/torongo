import { useEffect, useMemo, useRef, useState, useCallback } from 'preact/hooks';
import type Hls from 'hls.js/light';

// ---------- data ----------
type Tuple = [number, string, string, string, number[], string, string[], string, number];
interface Channel {
  num: number; id: string; name: string; country: string; cats: string[];
  logo: string; urls: string[]; quality: string; geo: boolean; part: boolean;
}
interface Meta {
  updated: string; total: number;
  categories: { id: string; name: string; count: number }[];
  countries: { code: string; name: string; flag: string; count: number }[];
  featured: { id: string; title: string; subtitle: string; channels: Tuple[] }[];
  tz?: Record<string, string>;
}
interface Lineup { label: string; channels: Channel[] }

const PAGE = 60;
const BROWSE_CATS = ['entertainment', 'movies', 'music', 'kids', 'news', 'sports', 'documentary', 'comedy', 'series', 'animation', 'religious', 'cooking', 'travel', 'classic'];

function decode(t: Tuple, catIds: string[]): Channel {
  const [num, id, name, country, cats, logo, urls, quality, flags] = t;
  return { num, id, name, country, cats: cats.map((i) => catIds[i]), logo, urls, quality, geo: !!(flags & 1), part: !!(flags & 2) };
}
const pad = (n: number) => String(n).padStart(4, '0');

// ---------- player ----------
type PlayState = 'idle' | 'tuning' | 'playing' | 'failed';

function usePlayer(video: { current: HTMLVideoElement | null }, onFail: () => void) {
  const hls = useRef<Hls | null>(null);
  const token = useRef(0);
  const [state, setState] = useState<PlayState>('idle');

  const stop = () => { hls.current?.destroy(); hls.current = null; };

  const play = useCallback(async (ch: Channel) => {
    const my = ++token.current;
    const v = video.current!;
    setState('tuning');
    stop();
    for (const url of ch.urls) {
      if (my !== token.current) return;
      const ok = await new Promise<boolean>(async (resolve) => {
        const timer = setTimeout(() => resolve(false), 15000);
        const done = (r: boolean) => { clearTimeout(timer); resolve(r); };
        if (v.canPlayType('application/vnd.apple.mpegurl') && !(window as any).MediaSource) {
          v.src = url;
          v.onloadeddata = () => done(true);
          v.onerror = () => done(false);
          v.play().catch(() => {});
          return;
        }
        const { default: H } = await import('hls.js/light');
        if (my !== token.current) return done(false);
        const h = new H({ maxBufferLength: 20, lowLatencyMode: false, capLevelToPlayerSize: false, startLevel: -1 });
        hls.current = h;
        h.on(H.Events.MANIFEST_PARSED, () => {
          h.nextLevel = h.levels.length - 1; // jump straight to the best quality the stream offers
          v.play().catch(() => {});
        });
        h.on(H.Events.FRAG_BUFFERED, () => done(true));
        h.on(H.Events.ERROR, (_e, d) => { if (d.fatal) { h.destroy(); if (hls.current === h) hls.current = null; done(false); } });
        h.loadSource(url);
        h.attachMedia(v);
      });
      if (my !== token.current) return;
      if (ok) { setState('playing'); return; }
    }
    setState('failed');
    onFail();
  }, [onFail]);

  useEffect(() => stop, []);
  return { state, play };
}

// ---------- UI ----------
function Logo({ ch }: { ch: Channel }) {
  const [broken, setBroken] = useState(false);
  if (!ch.logo || broken) return <span class="logo-fallback" aria-hidden="true">{ch.name.slice(0, 2)}</span>;
  return <img src={ch.logo} alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onError={() => setBroken(true)} />;
}

function Tile({ ch, flag, active, onPick }: { ch: Channel; flag: string; active: boolean; onPick: () => void }) {
  return (
    <button class={`tile${active ? ' is-on' : ''}`} onClick={onPick} aria-current={active ? 'true' : undefined}>
      <span class="plate"><Logo ch={ch} /></span>
      <span class="tile-name">{ch.name}</span>
      <span class="tile-meta">
        <span class="num">{pad(ch.num)}</span>
        <span title={ch.country}>{flag}</span>
        {ch.quality && <span>{ch.quality}</span>}
        {ch.geo && <span class="tag" title="May only play in its home country">Region locked</span>}
      </span>
    </button>
  );
}

export default function App({ base }: { base: string }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [all, setAll] = useState<Channel[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [current, setCurrent] = useState<Channel | null>(null);
  const [lineup, setLineup] = useState<Lineup | null>(null);
  const [muted, setMuted] = useState(true);
  const [osd, setOsd] = useState(0);
  const [digits, setDigits] = useState('');
  const [query, setQuery] = useState('');
  const [country, setCountry] = useState('');
  const [cat, setCat] = useState('');
  const [shown, setShown] = useState(PAGE);
  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const autoTries = useRef(0);
  const userTuned = useRef(false);

  const flags = useMemo(() => Object.fromEntries((meta?.countries ?? []).map((c) => [c.code, c.flag])), [meta]);
  const countryName = useMemo(() => Object.fromEntries((meta?.countries ?? []).map((c) => [c.code, c.name])), [meta]);
  const catIds = useMemo(() => (meta?.categories ?? []).map((c) => c.id), [meta]);
  const rows = useMemo(() => meta?.featured.map((r) => ({ ...r, list: r.channels.map((t) => decode(t, catIds)) })) ?? [], [meta, catIds]);

  // Load the small file first (featured rows), then the full lineup in the background.
  useEffect(() => {
    fetch(`${base}data/meta.json`).then((r) => r.json()).then((m: Meta) => {
      const home = m.tz?.[Intl.DateTimeFormat().resolvedOptions().timeZone];
      if (home && m.countries.some((c) => c.code === home)) setCountry(home);
      setMeta(m);
    }).catch(() => setLoadError(true));
  }, []);
  useEffect(() => {
    if (!meta) return;
    fetch(`${base}data/channels.json`).then((r) => r.json()).then((ts: Tuple[]) => setAll(ts.map((t) => decode(t, catIds)))).catch(() => setLoadError(true));
  }, [meta]);

  const tune = useCallback((ch: Channel, from: Lineup) => {
    setCurrent(ch);
    setLineup(from);
    setOsd((n) => n + 1);
    history.replaceState(null, '', `#${ch.id}`);
  }, []);

  const step = useCallback((dir: 1 | -1) => {
    if (!current || !lineup) return;
    const list = lineup.channels;
    const i = list.findIndex((c) => c.id === current.id);
    tune(list[(i + dir + list.length) % list.length], lineup);
  }, [current, lineup, tune]);

  // While the page tunes in on its own, skip silently past channels that are off air.
  const onFail = useCallback(() => {
    if (!userTuned.current && autoTries.current++ < 6) step(1);
  }, [step]);
  const { state, play } = usePlayer(video, onFail);

  useEffect(() => { if (current) play(current); }, [current]);

  // First tune: a shared link (#channel-id) or the top of the Bollywood row.
  useEffect(() => {
    if (!rows.length || current) return;
    const id = decodeURIComponent(location.hash.slice(1));
    for (const r of rows) {
      const hit = id && r.list.find((c) => c.id === id);
      if (hit) return tune(hit, { label: r.title, channels: r.list });
    }
    if (id && all) {
      const hit = all.find((c) => c.id === id);
      if (hit) return tune(hit, { label: 'All channels', channels: all });
    }
    if (id && !all) return; // wait for the full list
    const first = rows.find((r) => r.list.length);
    if (first) tune(first.list[0], { label: first.title, channels: first.list });
  }, [rows, all]);

  useEffect(() => { if (video.current) video.current.muted = muted; }, [muted]);

  const pick = (ch: Channel, from: Lineup) => {
    userTuned.current = true;
    setMuted(false);
    tune(ch, from);
    stage.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };

  // Remote control: arrows zap, digits jump to a channel number, M mutes, F goes full screen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); userTuned.current = true; step(-1); }
      else if (e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); userTuned.current = true; step(1); }
      else if (e.key === 'm' || e.key === 'M') setMuted((m) => !m);
      else if (e.key === 'f' || e.key === 'F') { stage.current?.requestFullscreen?.(); }
      else if (/^\d$/.test(e.key)) setDigits((d) => (d + e.key).slice(-4));
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [step]);

  useEffect(() => {
    if (!digits) return;
    const t = setTimeout(() => {
      const n = parseInt(digits, 10);
      const hit = all?.find((c) => c.num === n);
      if (hit) { userTuned.current = true; tune(hit, { label: 'All channels', channels: all! }); }
      setDigits('');
    }, 1300);
    return () => clearTimeout(t);
  }, [digits, all]);

  // Browse filters
  const filtered = useMemo(() => {
    if (!all) return [];
    const q = query.trim().toLowerCase();
    return all.filter((c) =>
      (!country || c.country === country) &&
      (!cat || c.cats.includes(cat)) &&
      (!q || c.name.toLowerCase().includes(q) || (countryName[c.country] ?? '').toLowerCase().includes(q)));
  }, [all, query, country, cat, countryName]);
  useEffect(() => setShown(PAGE), [query, country, cat]);
  const browseLabel = [query && `“${query.trim()}”`, country && countryName[country], cat && meta?.categories.find((c) => c.id === cat)?.name].filter(Boolean).join(', ') || 'All channels';
  const browseLineup: Lineup = { label: browseLabel, channels: filtered };
  const clearFilters = () => { setQuery(''); setCountry(''); setCat(''); };

  if (loadError && !meta) {
    return <main class="fatal"><h1>Torongo</h1><p>The channel list didn't load. Check your connection, then reload the page.</p><button class="btn" onClick={() => location.reload()}>Reload</button></main>;
  }

  return (
    <>
      <header class="top">
        <a class="brand" href={base} aria-label="Torongo home">
          <svg viewBox="0 0 64 32" aria-hidden="true"><path d="M2 18c6 0 6-12 12-12s6 20 12 20 6-20 12-20 6 12 12 12 6-6 12-6" /></svg>
          <span class="brand-word">Torongo</span>
          <span class="brand-bn" lang="bn">তরঙ্গ</span>
        </a>
        <label class="search">
          <span class="sr">Search channels</span>
          <input type="search" placeholder="Search channels or countries" value={query}
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => e.key === 'Enter' && document.getElementById('browse')?.scrollIntoView({ block: 'start' })} />
        </label>
      </header>

      <section class="stage-wrap" aria-label="Now playing">
        <div class={`stage is-${state}`} ref={stage}>
          <video ref={video} playsInline muted={muted} controls={state === 'playing'} />
          <div class="static" aria-hidden="true" key={osd} />
          {current && (
            <div class="osd" key={`o${osd}`} aria-live="polite">
              <span class="osd-num">{pad(current.num)}</span>
              <span class="osd-name">{current.name}</span>
            </div>
          )}
          {digits && <div class="osd-digits" aria-live="assertive">{digits.padEnd(4, '–')}</div>}
          {state === 'failed' && current && (
            <div class="notice">
              <p><strong>{current.name}</strong> isn't broadcasting right now{current.geo ? ', or only plays in its home country' : ''}.</p>
              <button class="btn" onClick={() => { userTuned.current = true; step(1); }}>Next channel</button>
            </div>
          )}
          {muted && state === 'playing' && (
            <button class="unmute" onClick={() => setMuted(false)}>Turn sound on</button>
          )}
        </div>
        <div class="now">
          {current ? (
            <>
              <div class="now-title">
                {state === 'playing' && <span class="onair">Live</span>}
                <h1>{current.name}</h1>
              </div>
              <p class="now-meta">
                {flags[current.country]} {countryName[current.country]}
                {current.cats.length > 0 && <> · {current.cats.map((c) => meta?.categories.find((x) => x.id === c)?.name).join(', ')}</>}
                {current.quality && <> · {current.quality}</>}
                {lineup && <> · in {lineup.label}</>}
              </p>
              <div class="zap">
                <button class="btn ghost" onClick={() => { userTuned.current = true; step(-1); }} aria-label="Previous channel">▲ Prev</button>
                <button class="btn ghost" onClick={() => { userTuned.current = true; step(1); }} aria-label="Next channel">▼ Next</button>
                <span class="hint">Use ↑ ↓ to zap, type a channel number to jump, M to mute, F for full screen</span>
              </div>
            </>
          ) : (
            <h1 class="now-title">Tuning in…</h1>
          )}
        </div>
      </section>

      {rows.map((r) => r.list.length > 0 && (
        <section class="row" key={r.id} aria-labelledby={`h-${r.id}`}>
          <div class="row-head">
            <h2 id={`h-${r.id}`}>{r.title}</h2>
            <p>{r.subtitle}</p>
          </div>
          <div class="rail">
            {r.list.map((ch) => (
              <Tile key={ch.id} ch={ch} flag={flags[ch.country]} active={current?.id === ch.id}
                onPick={() => pick(ch, { label: r.title, channels: r.list })} />
            ))}
          </div>
        </section>
      ))}

      <section class="browse" id="browse" aria-labelledby="h-browse">
        <div class="row-head">
          <h2 id="h-browse">Every channel</h2>
          <p>{meta ? `${meta.total.toLocaleString()} live channels from ${meta.countries.length} countries` : 'Loading…'}</p>
        </div>
        <div class="filters">
          <select value={country} onChange={(e) => setCountry((e.target as HTMLSelectElement).value)} aria-label="Country">
            <option value="">All countries</option>
            {meta?.countries.map((c) => <option value={c.code}>{c.flag} {c.name} ({c.count})</option>)}
          </select>
          <div class="chips" role="group" aria-label="Category">
            <button class={`chip${cat === '' ? ' is-on' : ''}`} aria-pressed={cat === ''} onClick={() => setCat('')}>All</button>
            {BROWSE_CATS.map((id) => {
              const c = meta?.categories.find((x) => x.id === id);
              return c && c.count > 0 && (
                <button class={`chip${cat === id ? ' is-on' : ''}`} aria-pressed={cat === id} onClick={() => setCat(cat === id ? '' : id)}>{c.name}</button>
              );
            })}
          </div>
        </div>

        {!all ? (
          <p class="empty">Loading every channel…</p>
        ) : filtered.length === 0 ? (
          <div class="empty">
            <p>No channels match {browseLabel}. Try another name, or clear the filters.</p>
            <button class="btn" onClick={clearFilters}>Clear filters</button>
          </div>
        ) : (
          <>
            <p class="count">{filtered.length.toLocaleString()} channels</p>
            <div class="grid">
              {filtered.slice(0, shown).map((ch) => (
                <Tile key={ch.id} ch={ch} flag={flags[ch.country]} active={current?.id === ch.id} onPick={() => pick(ch, browseLineup)} />
              ))}
            </div>
            {shown < filtered.length && (
              <button class="btn more" onClick={() => setShown((s) => s + PAGE * 2)}>Show more channels</button>
            )}
          </>
        )}
      </section>

      <footer class="foot">
        <p>Torongo plays free, publicly available streams straight from each broadcaster. Nothing is hosted here. Channel data comes from the open <a href="https://github.com/iptv-org/iptv" rel="noopener">iptv-org</a> project and is checked every day.</p>
        <p>A broadcaster who wants a link removed can <a href="https://github.com/NizamChy/torongo/issues/new" rel="noopener">open an issue</a>. {meta && <>List updated {new Date(meta.updated).toLocaleDateString()}.</>}</p>
      </footer>
    </>
  );
}
