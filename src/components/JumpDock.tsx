import { Fragment } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

// Two round buttons at the bottom left that appear when you scroll back up a long page:
// one goes to the top, the other lists the page's sections and jumps to the one you pick.
// Sections are read from the page itself: every <section aria-labelledby="…"> outside a dialog.
// Optional on a section: data-jump (the label to list) and data-jump-group (a heading to file it under).

const FAR = 400; // px from the top before the buttons can appear
const REVEAL = 36; // px of scrolling back up that brings them in
const IDLE = 7000; // ms with no scrolling before they leave again

interface Item { id: string; label: string; group: string; el: HTMLElement; heading: HTMLElement | null }

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const behavior = (): ScrollBehavior => (reduced() ? 'auto' : 'smooth');

function sections(): Item[] {
  const out: Item[] = [];
  document.querySelectorAll<HTMLElement>('section[aria-labelledby]').forEach((el, i) => {
    if (el.closest('dialog') || !el.offsetParent) return;
    const heading = document.getElementById(el.getAttribute('aria-labelledby') ?? '');
    const label = (el.dataset.jump ?? heading?.textContent ?? '').trim();
    if (label) out.push({ id: el.id || `s${i}`, label, group: el.dataset.jumpGroup ?? '', el, heading });
  });
  return out;
}

/** The section whose top has most recently passed the upper part of the screen. */
function current(items: Item[]): number {
  let at = 0;
  items.forEach((it, i) => { if (it.el.getBoundingClientRect().top <= innerHeight * 0.4) at = i; });
  return at;
}

export default function JumpDock() {
  const [shown, setShown] = useState(false);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLUListElement>(null);
  const toggleBtn = useRef<HTMLButtonElement>(null);
  const held = useRef(false); // pointer or focus is on the buttons, or the list is open
  const hover = useRef(false);
  const focused = useRef(false);
  const openRef = useRef(false);
  const idle = useRef(0);

  const hold = () => { held.current = hover.current || focused.current || openRef.current; };
  const arm = () => {
    clearTimeout(idle.current);
    idle.current = window.setTimeout(() => { if (!held.current) setShown(false); }, IDLE);
  };
  const setMenu = (v: boolean) => { openRef.current = v; setOpen(v); hold(); if (!v) arm(); };

  useEffect(() => {
    let last = scrollY, back = 0, raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const y = scrollY, dy = y - last;
        last = y;
        if (openRef.current && Math.abs(dy) > 8) setMenu(false);
        if (y < FAR) { back = 0; setShown(false); return; }
        if (dy < 0) { back -= dy; if (back >= REVEAL) { setShown(true); arm(); } }
        else if (dy > 0) { back = 0; hold(); if (!held.current) setShown(false); }
      });
    };
    const onDown = (e: PointerEvent) => {
      if (openRef.current && !root.current?.contains(e.target as Node)) setMenu(false);
    };
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('pointerdown', onDown);
    return () => {
      removeEventListener('scroll', onScroll);
      removeEventListener('pointerdown', onDown);
      cancelAnimationFrame(raf); clearTimeout(idle.current);
    };
  }, []);

  // When the list opens, put the focus on the section you are in.
  useEffect(() => {
    if (!open) return;
    const list = menu.current;
    const here = list?.querySelector<HTMLButtonElement>('button[aria-current="true"]');
    if (!list || !here) return;
    here.focus({ preventScroll: true });
    // Bring the section you are in to the middle of the list.
    list.scrollTop += here.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientHeight / 2 + here.offsetHeight / 2;
  }, [open]);

  const toggle = () => {
    if (openRef.current) { setMenu(false); return; }
    const list = sections();
    setItems(list); setActive(current(list));
    setMenu(true);
  };

  const toTop = () => {
    setMenu(false);
    scrollTo({ top: 0, behavior: behavior() });
    const h1 = document.querySelector<HTMLElement>('h1');
    if (h1) { h1.tabIndex = -1; h1.focus({ preventScroll: true }); }
  };

  const go = (it: Item) => {
    setMenu(false);
    it.el.scrollIntoView({ behavior: behavior(), block: 'start' });
    if (it.heading) { it.heading.tabIndex = -1; it.heading.focus({ preventScroll: true }); }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!openRef.current) return;
    // Keys belong to the list while it is open: the page behind (the TV remote keys) must not hear them.
    e.stopPropagation();
    const buttons = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { e.preventDefault(); setMenu(false); toggleBtn.current?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); buttons[(at + 1) % buttons.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); buttons[(at - 1 + buttons.length) % buttons.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); buttons[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); buttons[buttons.length - 1]?.focus(); }
  };

  let lastGroup = '';
  return (
    <div class={`dock${shown ? ' is-on' : ''}`} ref={root} onKeyDown={onKeyDown}
      onPointerEnter={() => { hover.current = true; hold(); }}
      onPointerLeave={() => { hover.current = false; hold(); arm(); }}
      onFocusIn={() => { focused.current = true; hold(); }}
      onFocusOut={(e) => { if (!root.current?.contains(e.relatedTarget as Node)) { focused.current = false; hold(); arm(); } }}>
      {open && (
        <nav class="dock-menu" aria-label="Jump to a section">
          <p class="dock-menu-title">Jump to</p>
          <ul ref={menu}>
            {items.map((it, i) => {
              const head = it.group !== lastGroup ? it.group : '';
              lastGroup = it.group;
              return (
                <Fragment key={it.id}>
                  {head && <li class="dock-group" role="presentation">{head}</li>}
                  <li>
                    <button class="dock-item" aria-current={i === active ? 'true' : undefined} onClick={() => go(it)}>{it.label}</button>
                  </li>
                </Fragment>
              );
            })}
            {items.length === 0 && <li class="dock-none">Nothing to jump to here.</li>}
          </ul>
        </nav>
      )}
      <div class="dock-pill" role="group" aria-label="Page navigation">
        <button class="dock-btn dock-top" onClick={toTop} aria-label="Back to top">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" /></svg>
          <span class="dock-tip" aria-hidden="true">Back to top</span>
        </button>
        <button class="dock-btn dock-sections" ref={toggleBtn} onClick={toggle} aria-label="Jump to a section" aria-expanded={open}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5h16M4 12h10M4 17.5h13" /></svg>
          <span class="dock-tip" aria-hidden="true">Jump to a section</span>
        </button>
      </div>
    </div>
  );
}
