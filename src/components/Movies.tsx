import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import JumpDock from './JumpDock';
import JumpSelect from './JumpSelect';
import {
  KIND_LABEL, REGIONS, decode, fold, loadDetail, poster, runtimeText, store, youtubeEmbed, youtubePage,
  type Detail, type Home, type Kind, type Title,
} from '../lib/movies';

const PAGE = 48;
type Filter = 'all' | 'movies' | 'series' | 'free';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Everything' }, { id: 'movies', label: 'Movies' }, { id: 'series', label: 'Series' }, { id: 'free', label: 'Free on YouTube' },
];
const matches = (f: Filter, kind: number) => f === 'all' || (f === 'movies' && kind === 0) || (f === 'series' && kind === 1) || (f === 'free' && kind === 3);
const SORTS = [{ id: 'pop', label: 'Most popular' }, { id: 'rating', label: 'Highest rated' }, { id: 'new', label: 'Newest' }, { id: 'az', label: 'A to Z' }] as const;
type Sort = (typeof SORTS)[number]['id'];
const DECADES = [2020, 2010, 2000, 1990, 1980, 1970, 1960, 0];
const decadeLabel = (d: number) => (d === 0 ? 'Before 1960' : `${d}s`);
const inDecade = (year: number, d: number) => (d === 0 ? year > 0 && year < 1960 : year >= d && year < d + 10);

// ---------- cards ----------
function Poster({ t, width = 342 }: { t: Title; width?: 185 | 342 | 500 }) {
  const [broken, setBroken] = useState(false);
  const src = poster(t, width);
  if (!src || broken) return <span class="poster-fallback" aria-hidden="true">{t.title.slice(0, 2)}</span>;
  return <img src={src} alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onError={() => setBroken(true)} />;
}

const NEW_MS = 14 * 864e5;
function Card({ t, onOpen }: { t: Title; onOpen: (t: Title) => void }) {
  const isNew = t.kind === 3 && !!t.published && Date.now() - t.published <= NEW_MS;
  return (
    <button class={`card${t.kind === 3 ? ' wide' : ''}`} onClick={() => onOpen(t)}>
      <span class="poster"><Poster t={t} /></span>
      <span class="tile-name">{t.title}</span>
      <span class="tile-meta">
        {t.kind === 3 && <span>{t.image}</span>}
        {t.year > 0 && <span>{t.year}</span>}
        {t.rating > 0 && <span class="rate" title="TMDB rating out of 10">★ {(t.rating / 10).toFixed(1)}</span>}
        {isNew && <span class="tag new-tag">New</span>}
        {t.kind === 3 && <span class="tag free-tag">Free</span>}
      </span>
    </button>
  );
}

