import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { api } from '../api/client';
import { adapterOf } from '../lib/paneAdapter';
import { useDocStore } from '../stores/doc';
import { pagedKind, useViewStore, type Panes } from '../stores/view';
import { pageAtTop, pageByNo } from './useSyncScroll';

/** A place in a document: a page and how far down it the top edge of the pane is (0..1). */
interface Spot {
  page: number;
  frac: number;
}
type Side = 'left' | 'right';

interface Run {
  target: Spot;
  /** the pane that is put on the spot; the other one follows it through the scroll sync */
  lead: Side;
  /** opening a document: wait for its pages however long they take */
  opening: boolean;
  /** opened at a place somebody asked for, not where it was left */
  asked: boolean;
  /** the panes had their pages at least once */
  ready: boolean;
  /** the reader scrolled one pane while the other was still loading: go where they went */
  follow: Side | null;
  since: number;
  calm: number;
  timer: number;
}

const TICK = 60;
const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' ']);
const shown = (panes: Panes, side: Side) => (side === 'left' ? panes !== 'tgt' : panes !== 'src');
const mainSide = (panes: Panes): Side => (panes === 'tgt' ? 'right' : 'left');

function spotOf(el: HTMLElement | null): Spot | null {
  if (!el || el.clientHeight === 0) return null;
  const own = adapterOf(el);
  if (own) return own.get();
  const pos = pageAtTop(el);
  return pos && Number(pos.page) > 0 ? { page: Number(pos.page), frac: pos.frac } : null;
}

/**
 * The one place that keeps the reader where they are.
 *
 * - opening a document: back to where it was left, once its pages exist
 * - zoom, 原文 / 双栏 / 译文, 整页 / 逐句, edit mode, window or panel size: every page changes height, so
 *   the same scroll offset would be another page; go back to the same spot instead
 * - page jumps: hold the target while the pages around it load and grow
 * - remembers the position while reading, from whichever pane is shown
 *
 * Any scrolling by the reader ends it at once.
 */
