/**
 * Places in the document where the pet can stand: the top edges of pages, figures, tables,
 * note cards and the documents on the home page.
 *
 * A ledge is remembered as an element plus the part of it that is meant (a figure is a
 * stretch of its page), never as screen coordinates: the page scrolls, zooms and is drawn
 * anew, and whoever stands on it goes along.
 */
import { useTranslationStore } from '../stores/translation';

export type LedgeKind = 'page' | 'figure' | 'card' | 'text';

export interface Ledge {
  el: HTMLElement;
  kind: LedgeKind;
  /** the stretch of the element's width, and how far down its top edge is (0…1) */
  fx0: number;
  fx1: number;
  fy: number;
}

/** Where a ledge is right now. `y` counts from the bottom of the window, like the pet's own. */
export interface Edge {
  /** the whole stretch, seen or not */
  left: number;
  width: number;
  /** the part inside its pane */
  x0: number;
  x1: number;
  y: number;
}

const OPEN = '.pane:not([aria-hidden])';
const PAGES = `${OPEN} .pdf-page, ${OPEN} .abs-page`;
const THINGS = `${OPEN} .art-figure, ${OPEN} .art-table, ${OPEN} .flow-figure, ${OPEN} .book-paper, .note-item, .term-card, .home-card`;
const CLIP = '.book-window, .pdf-pane, .translation-pane, .sidebar, .home-view, .home';
/** narrower than this and nothing can stand there */
const MIN_W = 56;

function boxOf(l: Ledge): { r: DOMRect; c: DOMRect | null } | null {
  if (!l.el.isConnected) return null;
  const r = l.el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return null;
  return { r, c: l.el.closest(CLIP)?.getBoundingClientRect() ?? null };
}

/**
 * `floor`: a ledge closer to the bottom edge than that is no ledge. `room`: how much of its
 * pane must be left above it — or whoever stands there covers the toolbar.
 */
export function edgeOf(l: Ledge, floor: number, room: number): Edge | null {
  const b = boxOf(l);
  if (!b) return null;
  const { r, c } = b;
  const top = r.top + r.height * l.fy;
  if (top < (c ? c.top : 0) + room || top > (c ? c.bottom : window.innerHeight) - 6) return null;
  const y = window.innerHeight - top;
  if (y < floor + 20) return null;
  const left = r.left + r.width * l.fx0;
  const width = r.width * (l.fx1 - l.fx0);
  const x0 = Math.max(left, c ? c.left : 0, 0);
  const x1 = Math.min(left + width, c ? c.right : window.innerWidth, window.innerWidth);
  return x1 - x0 < MIN_W ? null : { left, width, x0, x1, y };
}

/** Everything one could stand on at the moment. */
export function findLedges(floor: number, room: number): Ledge[] {
  const out: Ledge[] = [];
  const add = (l: Ledge) => {
    if (edgeOf(l, floor, room)) out.push(l);
  };
  const data = useTranslationStore.getState().pages;
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(PAGES))) {
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) continue;
    add({ el, kind: 'page', fx0: 0, fx1: 1, fy: 0 });
    const page = data[Number(el.dataset.pageNo)];
    if (!page?.loaded || !page.width || !page.height) continue;
    const boxes = [
      ...page.blocks.filter((b) => (b.type === 'image' || b.type === 'table') && !b.meta?.user).map((b) => b.bbox),
      ...(page.figures ?? []).map((f) => f.bbox),
    ];
    for (const [a, top, z] of boxes) {
      // the same figure is often known twice, as a picture and as a region
      const fy = top / page.height;
      if (out.some((o) => o.el === el && o.kind === 'figure' && Math.abs(o.fy - fy) * page.height < 8 && a / page.width < o.fx1 && z / page.width > o.fx0)) continue;
      add({ el, kind: 'figure', fx0: Math.max(0, a / page.width), fx1: Math.min(1, z / page.width), fy });
    }
  }
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(THINGS))) {
    const what: LedgeKind = el.matches('.note-item, .term-card, .home-card') ? 'card' : el.matches('.book-paper') ? 'page' : 'figure';
    add({ el, kind: what, fx0: 0, fx1: 1, fy: 0 });
  }
  return out;
}

/** The highest ledge under these feet (`y` from the bottom), if any. */
export function under(edges: { l: Ledge; e: Edge }[], cx: number, y: number): { l: Ledge; e: Edge } | null {
  let best: { l: Ledge; e: Edge } | null = null;
  for (const it of edges) {
    if (cx < it.e.x0 + 4 || cx > it.e.x1 - 4 || it.e.y > y + 2) continue;
    if (!best || it.e.y > best.e.y) best = it;
  }
  return best;
}

