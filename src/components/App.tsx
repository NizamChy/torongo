import { useEffect, useMemo, useRef, useState, useCallback } from 'preact/hooks';
import JumpDock from './JumpDock';
import {
  decode, isYouTube, nowNext, pad, refresh, shardOf, store,
  type Channel, type GuideShard, type Lineup, type Meta, type Programme, type Tuple, type WorldMap,
} from '../lib/channels';
import { usePlayer, startPreview } from '../lib/player';

const PAGE = 60;
const BROWSE_CATS = ['entertainment', 'movies', 'music', 'kids', 'news', 'sports', 'documentary', 'comedy', 'series', 'animation', 'religious', 'cooking', 'travel', 'classic'];
const canHover = () => matchMedia('(hover: hover) and (pointer: fine)').matches;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const PORTFOLIO = 'https://nizam-chy.web.app';
/** Featured live-TV rows that have a matching row on the Movies & series page. */
const MOVIE_ROW: Record<string, string> = { bollywood: 'm-hi', hollywood: 'm-popular', bangladesh: 'm-bd' };
const hm = (minute: number) => new Date(minute * 60000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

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
        {previewing && !active && !isYouTube(ch.urls[0]) && <Preview ch={ch} />}
      </span>
      <span class="tile-name">{ch.name}</span>
      <span class="tile-meta">
        <span class="num">{pad(ch.num)}</span>
        <span title={ch.country}>{flag}</span>
        {ch.quality && <span>{ch.quality}</span>}
        {ch.geo && <span class="tag" title="May only play in its home country">Region locked</span>}
        {ch.yt && <span class="tag yt-tag" title="Plays from the broadcaster's official YouTube channel">YouTube</span>}
      </span>
    </button>
  );
}

