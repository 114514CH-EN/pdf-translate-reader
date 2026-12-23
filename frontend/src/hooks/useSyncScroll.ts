import { useEffect, useRef, type RefObject } from 'react';
import { adapterOf } from '../lib/paneAdapter';
import { useViewStore } from '../stores/view';

/** Scroll a page element ([data-page-no]) into view inside a scroll container. */
export function scrollPageIntoView(
  container: HTMLElement,
  pageNo: number,
  behavior: ScrollBehavior = 'smooth',
  frac: number = useViewStore.getState().navFrac,
): boolean {
  const target = container.querySelector<HTMLElement>(`[data-page-no="${pageNo}"]`);
  if (!target) return false;
  const r = target.getBoundingClientRect();
  const delta = r.top - container.getBoundingClientRect().top;
  // frac > 0: a remembered position inside the page; 0: page top with a little margin
  const offset = frac > 0 ? frac * r.height : -8;
  container.scrollTo({ top: container.scrollTop + delta + offset, behavior });
  return true;
}

/*
 * Pages of a pane, kept per pane and recomputed only when its elements change: with a few
 * hundred pages, querying and measuring every page on every scroll frame made long
 * documents scroll worse the further one read.
 */
const pageCache = new WeakMap<HTMLElement, { list: HTMLElement[]; dirty: boolean; mo: MutationObserver }>();

/** Outermost [data-page-no] elements of a pane (PdfPane nests a page inside its slot), in order. */
function pageElements(container: HTMLElement): HTMLElement[] {
  let c = pageCache.get(container);
  if (!c) {
    const entry = { list: [] as HTMLElement[], dirty: true, mo: null as unknown as MutationObserver };
    entry.mo = new MutationObserver(() => {
      entry.dirty = true;
    });
    // pages come and go as children of the pane's column (or of the pane itself)
    entry.mo.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-page-no'] });
    pageCache.set(container, entry);
    c = entry;
  }
  if (c.dirty) {
    // use the innermost page box (slot padding/margins would skew the fraction)
    c.list = Array.from(container.querySelectorAll<HTMLElement>('[data-page-no]'))
      .filter((el) => !el.parentElement?.closest('[data-page-no]'))
      .map((el) => el.querySelector<HTMLElement>('[data-page-no]') ?? el);
    c.dirty = false;
  }
  return c.list;
}

/** Index of the first page whose bottom is below y (pages are stacked top to bottom). */
function firstBelow(pages: HTMLElement[], y: number): number {
  let lo = 0;
  let hi = pages.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pages[mid].getBoundingClientRect().bottom > y) {
      ans = mid;
      hi = mid - 1;
    } else lo = mid + 1;
  }
  return ans;
}

/** Page under the viewport's top edge (+ fractional position inside that page). */
export function pageAtTop(container: HTMLElement): { page: string; frac: number; above: number } | null {
  const top = container.getBoundingClientRect().top + 1;
  const pages = pageElements(container);
  const i = firstBelow(pages, top);
  if (i < 0) return null;
  const el = pages[i];
  const r = el.getBoundingClientRect();
  const frac = r.height > 0 ? Math.min(Math.max((top - r.top) / r.height, 0), 1) : 0;
  // viewport top inside the gap above this page: keep that pixel offset too
  return { page: el.dataset.pageNo ?? '', frac, above: Math.max(0, r.top - top) };
}

/** Page whose box contains the point `frac` of the way down the viewport (else the nearest). */
export function pageAtFraction(container: HTMLElement, frac: number): string | null {
  const c = container.getBoundingClientRect();
  const y = c.top + c.height * frac;
  const pages = pageElements(container);
  if (!pages.length) return null;
  let i = firstBelow(pages, y);
  if (i < 0) i = pages.length - 1;
  const r = pages[i].getBoundingClientRect();
  if (r.top > y && i > 0) {
    // y is in the gap above page i: the nearer of the two pages around it
    const prev = pages[i - 1].getBoundingClientRect();
    if (y - prev.bottom < r.top - y) i -= 1;
  }
  return pages[i].dataset.pageNo ?? null;
}

/** The page element of a pane with this number. */
export function pageByNo(container: HTMLElement, no: string): HTMLElement | null {
  const pages = pageElements(container);
  const n = Number(no);
  // pages are numbered in order: look where it should be first
  const guess = pages[n - 1];
  if (guess?.dataset.pageNo === no) return guess;
  return pages.find((el) => el.dataset.pageNo === no) ?? null;
}

