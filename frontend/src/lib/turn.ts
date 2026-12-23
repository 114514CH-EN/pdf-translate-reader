/**
 * Turning pages: who does it at the moment, and what it looks like.
 *
 * The pages are real elements that change at once; a turn is drawn over them with copies of
 * what was there (and, for the paper look, of what comes), so text can be selected and the
 * next turn made without waiting for the last one to finish.
 */
export type TurnStyle = 'slide' | 'paper' | 'none';
export type Dir = 1 | -1;

let turner: ((dir: Dir) => void) | null = null;
/** The view that is paged right now takes the turns. Returns the undo. */
export function setTurner(fn: (dir: Dir) => void): () => void {
  turner = fn;
  return () => {
    if (turner === fn) turner = null;
  };
}
/** false: nothing is paged, the caller goes to the page its own way */
export function turnPage(dir: Dir): boolean {
  if (!turner) return false;
  turner(dir);
  return true;
}

/** One leaf of the open book: where it is, and how to make a copy of it. */
export interface Leaf {
  rect: DOMRect;
  copy: () => HTMLElement;
}

/** A copy of a page as it looks now (a cloned canvas is empty: its picture is drawn again). */
export function copyOf(el: HTMLElement): HTMLElement {
  const c = el.cloneNode(true) as HTMLElement;
  const from = el.querySelectorAll('canvas');
  c.querySelectorAll('canvas').forEach((to, i) => {
    try {
      if (from[i].width) to.getContext('2d')?.drawImage(from[i], 0, 0);
    } catch {
      /* the page underneath shows soon enough */
    }
  });
  // nothing may take the copy for the page
  for (const x of [c, ...Array.from(c.querySelectorAll<HTMLElement>('[data-page-no], [data-block-id]'))]) {
    x.removeAttribute('data-page-no');
    x.removeAttribute('data-block-id');
  }
  return c;
}

// the e-ink theme promises no animation
const reduced = () => document.documentElement.dataset.theme === 'eink' || (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
let running: (() => void) | null = null;
let lastTurn = 0;
/** Which style the next turn gets: none while turns follow each other quickly (a held key). */
export function styleNow(style: TurnStyle): TurnStyle {
  const now = performance.now();
  const quick = now - lastTurn < 160;
  lastTurn = now;
  return quick || reduced() ? 'none' : style;
}

/**
 * Draws a turn over `split`. `old`: the leaves before it (1 or 2, left to right), with the
 * copies already made; `fresh`: the leaves after it.
 */
export function drawTurn(split: HTMLElement, dir: Dir, style: TurnStyle, old: { rect: DOMRect; node: HTMLElement }[], fresh: () => Leaf[]): void {
  running?.();
  if (style === 'none' || !old.length) return;
  const base = split.getBoundingClientRect();
  const layer = document.createElement('div');
  layer.className = `turn-layer is-${style}`;
  layer.setAttribute('aria-hidden', 'true');
  const leaf = (rect: DOMRect, node: HTMLElement): HTMLElement => {
    const box = document.createElement('div');
    box.className = 'turn-leaf abs-view';
    Object.assign(box.style, { left: `${rect.left - base.left}px`, top: `${rect.top - base.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    box.append(node);
    layer.append(box);
    return box;
  };
  const anims: Animation[] = [];
  const end = () => {
    running = null;
    anims.forEach((a) => a.cancel());
    layer.remove();
  };
  running = end;

  if (style === 'slide') {
    for (const o of old) {
      anims.push(
        leaf(o.rect, o.node).animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-dir * 36}px)` }], {
          duration: 190,
          easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
          fill: 'forwards',
        }),
      );
    }
  } else {
    // forward: the right leaf lifts and falls to the left, where it shows the next left page
    const half = 210;
    const next = fresh();
    const pair = old.length === 2;
    const lifted = dir > 0 ? old[old.length - 1] : old[0];
    const resting = pair ? (dir > 0 ? old[0] : old[1]) : null;
    const landing = pair && next.length === 2 ? (dir > 0 ? next[0] : next[1]) : null;
    const shade = (box: HTMLElement, from: number, to: number, delay: number) => {
      const s = document.createElement('i');
      s.className = 'turn-shade';
      box.append(s);
      anims.push(s.animate([{ opacity: from }, { opacity: to }], { duration: half, delay, fill: 'both' }));
    };
    if (resting) leaf(resting.rect, resting.node);
    if (!pair && dir < 0 && next[0]) {
      // a single sheet comes back over the one that is there
      leaf(old[0].rect, old[0].node);
      const back = leaf(next[0].rect, next[0].copy());
      back.style.transformOrigin = 'left center';
      shade(back, 0.35, 0, 0);
      anims.push(back.animate([{ transform: 'rotateY(-92deg)' }, { transform: 'none' }], { duration: half * 1.7, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'both' }));
    } else {
      if (landing) {
        const down = leaf(landing.rect, landing.copy());
        down.style.transformOrigin = dir > 0 ? 'right center' : 'left center';
        shade(down, 0.3, 0, half);
        anims.push(
          down.animate([{ transform: `rotateY(${dir * 90}deg)` }, { transform: 'none' }], { duration: half, delay: half, easing: 'cubic-bezier(0.2, 0.7, 0.4, 1)', fill: 'both' }),
        );
      }
      const up = leaf(lifted.rect, lifted.node);
      up.style.transformOrigin = dir > 0 ? 'left center' : 'right center';
      shade(up, 0, 0.35, 0);
      anims.push(
        up.animate([{ transform: 'none' }, { transform: `rotateY(${-dir * 90}deg)` }], { duration: pair ? half : half * 1.5, easing: 'cubic-bezier(0.55, 0, 0.85, 0.5)', fill: 'both' }),
      );
    }
  }
  split.append(layer);
  void Promise.all(anims.map((a) => a.finished))
    .then(() => running === end && end())
    .catch(() => undefined);
}
