/**
 * The e-book: 逐句对照 with the translation alone, in 翻页. The translation is set anew for the
 * window — type size, leading and face as chosen, one column or two — and read a screen at
 * a time.
 *
 * The text is laid out one part of the document at a time (a section, or a few pages): a
 * part always breaks into the same screens whichever way it is entered, and a long document
 * costs no more than a short one. A place is a block and how far into it, kept as page +
 * fraction like everywhere else, with the exact block remembered beside it.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { setAdapter, type Place } from '../lib/paneAdapter';
import { copyOf, drawTurn, setTurner, styleNow, type Dir, type Leaf } from '../lib/turn';
import { usePaperIndexStore } from '../stores/paperIndex';
import { useTranslationStore } from '../stores/translation';
import { useViewStore } from '../stores/view';
import type { OutlineItem } from '../types';
import { ArticlePage } from './FlowTranslationPane';
import { sayEnd } from './PagedReader';

const LEADING = { tight: 1.6, normal: 1.85, loose: 2.15 } as const;
const MOST = 12; // pages laid out together
const LEAST = 5; // each part ends with some empty space: not too many of them

/** First and last page of each part: sections where there are some, never too long or too short. */
export function partsOf(pageCount: number, outline: Pick<OutlineItem, 'page' | 'level'>[]): [number, number][] {
  if (pageCount <= MOST) return [[1, pageCount]];
  const starts = [...new Set(outline.filter((o) => o.level <= 2 && o.page > 1 && o.page <= pageCount).map((o) => o.page))].sort((a, b) => a - b);
  const cuts = [1];
  for (const p of [...starts, pageCount + 1]) {
    let from = cuts[cuts.length - 1];
    while (p - from > MOST) {
      from += Math.min(8, p - from - LEAST);
      cuts.push(from);
    }
    if (p - from >= LEAST && p <= pageCount) cuts.push(p);
  }
  return cuts.map((c, i) => [c, (cuts[i + 1] ?? pageCount + 1) - 1]);
}

interface Spot extends Place {
  /** the block at the top and how far into it (0..1), when known */
  block?: string;
  into?: number;
}
const AT_KEY = 'pdftr.bookAt';
function remembered(docId: string): Spot | null {
  try {
    return (JSON.parse(localStorage.getItem(AT_KEY) ?? '{}') as Record<string, Spot>)[docId] ?? null;
  } catch {
    return null;
  }
}
function remember(docId: string, spot: Spot): void {
  try {
    const all = JSON.parse(localStorage.getItem(AT_KEY) ?? '{}') as Record<string, Spot>;
    delete all[docId];
    localStorage.setItem(AT_KEY, JSON.stringify(Object.fromEntries([...Object.entries(all).slice(-60), [docId, spot]])));
  } catch {
    /* the page and fraction are kept by the server anyway */
  }
}