export function useKeepPlace(
  leftRef: RefObject<HTMLElement | null>,
  rightRef: RefObject<HTMLElement | null>,
  swap: string,
): void {
  const docId = useDocStore((s) => s.activeId);
  const detailReady = useDocStore((s) => !!s.detail && String(s.detail.id) === String(s.activeId));
  const hasPages = useViewStore((s) => s.pageCount > 0);
  const zoom = useViewStore((s) => s.zoom);
  const panes = useViewStore((s) => s.panes);
  const mode = useViewStore((s) => s.mode);
  const leftPanePct = useViewStore((s) => s.leftPanePct);
  const pageNavSeq = useViewStore((s) => s.pageNavSeq);

  const run = useRef<Run | null>(null);
  const spots = useRef<Record<Side, Spot | null>>({ left: null, right: null });
  /** the document whose place is known: before that nothing may be saved over the stored one */
  const placed = useRef<string | null>(null);
  const saver = useRef({ timer: 0, last: '' });
  const el = (side: Side) => (side === 'left' ? leftRef.current : rightRef.current);

  const save = (id: string | null) => {
    window.clearTimeout(saver.current.timer);
    if (!id || placed.current !== id) return;
    const spot = spots.current[mainSide(useViewStore.getState().panes)];
    if (!spot) return;
    const key = `${id}:${spot.page}:${spot.frac.toFixed(3)}`;
    if (key === saver.current.last) return;
    saver.current.last = key;
    void api.savePosition(id, spot.page, spot.frac).catch(() => undefined);
  };
  const looks = useRef<Record<Side, number>>({ left: 0, right: 0 });
  /** Note where a pane is now. */
  const look = (side: Side) => {
    if (run.current || placed.current !== useDocStore.getState().activeId) return;
    const spot = spotOf(el(side));
    if (!spot) return;
    spots.current[side] = spot;
    saveSoon();
  };
  /** A look still waiting would measure the changed layout. */
  const dropLooks = () => {
    for (const s of ['left', 'right'] as Side[]) {
      window.clearTimeout(looks.current[s]);
      looks.current[s] = 0;
    }
  };
  const saveSoon = () => {
    const id = useDocStore.getState().activeId;
    window.clearTimeout(saver.current.timer);
    saver.current.timer = window.setTimeout(() => save(id), 900);
  };

  const stop = () => {
    if (run.current) window.clearTimeout(run.current.timer);
    run.current = null;
  };
  const finish = () => {
    const r = run.current;
    stop();
    if (!r) return;
    placed.current = useDocStore.getState().activeId;
    const other: Side = r.lead === 'left' ? 'right' : 'left';
    spots.current[r.lead] = r.target; // not re-measured: rounding would creep with every zoom
    spots.current[other] = shown(useViewStore.getState().panes, other) ? spotOf(el(other)) ?? r.target : r.target;
    saveSoon();
  };

  /** Move the lead pane onto the target and let the other follow. false: pages not there yet. */
  const place = (r: Run): boolean => {
    const now = useViewStore.getState().panes;
    if (!shown(now, r.lead)) r.lead = mainSide(now);
    for (const side of ['left', 'right'] as Side[]) {
      if (!shown(now, side)) continue;
      const pane = el(side);
      if (adapterOf(pane)) continue; // asked below
      const page = pane && pageByNo(pane, String(r.target.page));
      if (!pane || !page || pane.clientHeight === 0 || page.getBoundingClientRect().height < 20) return false;
    }
    if (r.follow && !r.ready) {
      const went = spotOf(el(r.follow));
      if (went) {
        r.target = went;
        r.lead = r.follow;
      }
    }
    const pane = el(r.lead);
    if (!pane) return false;
    const own = adapterOf(pane);
    if (own) {
      if (!own.set(r.target)) return false;
      r.calm += 1;
      return true;
    }
    const page = pageByNo(pane, String(r.target.page))!;
    const box = page.getBoundingClientRect();
    const top = box.top - pane.getBoundingClientRect().top + pane.scrollTop;
    // the very top of a page keeps a little margin above it
    let want = r.target.frac > 0 ? top + r.target.frac * box.height - 1 : top - 8;
    if (pagedKind(useViewStore.getState()) === 'page') {
      // one page to a screen: centred when it fits, else somewhere between its two ends
      const room = pane.clientHeight - box.height;
      want = room >= 20 ? top - room / 2 : Math.min(Math.max(want, top - 10), top + box.height + 10 - pane.clientHeight);
    }
    const max = pane.scrollHeight - pane.clientHeight;
    const next = Math.min(Math.max(want, 0), Math.max(max, 0));
    if (Math.abs(pane.scrollTop - next) > 1.5) {
      pane.scrollTop = next;
      r.calm = 0;
    } else r.calm += 1;
    if (now === 'both') pane.dispatchEvent(new Event('scroll')); // the sync brings the other pane along
    return true;
  };

  const tick = () => {
    const r = run.current;
    if (!r) return;
    if (place(r)) {
      if (!r.ready) {
        r.ready = true;
        r.since = performance.now();
        if (r.opening && !r.asked && r.target.page > 1 && !r.follow) {
          useViewStore.getState().toast(`已回到上次阅读的第 ${r.target.page} 页`, 'info');
        }
      }
      // a page of 逐句对照 grows when its text arrives
      const now = useViewStore.getState().panes;
      const right = shown(now, 'right') ? el('right') : null;
      if (right && pageByNo(right, String(r.target.page))?.dataset.measured === '0') r.calm = 0;
      if (r.calm >= 5 || performance.now() - r.since > 4000) {
        finish();
        return;
      }
    } else if (!r.opening && performance.now() - r.since > 60000) {
      stop();
      return;
    }
    r.timer = window.setTimeout(tick, TICK);
  };

  const hold = (target: Spot, lead: Side, opening = false, asked = false) => {
    stop();
    dropLooks();
    run.current = { target, lead, opening, asked, ready: false, follow: null, since: performance.now(), calm: 0, timer: 0 };
    const view = useViewStore.getState();
    if (view.currentPage !== target.page) view.setPage(target.page); // the pages to load
    tick();
  };

  /** Pages changed size: back to the spot, whatever the scroll offset says now. */
  const keep = () => {
    const r = run.current;
    if (r) {
      // already on the way somewhere (适合宽度 refits a moment after the change that caused it)
      r.calm = 0;
      if (r.ready) {
        r.since = performance.now();
        place(r);
      }
      return;
    }
    if (!placed.current || placed.current !== useDocStore.getState().activeId) return;
    const now = useViewStore.getState().panes;
    // stay with a pane that was on screen before and still is: it knows best where one was
    const was = prevPanes.current;
    const lead = (shown(now, mainSide(was)) ? mainSide(was) : shown(was, 'right') && shown(now, 'right') ? 'right' : mainSide(now)) as Side;
    const spot = (shown(was, lead) ? spots.current[lead] : null) ?? spots.current[mainSide(was)];
    if (spot) hold(spot, lead);
  };
  const prevPanes = useRef(panes);
  const api_ = useRef({ hold, keep, save, look, dropLooks, stop });
  api_.current = { hold, keep, save, look, dropLooks, stop };

  // ---- opening a document ----
  useLayoutEffect(() => {
    api_.current.stop();
    api_.current.dropLooks();
    placed.current = null;
    spots.current = { left: null, right: null };
    return () => api_.current.save(docId); // leaving it: where it was left
  }, [docId]);
  useEffect(() => {
    if (!docId || !detailReady || !hasPages || placed.current === docId || run.current) return;
    const detail = useDocStore.getState().detail;
    const count = useViewStore.getState().pageCount;
    const at = useViewStore.getState().openAt;
    if (at && at.docId === docId) {
      useViewStore.setState({ openAt: null });
      api_.current.hold({ page: Math.min(Math.max(at.page, 1), count), frac: at.frac }, mainSide(useViewStore.getState().panes), true, true);
      return;
    }
    const page = Math.min(Math.max(detail?.last_page ?? 1, 1), count);
    const frac = detail?.last_frac ?? 0;
    api_.current.hold({ page, frac: page === 1 && frac <= 0.02 ? 0 : frac }, mainSide(useViewStore.getState().panes), true);
  }, [docId, detailReady, hasPages]);

  // ---- the layout changed (before the browser paints, so nothing jumps) ----
  useLayoutEffect(() => {
    api_.current.keep();
    prevPanes.current = panes;
  }, [zoom, panes, mode, leftPanePct, swap]);
  useEffect(() => {
    // window, side panel, thumbnails: the text of 逐句对照 wraps differently
    const split = document.querySelector<HTMLElement>('.split');
    if (!docId || !split) return;
    let width = split.clientWidth;
    const ro = new ResizeObserver(() => {
      if (split.clientWidth === width) return;
      width = split.clientWidth;
      api_.current.keep();
    });
    ro.observe(split);
    return () => ro.disconnect();
  }, [docId]);

  // ---- page jumps: the panes have scrolled already; hold it while pages load ----
  const seenNav = useRef(pageNavSeq);
  useEffect(() => {
    if (pageNavSeq === seenNav.current) return;
    seenNav.current = pageNavSeq;
    if (!docId) return;
    const view = useViewStore.getState();
    api_.current.hold({ page: view.navPage, frac: view.navFrac }, mainSide(view.panes));
  }, [pageNavSeq, docId]);

  // ---- the reader scrolls ----
  useEffect(() => {
    const onScroll = (e: Event) => {
      const side: Side | null = e.target === leftRef.current ? 'left' : e.target === rightRef.current ? 'right' : null;
      if (!side || run.current || placed.current !== useDocStore.getState().activeId) return;
      // measuring the page on every scroll frame shows in fast scrolling: ten times a second will do
      if (looks.current[side]) return;
      looks.current[side] = window.setTimeout(() => {
        looks.current[side] = 0;
        api_.current.look(side);
      }, 100);
    };
    const onInput = (e: Event) => {
      const r = run.current;
      if (!r) return;
      if (e instanceof KeyboardEvent && (!SCROLL_KEYS.has(e.key) || (e.target as HTMLElement).closest?.('input, textarea, [contenteditable="true"]'))) return;
      const at = e.target as Node;
      const side: Side | null = leftRef.current?.contains(at) ? 'left' : rightRef.current?.contains(at) ? 'right' : null;
      if (!side && !(e instanceof KeyboardEvent)) return;
      if (!r.ready) {
        if (side && e.type !== 'pointerdown') r.follow = side;
        return;
      }
      api_.current.stop();
      placed.current = useDocStore.getState().activeId;
      for (const s of ['left', 'right'] as Side[]) spots.current[s] = spotOf(s === 'left' ? leftRef.current : rightRef.current) ?? r.target;
    };
    const onLeave = () => {
      for (const s of ['left', 'right'] as Side[]) if (looks.current[s]) api_.current.look(s);
      api_.current.save(useDocStore.getState().activeId);
    };
    document.addEventListener('scroll', onScroll, true);
    for (const t of ['wheel', 'touchmove', 'pointerdown', 'keydown']) document.addEventListener(t, onInput, { capture: true, passive: true });
    window.addEventListener('beforeunload', onLeave);
    return () => {
      document.removeEventListener('scroll', onScroll, true);
      for (const t of ['wheel', 'touchmove', 'pointerdown', 'keydown']) document.removeEventListener(t, onInput, true);
      window.removeEventListener('beforeunload', onLeave);
      api_.current.stop();
    };
  }, [leftRef, rightRef]);
}

/** Runs the hook in a component of its own, so a zoom step does not re-render the whole app. */
export function KeepPlace(props: {
  leftRef: RefObject<HTMLElement | null>;
  rightRef: RefObject<HTMLElement | null>;
  /** changes when a pane is swapped for another one (original PDF ⇄ editable original) */
  swap: string;
}) {
  useKeepPlace(props.leftRef, props.rightRef, props.swap);
  return null;
}
