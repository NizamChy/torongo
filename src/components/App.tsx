import { useEffect, useMemo, useRef, useState, useCallback } from 'preact/hooks';
import { decode, pad, refresh, store, type Channel, type Lineup, type Meta, type Tuple } from '../lib/channels';
import { usePlayer, startPreview } from '../lib/player';

const PAGE = 60;
const BROWSE_CATS = ['entertainment', 'movies', 'music', 'kids', 'news', 'sports', 'documentary', 'comedy', 'series', 'animation', 'religious', 'cooking', 'travel', 'classic'];
const canHover = () => matchMedia('(hover: hover) and (pointer: fine)').matches;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- tiles ----------
function Logo({ ch }: { ch: Channel }) {
  const [broken, setBroken] = useState(false);
  if (!ch.logo || broken) return <span class="logo-fallback" aria-hidden="true">{ch.name.slice(0, 2)}</span>;
  return <img src={ch.logo} alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onError={() => setBroken(true)} />;
}

/** Live preview inside a tile, started after the pointer rests on it. */
function Preview({ ch }: { ch: Channel }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    let cleanup: (() => void) | null = null;
    let gone = false;
    startPreview(ref.current!, ch.urls[0], () => setOn(true)).then((fn) => (gone ? fn() : (cleanup = fn)));
    return () => { gone = true; cleanup?.(); };
  }, [ch.id]);
  return <video ref={ref} class={`preview${on ? ' is-on' : ''}`} muted playsInline aria-hidden="true" />;
}