export function BookPane({ scrollRef, docId }: { scrollRef: RefObject<HTMLDivElement>; docId: string }) {
  const pageCount = useViewStore((s) => s.pageCount);
  const type = useViewStore((s) => s.book);
  const setHover = useViewStore((s) => s.setHoverBlock);
  const pages = useTranslationStore((s) => s.pages);
  const loadPage = useTranslationStore((s) => s.loadPage);
  const index = usePaperIndexStore((s) => s.byDoc[docId]);
  const loadIndex = usePaperIndexStore((s) => s.load);
  useEffect(() => void loadIndex(docId), [docId, loadIndex]);
  const known = index !== undefined && index !== 'loading';
  const outline = useMemo(() => (known && index !== 'error' ? index.outline : []), [known, index]);
  const parts = useMemo(() => (known && pageCount > 0 ? partsOf(pageCount, outline) : []), [known, pageCount, outline]);

  const [part, setPart] = useState(-1);
  const [screen, setScreen] = useState(0);
  const [screens, setScreens] = useState(1);
  const range = parts[part];
  const list = useMemo(() => (range ? Array.from({ length: range[1] - range[0] + 1 }, (_, i) => range[0] + i) : []), [range]);
  const ready = list.length > 0 && list.every((n) => pages[n]?.loaded);
  useEffect(() => {
    if (!range) return;
    for (const n of list) void loadPage(docId, n);
  }, [docId, range, list, loadPage]);
  // the parts on either side, once this one is there: turning into them then does not wait
  useEffect(() => {
    if (!ready) return;
    for (const p of [parts[part + 1], parts[part - 1]]) if (p) for (let n = p[0]; n <= p[1]; n += 1) void loadPage(docId, n);
  }, [ready, parts, part, docId, loadPage]);

  // ---- the size of a column ----
  const [area, setArea] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setArea((a) => (a.w === el.clientWidth && a.h === el.clientHeight ? a : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [scrollRef]);
  const cols = type.cols === 'auto' && area.w >= Math.max(960, type.size * 52) ? 2 : 1;
  const gap = Math.round(type.size * 3.6);
  const side = Math.min(72, Math.max(18, Math.round(area.w * 0.045)));
  const colW = Math.floor(Math.min((area.w - 2 * side - 2 * 16 - (cols - 1) * gap) / cols, type.size * 38));
  const line = type.size * LEADING[type.leading];
  // whole lines only: the last one is never cut
  const textH = Math.max(line * 4, Math.floor((area.h - 24 - 84) / line) * line);
  const windowW = cols * colW + (cols - 1) * gap;
  const stride = windowW + gap;

  const flowRef = useRef<HTMLDivElement>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  const cur = useRef({ screen: 0, screens: 1, ready: false, part: -1, stride: 1, colW: 1, gap: 0, cols: 1 });
  Object.assign(cur.current, { ready: ready && colW > 60, part, stride, colW, gap, cols });
  /** where to be once the part is laid out */
  const want = useRef<Spot | 'first' | 'last' | null>(null);
  /** where the reader is: kept through new type sizes, window sizes, arriving translations */
  const at = useRef<Spot | null>(null);

  const spotNow = useCallback((): Spot | null => {
    const flow = flowRef.current;
    const c = cur.current;
    if (!flow || !c.ready) return null;
    const left = flow.getBoundingClientRect().left + c.screen * c.stride;
    const all = useTranslationStore.getState().pages;
    let last: Spot | null = null;
    for (const el of Array.from(flow.querySelectorAll<HTMLElement>('[data-block-id]'))) {
      const rects = Array.from(el.getClientRects());
      if (!rects.length) continue;
      const page = Number(el.closest<HTMLElement>('[data-page-no]')?.dataset.pageNo);
      const id = el.dataset.blockId!;
      const first = rects.findIndex((r) => r.left >= left - 2);
      const sum = rects.reduce((h, r) => h + r.height, 0) || 1;
      const into = first <= 0 ? 0 : rects.slice(0, first).reduce((h, r) => h + r.height, 0) / sum;
      const p = all[page];
      const b = id.startsWith('__page_') ? null : p?.blocks.find((x) => String(x.id) === id);
      const y = b && p ? (b.bbox[1] + into * (b.bbox[3] - b.bbox[1])) / p.height : 0;
      const spot = { page, frac: Math.min(Math.max(y, 0), 0.999), block: id, into };
      if (first >= 0) return spot;
      last = spot;
    }
    return last;
  }, []);

  /** the screen a place is on */
  const screenOf = useCallback((spot: Spot): number => {
    const flow = flowRef.current;
    const c = cur.current;
    if (!flow) return 0;
    let el = spot.block ? flow.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(spot.block)}"]`) : null;
    let into = el ? spot.into ?? 0 : 0;
    if (!el) {
      const section = flow.querySelector<HTMLElement>(`[data-page-no="${spot.page}"]`);
      const p = useTranslationStore.getState().pages[spot.page];
      if (spot.frac > 0.005 && section && p) {
        // the first block, in reading order, that reaches below that height
        for (const x of Array.from(section.querySelectorAll<HTMLElement>('[data-block-id]'))) {
          const b = p.blocks.find((k) => String(k.id) === x.dataset.blockId);
          if (!b || b.bbox[3] / p.height <= spot.frac + 0.002) continue;
          el = x;
          into = Math.min(Math.max((spot.frac * p.height - b.bbox[1]) / Math.max(b.bbox[3] - b.bbox[1], 1), 0), 0.98);
          break;
        }
      }
      el = el ?? section?.querySelector<HTMLElement>('[data-block-id]') ?? null;
    }
    const rects = el ? Array.from(el.getClientRects()) : [];
    if (!rects.length) return 0;
    let left = into * rects.reduce((h, r) => h + r.height, 0) + 0.5;
    let i = 0;
    while (i < rects.length - 1 && left > rects[i].height) left -= rects[i++].height;
    return Math.max(0, Math.floor((rects[i].left - flow.getBoundingClientRect().left + 2) / c.stride));
  }, []);

  /** Show a screen of the laid-out part and say where that is. */
  const show = useCallback(
    (n: number, keep?: Spot) => {
      const c = cur.current;
      c.screen = Math.min(Math.max(n, 0), c.screens - 1);
      setScreen(c.screen);
      const flow = flowRef.current;
      if (flow) flow.style.transform = `translateX(${-c.screen * c.stride}px)`;
      const spot = keep ?? spotNow();
      if (!spot) return;
      at.current = spot;
      const view = useViewStore.getState();
      if (view.currentPage !== spot.page) view.setPage(spot.page);
      // other pages that begin on this screen
      const left = (flow?.getBoundingClientRect().left ?? 0) + c.screen * c.stride;
      const also = Array.from(flow?.querySelectorAll<HTMLElement>('.art-page-mark') ?? [])
        .filter((m) => m.getBoundingClientRect().left >= left - 2 && m.getBoundingClientRect().left < left + c.stride - 2)
        .map((m) => Number(m.dataset.blockId?.slice(7)))
        .filter((p) => p !== spot.page);
      if (also.join() !== view.alsoShown.join()) useViewStore.setState({ alsoShown: also });
      remember(docId, spot);
      scrollRef.current?.dispatchEvent(new Event('scroll'));
    },
    [docId, scrollRef, spotNow],
  );

  // ---- after every change of the text or its measure: shrink what is too large, count, go back ----
  const layOut = useCallback(() => {
    const flow = flowRef.current;
    const c = cur.current;
    if (!flow || !c.ready) return;
    // measured in one long column: something already cut in two by a column end reports the
    // width of both columns as its own
    const boxes = Array.from(flow.querySelectorAll<HTMLElement>('.art-formula, .art-figure, .art-table'));
    if (boxes.length) flow.classList.add('is-measured');
    for (const box of boxes) {
      const inner = box.firstElementChild as HTMLElement | null;
      if (!inner) continue;
      inner.style.setProperty('zoom', '1');
      const w = Math.max(inner.scrollWidth, inner.offsetWidth);
      const whole = !inner.matches('table'); // a table may go on in the next column
      const k = Math.min(1, c.colW / Math.max(w, 1), whole ? (textH * 0.94) / Math.max(inner.offsetHeight, 1) : 1);
      inner.style.setProperty('zoom', k < 0.995 ? k.toFixed(3) : '');
      // a short table is kept in one piece
      if (!whole) box.style.breakInside = inner.offsetHeight * k < textH * 0.6 ? 'avoid' : '';
    }
    flow.classList.remove('is-measured');
    const columns = Math.max(1, Math.round((flow.scrollWidth + c.gap) / (c.colW + c.gap)));
    c.screens = Math.max(1, Math.ceil(columns / c.cols));
    setScreens(c.screens);
    const w = want.current;
    want.current = null;
    if (w === 'first') show(0);
    else if (w === 'last') show(c.screens - 1);
    else {
      const spot = w ?? at.current;
      show(spot ? screenOf(spot) : 0, spot ?? undefined);
    }
  }, [screenOf, show, textH]);
  useLayoutEffect(layOut, [layOut, ready, list, pages, colW, cols, gap, type]);
  // pictures and fonts arrive later
  useEffect(() => {
    const flow = flowRef.current;
    if (!flow) return;
    let t = 0;
    const again = () => {
      window.clearTimeout(t);
      t = window.setTimeout(layOut, 60);
    };
    flow.addEventListener('load', again, true);
    void document.fonts?.ready.then(again);
    return () => {
      window.clearTimeout(t);
      flow.removeEventListener('load', again, true);
    };
  }, [layOut]);

  // ---- a new document ----
  useLayoutEffect(() => {
    at.current = null;
    want.current = null;
    setPart(-1);
  }, [docId]);

  // ---- "go to page n, so far down" (useKeepPlace, thumbnails, the outline, search) ----
  const partsRef = useRef(parts);
  partsRef.current = parts;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setAdapter(el, {
      get: () => (cur.current.ready && !want.current ? at.current && { page: at.current.page, frac: at.current.frac } : null),
      set: (to) => {
        const i = partsRef.current.findIndex(([a, b]) => to.page >= a && to.page <= b);
        if (i < 0) return false;
        const now = at.current;
        const same = (s: Spot | null): s is Spot => !!s && s.page === to.page && Math.abs(s.frac - to.frac) < 0.003;
        if (i === cur.current.part && cur.current.ready && !want.current) {
          if (!same(now)) {
            const kept = remembered(docId);
            const spot: Spot = same(kept) ? kept : { page: to.page, frac: to.frac };
            show(screenOf(spot), spot);
          }
          return true;
        }
        const kept = remembered(docId);
        want.current = same(kept) ? kept : { page: to.page, frac: to.frac };
        if (i !== cur.current.part) setPart(i);
        return false;
      },
    });
    return () => setAdapter(el, null);
  }, [docId, scrollRef, screenOf, show]);
  // the wanted place is reached by layOut; a part already laid out needs a push
  useEffect(() => {
    if (want.current && cur.current.ready) layOut();
  });

  // ---- a search hit or an outline entry: to its block, wherever on the page it is ----
  const flash = useViewStore((s) => s.flashBlockId);
  const flashSeq = useViewStore((s) => s.flashSeq);
  useEffect(() => {
    if (!flash || !cur.current.ready) return;
    if (!flowRef.current?.querySelector(`[data-block-id="${CSS.escape(String(flash))}"]`)) return;
    const n = screenOf({ page: 0, frac: 0, block: String(flash), into: 0 });
    if (n !== cur.current.screen) show(n);
  }, [flash, flashSeq, ready, screenOf, show]);

  // ---- turning ----
  useEffect(() => {
    /** the columns on screen as leaves; each copy is the text shifted to that column */
    const leaves = (): Leaf[] => {
      const win = windowRef.current;
      if (!win) return [];
      const paper = win.parentElement!.getBoundingClientRect();
      const c = cur.current;
      const n = c.cols;
      return Array.from({ length: n }, (_, i) => {
        const rect = new DOMRect(paper.left + (paper.width / n) * i, paper.top, paper.width / n, paper.height);
        return {
          rect,
          copy: () => {
            const sheet = document.createElement('div');
            sheet.className = `turn-sheet article-view book-view ${win.parentElement!.className}`;
            sheet.setAttribute('style', win.parentElement!.getAttribute('style') ?? '');
            Object.assign(sheet.style, { width: `${paper.width}px`, height: `${paper.height}px`, left: `${-(paper.width / n) * i}px` });
            sheet.append(copyOf(win));
            return sheet;
          },
        };
      });
    };
    return setTurner((dir: Dir) => {
      const c = cur.current;
      if (!c.ready || want.current) return;
      const split = scrollRef.current?.closest<HTMLElement>('.split');
      const inside = dir > 0 ? c.screen < c.screens - 1 : c.screen > 0;
      const to = c.part + dir;
      if (!inside && !partsRef.current[to]) {
        sayEnd(dir);
        return;
      }
      const style = styleNow(useViewStore.getState().turnStyle);
      const old = style === 'none' ? [] : leaves().map((l) => ({ rect: l.rect, node: l.copy() }));
      if (inside) show(c.screen + dir);
      else {
        want.current = dir > 0 ? 'first' : 'last';
        flushSync(() => setPart(to));
      }
      if (split && !want.current) drawTurn(split, dir, style, old, leaves);
    });
  }, [scrollRef, show]);

  const section = useMemo(() => {
    const p = at.current?.page ?? range?.[0] ?? 1;
    let name = '';
    for (const o of outline) if (o.page <= p && o.level <= 2) name = (o.title_zh || o.title).replace(/\s*\{\{m\d+\}\}/g, '');
    return name;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outline, range, screen, part]);
  const before = range ? (range[0] - 1) / Math.max(pageCount, 1) : 0;
  const share = range ? (range[1] - range[0] + 1) / Math.max(pageCount, 1) : 0;
  const percent = Math.round((before + share * ((screen + 1) / screens)) * 100);

  return (
    <div className="translation-pane flow-view article-view book-view" ref={scrollRef}>
      <div
        className={`book-paper ${cols === 2 ? 'is-double' : ''} ${type.face === 'serif' ? 'is-serif' : ''}`}
        style={
          {
            width: `calc(${windowW + 2 * side}px + 2 * var(--bw))`, // the border comes on top, however thick the theme has it
            height: Math.max(0, area.h - 24),
            fontSize: type.size,
            lineHeight: `${line}px`,
            '--line': `${line}px`,
            '--side': `${side}px`,
            '--text-h': `${textH}px`,
          } as CSSProperties
        }
      >
        <div className="book-head">{section}</div>
        <div className="book-window" ref={windowRef} style={{ height: textH }}>
          <div className="book-flow" ref={flowRef} style={{ columnWidth: colW, columnGap: gap, width: windowW, height: textH, ['--col-w' as string]: `${colW}px` }}>
            {ready &&
              list.map((n) => (
                <section key={n} className="art-page" data-page-no={n}>
                  <ArticlePage n={n} page={pages[n]} before={pages[n - 1]} onHover={setHover} />
                </section>
              ))}
          </div>
          {!ready && <div className="book-wait">{known && !range && !pageCount ? '' : '加载中…'}</div>}
        </div>
        <div className="book-foot" title="这一部分里的第几屏 / 全文读了多少">
          <span>{`${parts.length > 1 ? '本节 ' : ''}${screen + 1} / ${screens}`}</span>
          <span>{percent}%</span>
        </div>
      </div>
    </div>
  );
}