// ---------- detail ----------
interface DetailProps {
  base: string; title: Title; region: string; saved: boolean;
  onRegion: (r: string) => void; onSave: () => void; onClose: () => void;
}
function DetailDialog({ base, title: t, region, saved, onRegion, onSave, onClose }: DetailProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<Detail | null | undefined>(undefined);
  const [trailer, setTrailer] = useState(false);

  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => { if (d.open) d.close(); };
  }, []);
  useEffect(() => {
    setDetail(undefined); setTrailer(false);
    let gone = false;
    loadDetail(base, t).then((d) => !gone && setDetail(d));
    return () => { gone = true; };
  }, [t.key]);

  // The trailer opens at the top of the sheet: bring it into view if the button was lower down.
  useEffect(() => { if (trailer) ref.current?.scrollTo({ top: 0, behavior: 'smooth' }); }, [trailer]);

  const where = detail?.where[region];
  const groups = where ? [['Stream', where.stream], ['Rent', where.rent], ['Buy', where.buy]].filter(([, l]) => (l as string[]).length) as [string, string[]][] : [];
  const regionName = REGIONS.find((r) => r.code === region)?.name ?? region;
  const published = t.published ? new Date(t.published).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }) : '';
  const facts = [KIND_LABEL[t.kind], t.kind === 3 ? t.image : '', t.kind === 3 ? (published && `Published ${published}`) : t.year || '', detail ? runtimeText(detail, t.kind) : '', t.rating ? `★ ${(t.rating / 10).toFixed(1)}` : ''].filter(Boolean);

  return (
    <dialog ref={ref} class="sheet" aria-labelledby="sheet-title" onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) ref.current!.close(); }}>
      <button class="sheet-close" onClick={() => ref.current!.close()} aria-label="Close">×</button>
      <div class="sheet-body">
        {t.kind === 3 ? (
          <div class="sheet-video">
            <iframe src={youtubeEmbed(t.id)} title={`${t.title}, on YouTube`} allowFullScreen
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" />
          </div>
        ) : trailer && detail?.trailer ? (
          <div class="sheet-video">
            <iframe src={`https://www.youtube-nocookie.com/embed/${detail.trailer}?autoplay=1&rel=0`} title={`${t.title} trailer`}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerpolicy="strict-origin-when-cross-origin" />
          </div>
        ) : (
          <div class="sheet-poster"><span class="poster"><Poster t={t} width={500} /></span></div>
        )}

        <div class="sheet-text">
          <h2 id="sheet-title">{t.title}</h2>
          <p class="facts">{facts.map((f, i) => <span key={i}>{f}</span>)}</p>
          {t.genres.length > 0 && <p class="genres">{t.genres.map((g) => <span class="tag" key={g}>{g}</span>)}</p>}
          {detail?.tagline && <p class="tagline">{detail.tagline}</p>}
          {detail === undefined && t.kind < 2 && <p class="muted">Loading…</p>}
          {detail?.about && <p class="about">{detail.about}</p>}
          {detail && detail.by.length > 0 && <p class="credit-line"><span>{t.kind === 0 ? 'Directed by' : 'Created by'}</span> {detail.by.join(', ')}</p>}
          {detail && detail.cast.length > 0 && <p class="credit-line"><span>Starring</span> {detail.cast.join(', ')}</p>}
          {t.kind === 3 && <p class="muted">Free on the official {t.image} YouTube channel, with ads. If it doesn't start, <a href={youtubePage(t.id)} rel="noopener" target="_blank">open it on YouTube</a>.</p>}

          <div class="sheet-actions">
            {t.kind < 2 && detail?.trailer && !trailer && <button class="btn" onClick={() => setTrailer(true)}>▶ Watch trailer</button>}
            <button class={`btn ghost${saved ? ' is-on' : ''}`} onClick={onSave} aria-pressed={saved}>{saved ? '★ In your list' : '☆ Add to my list'}</button>
          </div>

          {t.kind < 2 && detail && (
            <section class="where" aria-labelledby="where-h">
              <div class="where-head">
                <h3 id="where-h">Where to watch</h3>
                <label class="where-region">
                  <span class="sr">Country</span>
                  <select value={region} onChange={(e) => onRegion((e.target as HTMLSelectElement).value)}>
                    {REGIONS.map((r) => <option value={r.code}>{r.name}</option>)}
                  </select>
                </label>
              </div>
              {groups.length ? (
                <>
                  {groups.map(([label, list]) => (
                    <p class="provider-line" key={label}><span>{label}</span> {list.join(', ')}</p>
                  ))}
                  {where?.link && <p class="muted"><a href={where.link} rel="noopener" target="_blank">See every option in {regionName}</a></p>}
                </>
              ) : (
                <p class="muted">{region === 'BD'
                  ? "TMDB has no streaming data for Bangladesh. Pick India to see where it streams nearby."
                  : `Not listed on a streaming service in ${regionName} right now.`}</p>
              )}
              <p class="muted small">Streaming data from JustWatch, through TMDB. It is for the country you pick and may not play from Bangladesh. It changes often.</p>
            </section>
          )}
        </div>
      </div>
    </dialog>
  );
}