interface TileProps { ch: Channel; flag: string; active: boolean; previewing: boolean; onPick: () => void; onHover: (id: string | null) => void }
function Tile({ ch, flag, active, previewing, onPick, onHover }: TileProps) {
  return (
    <button class={`tile${active ? ' is-on' : ''}`} onClick={onPick} aria-current={active ? 'true' : undefined}
      onMouseEnter={() => onHover(ch.id)} onMouseLeave={() => onHover(null)}>
      <span class="plate">
        <Logo ch={ch} />
        {previewing && !active && <Preview ch={ch} />}
      </span>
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

// ---------- app ----------
export default function App({ base }: { base: string }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [all, setAll] = useState<Channel[] | null>(null);
  const [wantAll, setWantAll] = useState(false);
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
  const [favorites, setFavorites] = useState<Channel[]>([]);
  const [recent, setRecent] = useState<Channel[]>([]);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [mini, setMini] = useState(false);
  const [miniClosed, setMiniClosed] = useState(false);
  const [installEvent, setInstallEvent] = useState<any>(null);
  const [pipOn, setPipOn] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const browse = useRef<HTMLElement>(null);
  const autoTries = useRef(0);
  const userTuned = useRef(false);
  const hoverTimer = useRef<number>(0);

  const flags = useMemo(() => Object.fromEntries((meta?.countries ?? []).map((c) => [c.code, c.flag])), [meta]);
  const countryName = useMemo(() => Object.fromEntries((meta?.countries ?? []).map((c) => [c.code, c.name])), [meta]);
  const catName = useMemo(() => Object.fromEntries((meta?.categories ?? []).map((c) => [c.id, c.name])), [meta]);
  const catIds = useMemo(() => (meta?.categories ?? []).map((c) => c.id), [meta]);
  const rows = useMemo(() => meta?.featured.map((r) => ({ ...r, list: r.channels.map((t) => decode(t, catIds)) })) ?? [], [meta, catIds]);

  // 1. The small file first: featured rows and the player need only meta.json (~12 KB).
  useEffect(() => {
    setFavorites(store.favorites());
    setRecent(store.recent());
    fetch(`${base}data/meta.json`).then((r) => r.json()).then((m: Meta) => {
      const home = m.tz?.[Intl.DateTimeFormat().resolvedOptions().timeZone];
      if (home && m.countries.some((c) => c.code === home)) setCountry(home);
      setMeta(m);
    }).catch(() => setLoadError(true));
  }, []);

  // 2. The full list (~300 KB) only when someone browses, searches or types a channel number.
  useEffect(() => {
    const el = browse.current;
    if (!el || wantAll) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setWantAll(true), { rootMargin: '400px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [meta, wantAll]);
  useEffect(() => {
    if (!meta || !wantAll || all) return;
    fetch(`${base}data/channels.json`).then((r) => r.json()).then((ts: Tuple[]) => {
      const list = ts.map((t) => decode(t, catIds));
      const byId = new Map(list.map((c) => [c.id, c]));
      setFavorites((f) => { const n = refresh(f, byId); store.saveFavorites(n); return n; });
      setRecent((r) => refresh(r, byId));
      setAll(list);
    }).catch(() => setLoadError(true));
  }, [meta, wantAll]);

  const tune = useCallback((ch: Channel, from: Lineup) => {
    setCurrent(ch);
    setLineup(from);
    setOsd((n) => n + 1);
    setMiniClosed(false);
    history.replaceState(null, '', `#${ch.id}`);
  }, []);

  const step = useCallback((dir: 1 | -1) => {
    if (!current || !lineup?.channels.length) return;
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
  useEffect(() => {
    if (state === 'playing' && current && userTuned.current) setRecent(store.pushRecent(current));
  }, [state, current]);

  // First tune: a shared link (#channel-id), else the top of the Bollywood row.
  useEffect(() => {
    if (!rows.length || current) return;
    const id = decodeURIComponent(location.hash.slice(1));
    if (id) {
      const known = [...rows.flatMap((r) => r.list.map((c) => [c, r.title, r.list] as const)), ...favorites.map((c) => [c, 'Favorites', favorites] as const)];
      const hit = known.find(([c]) => c.id === id);
      if (hit) return tune(hit[0], { label: hit[1], channels: [...hit[2]] });
      if (!all) { setWantAll(true); return; }
      const inAll = all.find((c) => c.id === id);
      if (inAll) return tune(inAll, { label: 'All channels', channels: all });
    }
    const first = rows.find((r) => r.list.length);
    if (first) tune(first.list[0], { label: first.title, channels: first.list });
  }, [rows, all]);

  useEffect(() => { if (video.current) video.current.muted = muted; }, [muted]);

  const pick = (ch: Channel, from: Lineup) => {
    userTuned.current = true;
    setMuted(false);
    setHoverId(null);
    tune(ch, from);
    slot.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  };

  // Hover preview: rest the pointer on a tile for a moment.
  const onHover = useCallback((id: string | null) => {
    clearTimeout(hoverTimer.current);
    if (!id) { setHoverId(null); return; }
    if (!canHover()) return;
    hoverTimer.current = window.setTimeout(() => setHoverId(id), 650);
  }, []);

  // Favourites
  const isFav = !!current && favorites.some((c) => c.id === current.id);
  const toggleFav = () => {
    if (!current) return;
    const next = isFav ? favorites.filter((c) => c.id !== current.id) : [current, ...favorites];
    setFavorites(next);
    store.saveFavorites(next);
  };

  // Mini player: keep watching in a corner when the stage scrolls away.
  useEffect(() => {
    const el = slot.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setMini(e.intersectionRatio < 0.35), { threshold: [0, 0.35, 1] });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const showMini = mini && !miniClosed && (state === 'playing' || state === 'tuning');

  // Picture in picture
  const canPip = typeof document !== 'undefined' && (document as any).pictureInPictureEnabled;
  const togglePip = async () => {
    const v = video.current;
    if (!v) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await v.requestPictureInPicture();
    } catch { /* the stream may not allow it yet */ }
  };
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const on = () => setPipOn(true), off = () => setPipOn(false);
    v.addEventListener('enterpictureinpicture', on);
    v.addEventListener('leavepictureinpicture', off);
    return () => { v.removeEventListener('enterpictureinpicture', on); v.removeEventListener('leavepictureinpicture', off); };
  }, []);

  // Install as an app
  useEffect(() => {
    const onPrompt = (e: Event) => { e.preventDefault(); setInstallEvent(e); };
    const onInstalled = () => setInstallEvent(null);
    addEventListener('beforeinstallprompt', onPrompt);
    addEventListener('appinstalled', onInstalled);
    return () => { removeEventListener('beforeinstallprompt', onPrompt); removeEventListener('appinstalled', onInstalled); };
  }, []);
  const install = async () => {
    if (!installEvent) return;
    installEvent.prompt();
    await installEvent.userChoice.catch(() => {});
    setInstallEvent(null);
  };

  // Remote control: arrows zap, digits jump to a channel number, M mutes, F full screen, P picture in picture.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); userTuned.current = true; step(-1); }
      else if (e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); userTuned.current = true; step(1); }
      else if (e.key === 'm' || e.key === 'M') setMuted((m) => !m);
      else if (e.key === 'f' || e.key === 'F') stage.current?.requestFullscreen?.();
      else if (e.key === 'p' || e.key === 'P') togglePip();
      else if (/^\d$/.test(e.key)) { setWantAll(true); setDigits((d) => (d + e.key).slice(-4)); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [step]);

  useEffect(() => {
    if (!digits || !all) return; // wait for the full list if it is still loading
    const t = setTimeout(() => {
      const hit = all.find((c) => c.num === parseInt(digits, 10));
      if (hit) { userTuned.current = true; tune(hit, { label: 'All channels', channels: all }); }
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
  const browseLabel = [query.trim() && `“${query.trim()}”`, country && countryName[country], cat && catName[cat]].filter(Boolean).join(', ') || 'All channels';
  const browseLineup: Lineup = { label: browseLabel, channels: filtered };
  const clearFilters = () => { setQuery(''); setCountry(''); setCat(''); };

  const tileProps = (ch: Channel, from: Lineup) => ({
    ch, flag: flags[ch.country], active: current?.id === ch.id, previewing: hoverId === ch.id,
    onPick: () => pick(ch, from), onHover,
  });

  const personalRows = [
    { id: 'favorites', title: 'Your favorites', subtitle: 'Saved on this device', list: favorites, clear: null as null | (() => void) },
    { id: 'recent', title: 'Recently watched', subtitle: 'Pick up where you left off', list: recent, clear: () => { store.clearRecent(); setRecent([]); } },
  ];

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
            onFocus={() => setWantAll(true)}
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => e.key === 'Enter' && browse.current?.scrollIntoView({ block: 'start' })} />
        </label>
        {installEvent && <button class="btn ghost install" onClick={install}>Install app</button>}
      </header>

      <section class="stage-wrap" aria-label="Now playing">
        <div class="slot" ref={slot}>
          <div class={`stage is-${state}${showMini ? ' is-mini' : ''}`} ref={stage}>
            <video ref={video} playsInline muted={muted} controls={state === 'playing' && !showMini} />
            <div class="static" aria-hidden="true" key={osd} />
            {current && (
              <div class="osd" key={`o${osd}`} aria-live="polite">
                <span class="osd-num">{pad(current.num)}</span>
                <span class="osd-name">{current.name}</span>
              </div>
            )}
            {digits && <div class="osd-digits" aria-live="assertive">{digits.padEnd(4, '–')}</div>}
            {state === 'failed' && current && !showMini && (
              <div class="notice">
                <p><strong>{current.name}</strong> isn't broadcasting right now{current.geo ? ', or only plays in its home country' : ''}.</p>
                <button class="btn" onClick={() => { userTuned.current = true; step(1); }}>Next channel</button>
              </div>
            )}
            {muted && state === 'playing' && !showMini && (
              <button class="unmute" onClick={() => setMuted(false)}>Turn sound on</button>
            )}
            {pipOn && <p class="pip-note">Playing in picture-in-picture</p>}
            {showMini && (
              <div class="mini-bar">
                <button class="mini-back" onClick={() => slot.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' })}>
                  {current?.name}
                </button>
                <button class="mini-close" aria-label="Close mini player" onClick={() => setMiniClosed(true)}>×</button>
              </div>
            )}
          </div>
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
                {current.cats.length > 0 && <> · {current.cats.map((c) => catName[c]).join(', ')}</>}
                {current.quality && <> · {current.quality}</>}
                {lineup && <> · in {lineup.label}</>}
              </p>
              <div class="zap">
                <button class="btn ghost" onClick={() => { userTuned.current = true; step(-1); }} aria-label="Previous channel">▲ Prev</button>
                <button class="btn ghost" onClick={() => { userTuned.current = true; step(1); }} aria-label="Next channel">▼ Next</button>
                <button class={`btn ghost fav${isFav ? ' is-on' : ''}`} onClick={toggleFav} aria-pressed={isFav}>
                  {isFav ? '★ Saved' : '☆ Save'}
                </button>
                {canPip && <button class="btn ghost" onClick={togglePip} aria-pressed={pipOn} disabled={state !== 'playing'}>Pop out</button>}
                <span class="hint">↑ ↓ zap · type a number to jump · M mute · F full screen · P pop out</span>
              </div>
            </>
          ) : (
            <h1 class="now-title">Tuning in…</h1>
          )}
        </div>
      </section>

      {personalRows.map((r) => r.list.length > 0 && (
        <section class="row personal" key={r.id} aria-labelledby={`h-${r.id}`}>
          <div class="row-head">
            <h2 id={`h-${r.id}`}>{r.title}</h2>
            <p>{r.subtitle}</p>
            {r.clear && <button class="link" onClick={r.clear}>Clear</button>}
          </div>
          <div class="rail">
            {r.list.map((ch) => <Tile key={ch.id} {...tileProps(ch, { label: r.title, channels: r.list })} />)}
          </div>
        </section>
      ))}

      {rows.map((r) => r.list.length > 0 && (
        <section class="row" key={r.id} aria-labelledby={`h-${r.id}`}>
          <div class="row-head">
            <h2 id={`h-${r.id}`}>{r.title}</h2>
            <p>{r.subtitle}</p>
          </div>
          <div class="rail">
            {r.list.map((ch) => <Tile key={ch.id} {...tileProps(ch, { label: r.title, channels: r.list })} />)}
          </div>
        </section>
      ))}

      <section class="browse" id="browse" ref={browse} aria-labelledby="h-browse">
        <div class="row-head">
          <h2 id="h-browse">Every channel</h2>
          <p>{meta ? `${meta.total.toLocaleString()} live channels from ${meta.countries.length} countries` : 'Loading…'}</p>
        </div>
        <div class="filters">
          <select value={country} onChange={(e) => setCountry((e.target as HTMLSelectElement).value)} aria-label="Country">
            <option value="">All countries</option>
            {meta?.countries.map((c) => <option value={c.code}>{c.name} ({c.count})</option>)}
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
              {filtered.slice(0, shown).map((ch) => <Tile key={ch.id} {...tileProps(ch, browseLineup)} />)}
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