/** where there is text to read at the moment */
function textsInSight(): DOMRect[] {
  return Array.from(document.querySelectorAll<HTMLElement>(`${OPEN} [data-block-id], ${OPEN} .book-foot`))
    .filter((el) => !el.matches('.abs-page-anchor, .abs-image, .abs-hidden, .is-hidden'))
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 2 && r.height > 2 && r.bottom > 0 && r.top < window.innerHeight);
}

/**
 * Places along the bottom edge (left edges, px) where it stands in nobody's way. Best are
 * the strips no text runs through at any height — between the panes, the margins — because
 * scrolling brings no text there either; next, places that are free just now.
 */
export function floorSpots(size: number, tall: number, floor: number): { x: number; w: number }[] {
  // during the review the floor is the window sill: between the things on it
  const sill = Array.from(document.querySelectorAll<HTMLElement>('.rv :is(.rv-books, .rv-plant, .rv-box, .rv-foot button)'))
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0);
  if (document.querySelector('.rv')) {
    const free: { x: number; w: number }[] = [];
    for (let x = 8; x <= window.innerWidth - size - 14; x += 12)
      if (!sill.some((r) => r.right > x + size * 0.12 && r.left < x + size * 0.88)) free.push({ x, w: 1 });
    return free;
  }
  const texts = textsInSight();
  const things = Array.from(document.querySelectorAll<HTMLElement>('.sidebar :is(input, textarea, button, .note-item, .term-card, .ol-item)')).map((el) => el.getBoundingClientRect());
  const top = window.innerHeight - floor - tall;
  const body = size * 0.64;
  const side = (size - body) / 2;
  const out: { x: number; w: number }[] = [];
  for (let x = 8; x <= window.innerWidth - size - 14; x += 12) {
    const a = x + side;
    const z = a + body;
    const beside = (r: DOMRect) => r.right > a && r.left < z;
    if (things.some((r) => r.width > 0 && beside(r) && r.bottom > top)) continue;
    const over = texts.filter(beside);
    if (!over.length) out.push({ x, w: 4 });
    else if (!over.some((r) => r.bottom > top)) out.push({ x, w: 1 });
  }
  return out;
}

/**
 * A spot where it can stand by its own choice: on a ledge, its whole body inside the pane
 * and no text behind it. `tall` is how high it is. Null when there is none.
 */
export function freeSpot(size: number, tall: number, floor: number, from: { x: number; y: number }, rand: () => number = Math.random): { ledge: Ledge; f: number } | null {
  const texts = textsInSight();
  const bars = Array.from(document.querySelectorAll<HTMLElement>('.toolbar, .tabbar, .doc-tabs, .jump-back, .sel-card')).map((el) => el.getBoundingClientRect());
  const body = size * 0.7;
  const spots: { ledge: Ledge; f: number; w: number }[] = [];
  for (const ledge of findLedges(floor, tall * 0.5)) {
    if (ledge.kind === 'card') continue; // cards are for clicking: it goes there only when put there
    const e = edgeOf(ledge, floor, tall * 0.5);
    if (!e) continue;
    const top = window.innerHeight - e.y - tall;
    const bottom = window.innerHeight - e.y - 2;
    const clip = ledge.el.closest(CLIP)?.getBoundingClientRect();
    if (clip && top < clip.top - tall * 0.12) continue;
    for (let cx = e.x0 + body * 0.55; cx <= e.x1 - body * 0.55; cx += 22) {
      const a = cx - body / 2;
      const z = cx + body / 2;
      const hits = (r: DOMRect) => r.left < z && r.right > a && r.top < bottom && r.bottom > top;
      if (texts.some(hits) || bars.some(hits)) continue;
      const far = Math.hypot(cx - size / 2 - from.x, e.y - from.y);
      if (far < 60) continue;
      // figures are the better seats; not right across the window if there is something nearer
      spots.push({ ledge, f: (cx - e.left) / e.width, w: (ledge.kind === 'figure' ? 3 : 1) / (1 + far / 500) });
    }
  }
  let r = rand() * spots.reduce((s, x) => s + x.w, 0);
  for (const s of spots) {
    r -= s.w;
    if (r <= 0) return s;
  }
  return null;
}

/** The text block with this id in a pane that is open; `pane` prefers one of the two. */
export function blockEl(id: string, pane?: 'src' | 'tgt'): HTMLElement | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>(`${OPEN} [data-block-id="${CSS.escape(id)}"]`)).filter((el) => el.getBoundingClientRect().height > 1);
  const want = pane === 'src' ? '.pdf-pane' : '.translation-pane';
  return (pane && all.find((el) => el.closest(want))) || all[0] || null;
}