// ---------- world map ----------
interface MapProps { base: string; countries: Meta['countries']; selected: string; onPick: (code: string) => void }
/** Countries shaded by how many channels they have. Loads its ~35 KB of shapes only when scrolled near. */
function WorldMapView({ base, countries, selected, onPick }: MapProps) {
  const ref = useRef<HTMLElement>(null);
  const [map, setMap] = useState<WorldMap | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      fetch(`${base}data/map.json`).then((r) => r.json()).then(setMap).catch(() => {});
    }, { rootMargin: '300px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const byCode = useMemo(() => Object.fromEntries(countries.map((c) => [c.code, c])), [countries]);
  const max = useMemo(() => Math.max(1, ...countries.map((c) => c.count)), [countries]);
  const level = (n: number) => 0.22 + 0.78 * Math.log(n + 1) / Math.log(max + 1);
  const codeAt = (e: Event) => {
    const code = (e.target as Element).getAttribute?.('data-c');
    return code && byCode[code] ? code : null;
  };
  const info = byCode[hover ?? selected];
  return (
    <section class="row world" ref={ref} aria-labelledby="h-world">
      <div class="row-head">
        <h2 id="h-world">Around the world</h2>
        <p>Pick a country to see its channels. Brighter means more channels.</p>
      </div>
      <div class="map-box">
        {map ? (
          <svg viewBox={`0 0 ${map.w} ${map.h}`} role="img"
            aria-label="World map of live channels. The country list under Every channel offers the same choice."
            onClick={(e) => { const c = codeAt(e); if (c) onPick(c); }}
            onMouseOver={(e) => setHover(codeAt(e))} onMouseLeave={() => setHover(null)}>
            {Object.entries(map.paths).map(([code, d]) => {
              const c = byCode[code];
              return <path key={code} d={d} data-c={code} class={`land${c ? ' has' : ''}${code === selected ? ' is-on' : ''}`}
                style={c ? { '--lv': level(c.count) } : undefined} />;
            })}
            {Object.entries(map.dots).map(([code, [x, y]]) => (
              <circle key={code} cx={x} cy={y} r={3.2} data-c={code} class={`land has dot${code === selected ? ' is-on' : ''}`}
                style={{ '--lv': level(byCode[code]?.count ?? 1) }} />
            ))}
          </svg>
        ) : <div class="map-wait">Loading the map…</div>}
        <p class="map-info" aria-live="polite">
          {info ? <><strong>{info.name}</strong> {info.count.toLocaleString()} {info.count === 1 ? 'channel' : 'channels'}</> : 'Point at a country'}
        </p>
      </div>
    </section>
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
  // Picture size: "fill" crops the black bars; zoom magnifies (wheel, pinch, buttons) and drag pans.
  const [fill, setFill] = useState(false);
  const [zoom, setZoom] = useState({ z: 1, x: 0, y: 0 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const [programmes, setProgrammes] = useState<Programme[] | undefined>();
  const [clock, setClock] = useState(() => Date.now());
  const shards = useRef(new Map<number, Promise<GuideShard>>());
  const ytFrame = useRef<HTMLIFrameElement>(null);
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
  const { state, play, yt } = usePlayer(video, onFail);

  useEffect(() => { if (current) play(current); }, [current]);
  useEffect(() => {
    if (state === 'playing' && current && userTuned.current) setRecent(store.pushRecent(current));
  }, [state, current]);

  // A shared link (#channel-id) tunes to that channel, on load or when the link changes.
  const [wanted, setWanted] = useState(() => (typeof location === 'undefined' ? '' : decodeURIComponent(location.hash.slice(1))));
  useEffect(() => {
    const onHash = () => { userTuned.current = true; setWanted(decodeURIComponent(location.hash.slice(1))); };
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);
  // First tune: the shared link, else the top of the Bollywood row.
  useEffect(() => {
    if (!rows.length) return;
    if (wanted) {
      const known = [...rows.flatMap((r) => r.list.map((c) => [c, r.title, r.list] as const)), ...favorites.map((c) => [c, 'Favorites', favorites] as const)];
      const hit = known.find(([c]) => c.id === wanted);
      if (hit) { setWanted(''); return tune(hit[0], { label: hit[1], channels: [...hit[2]] }); }
      if (!all) { setWantAll(true); return; }
      const inAll = all.find((c) => c.id === wanted);
      setWanted('');
      if (inAll) return tune(inAll, { label: 'All channels', channels: all });
    }
    if (current) return;
    const first = rows.find((r) => r.list.length);
    if (first) tune(first.list[0], { label: first.title, channels: first.list });
  }, [rows, all, wanted]);

  useEffect(() => { if (video.current) video.current.muted = muted; }, [muted]);

  // YouTube's player: start muted or not as the page is now; later mute changes go through its API.
  const ytSrc = useMemo(() => {
    if (!yt) return null;
    const path = /^UC[\w-]{22}$/.test(yt) ? `live_stream?channel=${yt}&` : `${yt}?`;
    return `https://www.youtube-nocookie.com/embed/${path}autoplay=1&mute=${muted ? 1 : 0}&playsinline=1&rel=0&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;
  }, [yt]);
  useEffect(() => {
    ytFrame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: muted ? 'mute' : 'unMute', args: [] }), '*');
  }, [muted]);

  // TV guide: fetch the one small file that holds this channel's programmes.
  useEffect(() => {
    setProgrammes(undefined);
    const n = meta?.guideShards;
    if (!current?.guide || !n) return;
    const i = shardOf(current.id, n);
    if (!shards.current.has(i)) shards.current.set(i, fetch(`${base}data/guide/${i}.json`).then((r) => r.json()));
    let live = true;
    shards.current.get(i)!.then((sh) => live && setProgrammes(sh[current.id])).catch(() => shards.current.delete(i));
    return () => { live = false; };
  }, [current, meta]);
  useEffect(() => {
    const t = setInterval(() => setClock(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  const onNow = nowNext(programmes, clock);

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
    if (!v || yt) return;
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

  const clampZoom = (z: number, x: number, y: number) => {
    z = Math.min(4, Math.max(1, z));
    const r = stage.current?.getBoundingClientRect();
    const mx = r ? ((z - 1) * r.width) / 2 : 0;
    const my = r ? ((z - 1) * r.height) / 2 : 0;
    return z <= 1.01 ? { z: 1, x: 0, y: 0 } : { z, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
  };
  const zoomBy = (f: number) => setZoom((v) => clampZoom(v.z * f, v.x, v.y));
  const resetView = () => { setZoom({ z: 1, x: 0, y: 0 }); setFill(false); };
  useEffect(() => { setZoom({ z: 1, x: 0, y: 0 }); }, [current]);

  // Wheel with Ctrl (a trackpad pinch) or in full screen zooms; plain wheel still scrolls the page.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || document.fullscreenElement === el)) return;
      e.preventDefault();
      zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [stage.current]);

  const onPtrDown = (e: PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };
  const onPtrMove = (e: PointerEvent) => {
    const p = pointers.current.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.current) zoomBy(d / pinch.current);
      pinch.current = d;
    } else if (zoom.z > 1 && (dx || dy)) {
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      setZoom((v) => clampZoom(v.z, v.x + dx, v.y + dy));
    }
  };
  const onPtrUp = (e: PointerEvent) => { pointers.current.delete(e.pointerId); pinch.current = 0; };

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
      else if (e.key === '+' || e.key === '=') zoomBy(1.25);
      else if (e.key === '-' || e.key === '_') zoomBy(0.8);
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
  const pickCountry = (code: string) => {
    setCountry(code); setCat(''); setQuery(''); setWantAll(true);
    browse.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  };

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
        <nav class="nav" aria-label="Sections">
          <a href={base} aria-current="page">Live TV</a>
          <a href={`${base}movies/`}>Movies &amp; series</a>
        </nav>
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
          <div class={`stage is-${state}${showMini ? ' is-mini' : ''}${yt ? ' has-yt' : ''}${fill ? ' is-fill' : ''}${zoom.z > 1 ? ' is-zoomed' : ''}`} ref={stage}
            style={{ '--z': zoom.z, '--tx': `${zoom.x}px`, '--ty': `${zoom.y}px` }}
            onPointerDown={onPtrDown} onPointerMove={onPtrMove} onPointerUp={onPtrUp} onPointerCancel={onPtrUp}>
            <video ref={video} playsInline muted={muted} controls={state === 'playing' && !showMini && !yt && zoom.z <= 1} />
            {ytSrc && (
              <iframe ref={ytFrame} class="yt" src={ytSrc} title={`${current?.name ?? 'Channel'} live on YouTube`}
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerpolicy="strict-origin-when-cross-origin" />
            )}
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
            {zoom.z > 1 && !showMini && (
              <button class="zoom-reset" onClick={resetView}>{Math.round(zoom.z * 100)}% · Reset</button>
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
                {yt && <> · from its official YouTube channel</>}
              </p>
              {onNow && (
                <div class="guide">
                  <p class="guide-now">
                    <span class="guide-when">Now</span>
                    <span class="guide-title">{onNow.now[2]}</span>
                    <span class="guide-time">until {hm(onNow.now[1])}</span>
                  </p>
                  <div class="guide-bar" aria-hidden="true">
                    <span style={{ width: `${Math.min(100, ((clock / 60000 - onNow.now[0]) / (onNow.now[1] - onNow.now[0])) * 100)}%` }} />
                  </div>
                  {onNow.next && (
                    <p class="guide-next">
                      <span class="guide-when">Next</span>
                      <span class="guide-title">{onNow.next[2]}</span>
                      <span class="guide-time">at {hm(onNow.next[0])}</span>
                    </p>
                  )}
                </div>
              )}
              <div class="zap">
                <button class="btn ghost" onClick={() => { userTuned.current = true; step(-1); }} aria-label="Previous channel">▲ Prev</button>
                <button class="btn ghost" onClick={() => { userTuned.current = true; step(1); }} aria-label="Next channel">▼ Next</button>
                <button class={`btn ghost fav${isFav ? ' is-on' : ''}`} onClick={toggleFav} aria-pressed={isFav}>
                  {isFav ? '★ Saved' : '☆ Save'}
                </button>
                {canPip && <button class="btn ghost" onClick={togglePip} aria-pressed={pipOn} disabled={state !== 'playing' || !!yt}>Pop out</button>}
                <button class="btn ghost" onClick={() => stage.current?.requestFullscreen?.()} aria-label="Full screen">Full screen</button>
                <button class="btn ghost" onClick={() => setFill((f) => !f)} aria-pressed={fill} disabled={!!yt} title="Fill the screen, trimming the black bars">Fill</button>
                <span class="zoom-grp" role="group" aria-label="Zoom">
                  <button class="btn ghost" onClick={() => zoomBy(0.8)} disabled={zoom.z <= 1} aria-label="Zoom out">−</button>
                  <button class="btn ghost" onClick={() => zoomBy(1.25)} disabled={zoom.z >= 4} aria-label="Zoom in">+</button>
                </span>
                <span class="hint">↑ ↓ zap · type a number to jump · M mute · F full screen · + − zoom · P pop out</span>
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
            {MOVIE_ROW[r.id] && <a class="link" href={`${base}movies/#${MOVIE_ROW[r.id]}`}>{MOVIE_ROW[r.id].startsWith('m-') ? 'Films' : 'Series'} to watch →</a>}
          </div>
          <div class="rail">
            {r.list.map((ch) => <Tile key={ch.id} {...tileProps(ch, { label: r.title, channels: r.list })} />)}
          </div>
        </section>
      ))}

      {meta && <WorldMapView base={base} countries={meta.countries} selected={country} onPick={pickCountry} />}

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
        <a class="credit" href={PORTFOLIO} rel="noopener" target="_blank">
          <svg class="credit-wave" viewBox="0 0 240 24" aria-hidden="true" preserveAspectRatio="none">
            <path d="M0 12c10 0 10-8 20-8s10 16 20 16 10-16 20-16 10 16 20 16 10-16 20-16 10 16 20 16 10-16 20-16 10 16 20 16 10-16 20-16 10 16 20 16 10-16 20-16 10 8 20 8" />
          </svg>
          <span class="credit-by">Designed and built by</span>
          <span class="credit-name">Nizam Chowdhury</span>
          <span class="credit-cta">See more of my work at nizam-chy.web.app</span>
        </a>
        <div class="foot-notes">
          <p>Torongo plays free, publicly available streams straight from each broadcaster, and official live channels on YouTube. Nothing is hosted here. Channel data comes from the open <a href="https://github.com/iptv-org/iptv" rel="noopener">iptv-org</a> project, TV guide data from <a href="https://epgshare01.online" rel="noopener">epgshare01</a>, and both are refreshed every day.</p>
          <p>A broadcaster who wants a link removed can <a href="https://github.com/NizamChy/torongo/issues/new" rel="noopener">open an issue</a>. Source code on <a href="https://github.com/NizamChy/torongo" rel="noopener">GitHub</a>. {meta && <>List updated {new Date(meta.updated).toLocaleDateString()}.</>}</p>
        </div>
      </footer>
      <JumpDock />
    </>
  );
}
