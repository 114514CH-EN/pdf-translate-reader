/**
 * 翻页: reading a page (or a spread) at a time.
 *
 * In 整页预览 the panes keep their pages stacked as before, each given at least the height of
 * the window, so "turning" is a jump to the next one and everything that follows the scroll
 * position (highlights, thumbnails, loading, the remembered place) goes on working. A page
 * enlarged beyond the window is read down first, then turned. The e-book (BookPane) turns its
 * own columns; the wheel, keys, edges and swipes here serve both.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { pageByNo } from '../hooks/useSyncScroll';
import { copyOf, drawTurn, setTurner, styleNow, turnPage, type Dir, type Leaf } from '../lib/turn';
import { useTranslationStore } from '../stores/translation';
import { pagedKind, useViewStore } from '../stores/view';
import { Icon } from './Icon';

const GAP = 10; // px above and below a page that fills the window

/** The stretch of a pane that belongs to one page: the page with the space that centres it. */
function slotOf(pane: HTMLElement, page: number): { box: HTMLElement; top: number; height: number } | null {
  const box = pageByNo(pane, String(page));
  if (!box) return null;
  const r = box.getBoundingClientRect();
  const m = Math.max(GAP, (pane.clientHeight - r.height) / 2);
  return { box, top: r.top - pane.getBoundingClientRect().top + pane.scrollTop - m, height: r.height + 2 * m };
}

let endNote = 0;
/** Said once in a while, not with every further key press. */
export function sayEnd(dir: Dir): void {
  if (Date.now() - endNote < 4000) return;
  endNote = Date.now();
  useViewStore.getState().toast(dir > 0 ? '已经是最后一页了' : '已经是第一页了');
}

const NOT_KEYS = 'input, textarea, select, button, a[href], [role="button"], [role="dialog"], [role="menu"], [contenteditable="true"], .modal';
const PAGE_BOX = '.pdf-page, .abs-page';