/**
 * Bidirectional scroll sync between two scroll containers.
 *
 * Primary mapping is geometric: the page under the top edge of the source pane
 * and the fraction scrolled through it are reproduced in the target pane. Both
 * panes in 整页预览 render pages with the same aspect ratio and zoom, so this is
 * exact (the old block-anchor mapping drifted wherever blocks were missing).
 * In 逐句对照 (page heights differ) the topmost shared block anchor refines it.
 */
export function useSyncScroll(
  leftRef: RefObject<HTMLElement | null>,
  rightRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  rebind?: unknown,
): void {
  const lockUntil = useRef(0);
  const lockedTarget = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let raf = 0;

    const topAnchor = (container: HTMLElement, page: HTMLElement): HTMLElement | null => {
      const cRect = container.getBoundingClientRect();
      let best: HTMLElement | null = null;
      let bestDist = Infinity;
      // only the blocks of the page at the top and the next one, not every block of the pane
      const next = page.closest('[data-page-no]')?.nextElementSibling;
      const blocks = [
        ...Array.from(page.querySelectorAll<HTMLElement>('[data-block-id]')),
        ...(next ? Array.from(next.querySelectorAll<HTMLElement>('[data-block-id]')) : []),
      ];
      blocks.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.bottom <= cRect.top + 2 || r.top >= cRect.bottom - 2) return;
        const dist = r.top - cRect.top;
        if (dist >= -2 && dist < bestDist) {
          bestDist = dist;
          best = el;
        }
      });
      return best;
    };

    const sync = (src: HTMLElement, dst: HTMLElement) => {
      // ignore the scroll event produced by our own programmatic scroll
      if (Date.now() < lockUntil.current && lockedTarget.current === src) return;
      const pos = pageAtTop(src);
      if (!pos) return;
      const dstPage = pageByNo(dst, pos.page);
      const srcPage = pageByNo(src, pos.page);
      if (!dstPage || !srcPage) return;
      const dRect = dst.getBoundingClientRect();
      const sr = srcPage.getBoundingClientRect();
      const dr = dstPage.getBoundingClientRect();
      const sameShape = Math.abs(sr.height / Math.max(sr.width, 1) - dr.height / Math.max(dr.width, 1)) < 0.03;

      let targetTop: number | null = null;
      if (!sameShape) {
        // flow view: align the topmost block both panes know about
        const anchor = topAnchor(src, srcPage);
        const id = anchor?.dataset.blockId;
        const dAnchor = id ? dst.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(id)}"]`) : null;
        if (anchor && dAnchor) {
          const off = anchor.getBoundingClientRect().top - src.getBoundingClientRect().top;
          targetTop = dAnchor.getBoundingClientRect().top - dRect.top + dst.scrollTop - off;
        }
      }
      if (targetTop === null) {
        targetTop = dr.top - dRect.top + dst.scrollTop + pos.frac * dr.height - pos.above - 1;
      }
      const next = Math.max(0, Math.round(targetTop));
      if (Math.abs(dst.scrollTop - next) < 1) return;
      lockUntil.current = Date.now() + 80;
      lockedTarget.current = dst;
      dst.scrollTop = next;
    };

    // Delegated (capture) listener: pane elements are swapped when the PDF
    // finishes loading or the view mode changes, so refs are resolved per event.
    const onScroll = (e: Event) => {
      const left = leftRef.current;
      const right = rightRef.current;
      if (!left || !right) return;
      const src = e.target === left ? left : e.target === right ? right : null;
      if (!src || raf || adapterOf(src)) return;
      const dst = src === left ? right : left;
      raf = requestAnimationFrame(() => {
        raf = 0;
        // read before writing: measuring after moving the other pane would lay the page out twice
        // either pane drives the current page (lazy loading/virtualisation follow it)
        const mid = pageAtFraction(src, 0.5);
        sync(src, dst);
        if (mid) {
          const n = Number(mid);
          if (n > 0) useViewStore.getState().followPage(n);
        }
      });
    };

    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener('scroll', onScroll, { capture: true });
      if (raf) cancelAnimationFrame(raf);
    };
  }, [enabled, leftRef, rightRef, rebind]);
}
