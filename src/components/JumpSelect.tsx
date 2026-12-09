import { Fragment } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

// A "Jump to" menu for the top of a page. It lists the page's sections
// (every <section aria-labelledby="…"> outside a dialog) in the same style as the round
// buttons' list, and scrolls to the one you pick. It reads the page when you open it,
// so rows that load later are included.

interface Item { id: string; label: string; group: string; el: HTMLElement; heading: HTMLElement | null }

function sections(): Item[] {
  const out: Item[] = [];
  document.querySelectorAll<HTMLElement>('section[aria-labelledby]').forEach((el, i) => {
    if (el.closest('dialog') || !el.offsetParent) return;
    const heading = document.getElementById(el.getAttribute('aria-labelledby') ?? '');
    const label = (el.dataset.jump ?? heading?.textContent ?? '').trim();
    if (label) out.push({ id: `${i}`, label, group: el.dataset.jumpGroup ?? '', el, heading });
  });
  return out;
}

function current(items: Item[]): number {
  let at = 0;
  items.forEach((it, i) => { if (it.el.getBoundingClientRect().top <= innerHeight * 0.4) at = i; });
  return at;
}

export default function JumpSelect() {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const [room, setRoom] = useState(460);
  const [shift, setShift] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const btn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('pointerdown', onDown);
    return () => removeEventListener('pointerdown', onDown);
  }, [open]);

  // When it opens, focus the section you are in and bring it to the middle of the list.
  useEffect(() => {
    if (!open) return;
    const ul = list.current;
    const here = ul?.querySelector<HTMLButtonElement>('button[aria-current="true"]');
    if (!ul || !here) return;
    here.focus({ preventScroll: true });
    ul.scrollTop += here.getBoundingClientRect().top - ul.getBoundingClientRect().top - ul.clientHeight / 2 + here.offsetHeight / 2;
  }, [open]);

  const toggle = () => {
    if (open) { setOpen(false); return; }
    const found = sections();
    setItems(found); setActive(current(found));
    const r = btn.current!.getBoundingClientRect();
    const below = innerHeight - r.bottom - 20, above = r.top - 20;
    const flip = below < 300 && above > below;
    // Keep the list inside the screen sideways: slide it left when the button is near the right edge.
    const w = Math.min(300, innerWidth - 28);
    setShift(Math.min(0, innerWidth - 14 - w - r.left));
    setUp(flip); setRoom(Math.max(180, Math.min(460, flip ? above : below)));
    setOpen(true);
  };

  const go = (it: Item) => {
    setOpen(false);
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    it.el.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
    if (it.heading) { it.heading.tabIndex = -1; it.heading.focus({ preventScroll: true }); }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return;
    e.stopPropagation(); // the TV remote keys on the page behind must not hear the list's keys
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); btn.current?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); buttons[(at + 1) % buttons.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); buttons[(at - 1 + buttons.length) % buttons.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); buttons[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); buttons[buttons.length - 1]?.focus(); }
  };

  let lastGroup = '';
  return (
    <div class="jump-menu" ref={root} onKeyDown={onKeyDown}>
      <button class="jump-trigger" ref={btn} onClick={toggle} aria-haspopup="true" aria-expanded={open}>
        <span>Jump to…</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <nav class={`dock-menu jump-pop${up ? ' is-up' : ''}`} style={{ maxHeight: `${room}px`, left: `${shift}px` }} aria-label="Jump to a section">
          <ul ref={list}>
            {items.map((it, i) => {
              const head = it.group !== lastGroup ? it.group : '';
              lastGroup = it.group;
              return (
                <Fragment key={it.id}>
                  {head && <li class="dock-group" role="presentation">{head}</li>}
                  <li><button class="dock-item" aria-current={i === active ? 'true' : undefined} onClick={() => go(it)}>{it.label}</button></li>
                </Fragment>
              );
            })}
            {items.length === 0 && <li class="dock-none">Nothing to jump to here.</li>}
          </ul>
        </nav>
      )}
    </div>
  );
}