export function PagedReader({ leftRef, rightRef }: { leftRef: RefObject<HTMLElement | null>; rightRef: RefObject<HTMLElement | null> }) {
  const kind = useViewStore(pagedKind);
  const panes = useViewStore((s) => s.panes);
  const zoom = useViewStore((s) => s.zoom);
  const pageCount = useViewStore((s) => s.pageCount);
  const pageW = useTranslationStore((s) => s.pages[1]?.width ?? 595);
  const [split, setSplit] = useState<HTMLElement | null>(null);
  useEffect(() => setSplit(document.querySelector<HTMLElement>('.split')), []);

  // ---- two pages side by side when one pane has the room ----
  useEffect(() => {
    if (!split) return;
    const measure = () => {
      const on = kind === 'page' && panes !== 'both' && pageCount > 1 && 2 * pageW * zoom + 12 <= split.clientWidth;
      if (on !== useViewStore.getState().spread) useViewStore.setState({ spread: on });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(split);
    return () => ro.disconnect();
  }, [split, kind, panes, zoom, pageW, pageCount]);
  const spread = useViewStore((s) => s.spread);
  const currentPage = useViewStore((s) => s.currentPage);
  useEffect(() => {
    if (kind === 'book') return; // it says itself
    const other = spread ? (currentPage % 2 ? currentPage + 1 : currentPage - 1) : 0;
    useViewStore.setState({ alsoShown: other > 0 && other <= pageCount ? [other] : [] });
  }, [kind, spread, currentPage, pageCount]);

  // ---- turning whole pages ----
  useEffect(() => {
    if (kind !== 'page' || !split) return;
    const shown = () => [leftRef.current, rightRef.current].filter((p): p is HTMLElement => !!p && p.clientHeight > 0 && p.clientWidth > 0);
    const leaves = (): Leaf[] => {
      const { currentPage: n, spread: two, pageCount: count } = useViewStore.getState();
      const first = two && n % 2 === 0 ? n - 1 : n;
      const out: Leaf[] = [];
      for (const pane of shown()) {
        for (const p of two ? [first, first + 1] : [first]) {
          const box = p <= count ? pageByNo(pane, String(p)) : null;
          if (box) out.push({ rect: box.getBoundingClientRect(), copy: () => copyOf(box) });
        }
      }
      return out;
    };
    return setTurner((dir) => {
      const view = useViewStore.getState();
      const list = shown();
      if (!list.length) return;
      const step = view.spread ? 2 : 1;
      const first = view.spread && view.currentPage % 2 === 0 ? view.currentPage - 1 : view.currentPage;
      const lead = list[0];
      const slot = slotOf(lead, first);
      if (slot && slot.height > lead.clientHeight + 2) {
        // more of this page above or below: that first
        const room = dir > 0 ? slot.top + slot.height - lead.clientHeight - lead.scrollTop : lead.scrollTop - slot.top;
        if (room > 6) {
          const by = Math.min(room, lead.clientHeight * 0.88) * dir;
          lead.scrollTo({ top: lead.scrollTop + by, behavior: styleNow(view.turnStyle) === 'none' ? 'auto' : 'smooth' });
          return;
        }
      }
      const to = first + dir * step;
      if (to < 1 || to > view.pageCount) {
        sayEnd(dir);
        return;
      }
      const target = slotOf(lead, to);
      const fits = !target || target.height <= lead.clientHeight + 2;
      const style = styleNow(view.turnStyle);
      const old = style === 'none' ? [] : leaves().map((l) => ({ rect: l.rect, node: l.copy() }));
      for (const pane of list) {
        const s = slotOf(pane, to);
        if (s) pane.scrollTop = dir > 0 || fits ? s.top : s.top + s.height - pane.clientHeight;
      }
      view.requestPageNav(to, dir > 0 || fits ? 0 : 0.999);
      drawTurn(split, dir, fits ? style : style === 'none' ? 'none' : 'slide', old, leaves);
    });
  }, [kind, split, leftRef, rightRef]);

  // ---- wheel, keys, a click beside the page, a swipe ----
  const wheel = useRef({ t: 0, abs: 0, low: 0, armed: true, moved: 0, turned: 0 });
  useEffect(() => {
    if (!kind || !split) return;
    const paneOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>('.pane .pdf-pane, .pane .translation-pane') : null);
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      const pane = paneOf(e.target);
      if (!pane) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? pane.clientHeight : 1;
      const dy = e.deltaY * unit;
      const dx = e.deltaX * unit;
      const now = performance.now();
      const w = wheel.current;
      if (kind === 'page') {
        if (Math.abs(dx) > Math.abs(dy) && pane.scrollWidth > pane.clientWidth + 2) {
          pane.scrollLeft += dx;
          return;
        }
        // an enlarged page scrolls to its end first
        const { currentPage: n, spread: two } = useViewStore.getState();
        const slot = slotOf(pane, two && n % 2 === 0 ? n - 1 : n);
        if (slot && slot.height > pane.clientHeight + 2) {
          const lo = slot.top;
          const hi = slot.top + slot.height - pane.clientHeight;
          const to = Math.min(Math.max(pane.scrollTop + dy, lo), hi);
          if (Math.abs(to - pane.scrollTop) > 1) {
            pane.scrollTop = to;
            w.moved = now;
            w.t = now;
            w.armed = false;
            return;
          }
        }
      }
      const d = Math.abs(dy) >= Math.abs(dx) ? dy : dx;
      const abs = Math.abs(d);
      if (abs < 2) return;
      // One gesture, one turn. A touchpad goes on sending smaller and smaller steps after the
      // fingers are gone; a new gesture is a pause, or steps that grow again (not in the first
      // moments, when the same push is still gathering speed). Notches of a mouse wheel are all
      // alike and large, and each may turn, a few a second.
      const pause = now - w.t > 140;
      const early = now - w.turned < 250 || now - w.moved < 250;
      const grows = !early && abs > w.low * 1.5 + 10;
      const times = Math.max(abs, w.abs) / Math.max(1, Math.min(abs, w.abs));
      const notch = abs >= 50 && Math.abs(times - Math.round(times)) < 0.005 && now - w.turned > 320 && now - w.moved > 320;
      if (pause || grows || notch) w.armed = true;
      w.t = now;
      w.abs = abs;
      w.low = early || w.armed ? abs : Math.min(w.low, abs);
      if (!w.armed || abs < 6 || now - w.turned < 130) return;
      w.armed = false;
      w.turned = now;
      turnPage(d > 0 ? 1 : -1);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement | null)?.closest?.(NOT_KEYS)) return;
      const view = useViewStore.getState();
      if (view.settingsOpen || view.homeOpen || view.paperSearch.open) return;
      const dir: Dir | 0 =
        e.key === 'PageDown' || e.key === 'ArrowDown' || (e.key === ' ' && !e.shiftKey) ? 1 : e.key === 'PageUp' || e.key === 'ArrowUp' || e.key === ' ' ? -1 : 0;
      if (dir) turnPage(dir);
      else if (e.key === 'Home') view.jumpPage(1);
      else if (e.key === 'End') view.jumpPage(view.pageCount);
      else return;
      e.preventDefault();
    };
    let down: { x: number; y: number; id: number } | null = null;
    let finger = { x: 0, y: 0 };
    const onDown = (e: PointerEvent) => {
      down = e.button === 0 && paneOf(e.target) ? { x: e.clientX, y: e.clientY, id: e.pointerId } : null;
      finger = { x: e.clientX, y: e.clientY };
    };
    // the panes take no touch scrolling of their own (it would stop between two pages): a finger
    // moves an enlarged page, inside that page
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' || !down || down.id !== e.pointerId || kind !== 'page') return;
      const pane = paneOf(e.target);
      if (!pane) return;
      const { currentPage: n, spread: two } = useViewStore.getState();
      const slot = slotOf(pane, two && n % 2 === 0 ? n - 1 : n);
      if (slot && slot.height > pane.clientHeight + 2) {
        const to = pane.scrollTop - (e.clientY - finger.y);
        pane.scrollTop = Math.min(Math.max(to, slot.top), slot.top + slot.height - pane.clientHeight);
      }
      pane.scrollLeft -= e.clientX - finger.x;
      finger = { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent) => {
      const d = down;
      down = null;
      if (!d || d.id !== e.pointerId) return;
      const pane = paneOf(e.target);
      if (!pane || window.getSelection()?.toString()) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      const wide = kind === 'page' && pane.scrollWidth > pane.clientWidth + 2; // there a swipe moves the page
      if (e.pointerType === 'touch' && !wide && Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) {
        turnPage(dx < 0 ? 1 : -1);
        return;
      }
      if (Math.abs(dx) + Math.abs(dy) > 5) return;
      // the empty space beside the page, not the page
      const t = e.target as Element;
      if (t.closest(PAGE_BOX) || t.closest('.book-window, button, a')) return;
      const r = split.getBoundingClientRect();
      turnPage(e.clientX > r.left + r.width / 2 ? 1 : -1);
    };
    split.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKey);
    split.addEventListener('pointerdown', onDown);
    split.addEventListener('pointermove', onMove);
    split.addEventListener('pointerup', onUp);
    return () => {
      split.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKey);
      split.removeEventListener('pointerdown', onDown);
      split.removeEventListener('pointermove', onMove);
      split.removeEventListener('pointerup', onUp);
    };
  }, [kind, split]);

  if (!kind || !split) return null;
  return createPortal(
    <>
      <button type="button" className="turn-edge is-prev" title="上一页（滚轮、↑、空格 + Shift 也行）" aria-label="往前翻" onClick={() => turnPage(-1)}>
        <Icon name="prev" size={20} />
      </button>
      <button type="button" className="turn-edge is-next" title="下一页（滚轮、↓、空格也行）" aria-label="往后翻" onClick={() => turnPage(1)}>
        <Icon name="next" size={20} />
      </button>
    </>,
    split,
  );
}