// ---------- page ----------
/** Services we only link to: their streams are protected, so they play on their own sites. */
const OTT = [
  { name: 'Chorki', url: 'https://www.chorki.net', icon: 'chorki.net' },
  { name: 'hoichoi', url: 'https://www.hoichoi.tv', icon: 'hoichoi.tv' },
  { name: 'Bongo', url: 'https://bongobd.com', icon: 'bongobd.com' },
  { name: 'Binge', url: 'https://binge.buzz', icon: 'binge.buzz' },
  { name: 'Toffee', url: 'https://toffeelive.com', icon: 'toffeelive.com' },
  { name: 'Bioscope', url: 'https://www.bioscopeplus.com', icon: 'bioscopeplus.com' },
];

export default function Movies({ base }: { base: string }) {
  const [home, setHome] = useState<Home | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [list, setList] = useState<Title[]>([]);
  const [region, setRegion] = useState('IN');
  const [genre, setGenre] = useState('');
  const [decade, setDecade] = useState(-1);
  const [sort, setSort] = useState<Sort>('pop');
  const [browseShown, setBrowseShown] = useState(PAGE);
  const [open, setOpen] = useState<Title | null>(null);

  useEffect(() => {
    fetch(`${base}data/movies/home.json`).then((r) => { if (!r.ok) throw 0; return r.json(); }).then(setHome).catch(() => setFailed(true));
    setList(store.list());
    setRegion(store.region());
  }, []);

  const titles = useMemo(() => home?.items.map((t) => decode(t, home.genres)) ?? [], [home]);
  const byKey = useMemo(() => new Map(titles.map((t) => [t.key, t])), [titles]);

  // A title opens from the address (#m550), so a link to it can be shared.
  useEffect(() => {
    if (!titles.length) return;
    const fromHash = () => setOpen(byKey.get(location.hash.slice(1)) ?? null);
    fromHash();
    addEventListener('hashchange', fromHash);
    return () => removeEventListener('hashchange', fromHash);
  }, [byKey]);

  const openTitle = (t: Title) => { history.pushState(null, '', `#${t.key}`); setOpen(t); };
  const closeTitle = () => {
    setOpen(null);
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  };

  const inList = (t: Title) => list.some((x) => x.key === t.key);
  const toggleSave = (t: Title) => {
    const next = inList(t) ? list.filter((x) => x.key !== t.key) : [t, ...list];
    setList(next); store.saveList(next);
  };

  const q = fold(query.trim());
  const results = useMemo(() => {
    if (!q) return [];
    return titles.filter((t) => matches(filter, t.kind) && fold(t.title).includes(q))
      .sort((a, b) => Number(fold(b.title).startsWith(q)) - Number(fold(a.title).startsWith(q)) || b.rating - a.rating);
  }, [q, filter, titles]);
  useEffect(() => setShown(PAGE), [q, filter]);

  const rows = useMemo(() => home?.rows.filter((r) => matches(filter, r.kind)) ?? [], [home, filter]);
  // Order: Bangla OTT on YouTube, then the OTT app links, then everything else.
  const lead = rows.filter((r) => r.id === 'yt-ott');
  const rest = rows.filter((r) => r.id !== 'yt-ott');
  const renderRow = (r: (typeof rows)[number]) => (
        <section class="row" key={r.id} id={`row-${r.id}`} aria-labelledby={`h-${r.id}`}
          data-jump-group={r.kind === 3 ? 'Free on YouTube' : r.kind === 1 ? 'Series' : 'Movies'}>
          <div class="row-head"><h2 id={`h-${r.id}`}>{r.title}</h2>{r.subtitle && <p>{r.subtitle}</p>}</div>
          <div class={`rail posters${r.kind === 3 ? ' wides' : ''}`}>
            {r.items.map((i) => <Card key={titles[i].key} t={titles[i]} onOpen={openTitle} />)}
          </div>
        </section>
  );
  const myList = list.filter((t) => matches(filter, t.kind));

  // Browse everything: genre, decade and order, over the TMDB catalogue.
  const browsed = useMemo(() => {
    const found = titles.filter((t) => t.kind < 2 && matches(filter, t.kind)
      && (!genre || t.genres.includes(genre)) && (decade < 0 || inDecade(t.year, decade)));
    // The catalogue is stored most popular first, so its own order is the popularity order.
    const order = new Map(titles.map((t, i) => [t.key, i]));
    return found.sort(sort === 'az' ? (a, b) => a.title.localeCompare(b.title)
      : sort === 'new' ? (a, b) => b.year - a.year || b.rating - a.rating
      : sort === 'rating' ? (a, b) => b.rating - a.rating
      : (a, b) => order.get(a.key)! - order.get(b.key)!);
  }, [titles, filter, genre, decade, sort]);
  useEffect(() => setBrowseShown(PAGE), [filter, genre, decade, sort]);
  const genreList = useMemo(() => [...(home?.genres ?? [])].sort((a, b) => a.localeCompare(b)), [home]);

  // A link such as /movies/#m-hi (from Live TV) scrolls to that row.
  useEffect(() => {
    if (!home) return;
    const go = () => {
      const id = location.hash.slice(1);
      if (home.rows.some((r) => r.id === id)) document.getElementById(`row-${id}`)?.scrollIntoView({ block: 'start' });
    };
    go();
    addEventListener('hashchange', go);
    return () => removeEventListener('hashchange', go);
  }, [home]);

  if (failed) {
    return <main class="fatal"><h1>Torongo</h1><p>The movie list didn't load. Check your connection, then reload the page.</p><button class="btn" onClick={() => location.reload()}>Reload</button></main>;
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
          <a href={base}>Live TV</a>
          <a href={`${base}movies/`} aria-current="page">Movies &amp; series</a>
        </nav>
        <label class="search">
          <span class="sr">Search movies and series</span>
          <input type="search" placeholder="Search movies and series" value={query}
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
        </label>
      </header>

      <main class="movies">
        <div class="movies-intro">
          <h1>Movies &amp; series</h1>
          <p>Find what to watch, see the trailer, and learn where to stream it. Full movies that studios put on YouTube play free, right here.</p>
          {home?.tmdb && <a class="link" href="#browse">Browse by genre and year ↓</a>}
          <JumpSelect />
          <div class="chips" role="group" aria-label="Show">
            {FILTERS.map((f) => (
              <button key={f.id} class={`chip${filter === f.id ? ' is-on' : ''}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>
            ))}
          </div>
        </div>

        {!home ? (
          <p class="empty">Loading…</p>
        ) : q ? (
          <section class="browse results" aria-label="Search results">
            {results.length === 0 ? (
              <div class="empty">
                <p>Nothing matches “{query.trim()}”{filter !== 'all' ? ' in this filter' : ''}.</p>
                {filter !== 'all' && <button class="btn" onClick={() => setFilter('all')}>Search everything</button>}
              </div>
            ) : (
              <>
                <p class="count" aria-live="polite">{results.length.toLocaleString()} {results.length === 1 ? 'title' : 'titles'}</p>
                <div class="grid posters">
                  {results.slice(0, shown).map((t) => <Card key={t.key} t={t} onOpen={openTitle} />)}
                </div>
                {shown < results.length && <button class="btn more" onClick={() => setShown((s) => s + PAGE)}>Show more</button>}
              </>
            )}
          </section>
        ) : (
          <>
            {!home.tmdb && (
              <p class="notice-line">The full movie and series catalogue isn't switched on yet. Until then, here are the free full movies.</p>
            )}
            {lead.map(renderRow)}
            {filter === 'all' && (
              <section class="row" aria-labelledby="h-ott" data-jump-group="Apps">
                <div class="row-head"><h2 id="h-ott">Bangladeshi OTT apps</h2><p>Their films and series play on their own sites; some titles are free with an account</p></div>
                <div class="chips">
                  {OTT.map((o) => <a key={o.name} class="chip ott" href={o.url} target="_blank" rel="noopener noreferrer" aria-label={`${o.name} (opens in a new tab)`}><img src={`${base}ott/${o.icon}.png`} alt="" width="20" height="20" loading="lazy" />{o.name} ↗</a>)}
                </div>
              </section>
            )}

            {myList.length > 0 && (
              <section class="row personal" aria-labelledby="h-list" data-jump-group="Yours">
                <div class="row-head"><h2 id="h-list">My list</h2><p>Saved on this device</p></div>
                <div class="rail posters">{myList.map((t) => <Card key={t.key} t={t} onOpen={openTitle} />)}</div>
              </section>
            )}
            {rows.length === 0 && <p class="empty">Nothing in this filter yet.</p>}
            {rest.map(renderRow)}

            {home.tmdb && filter !== 'free' && (
              <section class="browse" id="browse" aria-labelledby="h-browse" data-jump-group="More">
                <div class="row-head"><h2 id="h-browse">Browse by genre and year</h2><p>Everything in the catalogue</p></div>
                <div class="filters">
                  <label class="field"><span class="sr">Genre</span>
                    <select value={genre} onChange={(e) => setGenre((e.target as HTMLSelectElement).value)}>
                      <option value="">All genres</option>
                      {genreList.map((g) => <option value={g}>{g}</option>)}
                    </select>
                  </label>
                  <label class="field"><span class="sr">Decade</span>
                    <select value={String(decade)} onChange={(e) => setDecade(Number((e.target as HTMLSelectElement).value))}>
                      <option value="-1">Any year</option>
                      {DECADES.map((d) => <option value={String(d)}>{decadeLabel(d)}</option>)}
                    </select>
                  </label>
                  <label class="field"><span class="sr">Sort by</span>
                    <select value={sort} onChange={(e) => setSort((e.target as HTMLSelectElement).value as Sort)}>
                      {SORTS.map((o) => <option value={o.id}>{o.label}</option>)}
                    </select>
                  </label>
                  {(genre || decade >= 0) && <button class="btn ghost" onClick={() => { setGenre(''); setDecade(-1); }}>Clear</button>}
                </div>
                {browsed.length === 0 ? (
                  <p class="empty">No titles match. Try another genre or decade.</p>
                ) : (
                  <>
                    <p class="count" aria-live="polite">{browsed.length.toLocaleString()} titles</p>
                    <div class="grid posters">
                      {browsed.slice(0, browseShown).map((t) => <Card key={t.key} t={t} onOpen={openTitle} />)}
                    </div>
                    {browseShown < browsed.length && <button class="btn more" onClick={() => setBrowseShown((n) => n + PAGE)}>Show more</button>}
                  </>
                )}
              </section>
            )}
          </>
        )}
      </main>

      {open && (
        <DetailDialog base={base} title={open} region={region} saved={inList(open)}
          onRegion={(r) => { setRegion(r); store.saveRegion(r); }}
          onSave={() => toggleSave(open)} onClose={closeTitle} />
      )}

      <footer class="foot">
        <a class="tmdb-credit" href="https://www.themoviedb.org" rel="noopener" target="_blank" aria-label="The Movie Database (TMDB)">
          <img src={`${base}tmdb-logo.svg`} alt="TMDB" width="95" height="41" loading="lazy" />
        </a>
        <div class="foot-notes">
          <p>Torongo doesn't host any movie or series. Posters, descriptions, trailers and streaming availability come from <a href="https://www.themoviedb.org" rel="noopener">TMDB</a> and <a href="https://www.justwatch.com" rel="noopener">JustWatch</a>. This product uses the TMDB API but is not endorsed or certified by TMDB. Free full movies play from the studios' own YouTube channels.</p>
          <p>Someone who wants a free movie removed can <a href="https://github.com/NizamChy/torongo/issues/new" rel="noopener">open an issue</a>. {home && <>List updated {new Date(home.updated).toLocaleDateString()}.</>}</p>
        </div>
      </footer>
      <JumpDock />
    </>
  );
}
