import { create } from 'zustand';
import { adapterOf } from '../lib/paneAdapter';
import type { TurnStyle } from '../lib/turn';
import type { SidebarTab, ToastItem, ViewMode } from '../types';

export type SettingsTab = 'look' | 'reading' | 'keys' | 'review' | 'pet' | 'translate' | 'assistant' | 'usage' | 'data' | 'about';
/** which reading panes are shown: the original, both side by side, or the translation */
export type Panes = 'src' | 'both' | 'tgt';

const PANES_KEY = 'pdftr.panes';
const THUMBS_KEY = 'pdftr.thumbs';
const PAGED_KEY = 'pdftr.paged';
const TURN_KEY = 'pdftr.turn';
const BOOK_KEY = 'pdftr.book';
const MODE_KEY = 'pdftr.mode';
const START_KEY = 'pdftr.start';

/** How the e-book view sets its text. */
export interface BookType {
  /** px */
  size: number;
  leading: 'tight' | 'normal' | 'loose';
  face: 'sans' | 'serif';
  /** columns on a wide window */
  cols: 'auto' | 'one';
}
export const BOOK_DEFAULT: BookType = { size: 18, leading: 'normal', face: 'sans', cols: 'auto' };
export const BOOK_SIZES = [14, 15, 16, 17, 18, 20, 22, 24, 27, 30] as const;
const nextSize = (size: number, dir: 1 | -1) => {
  const i = (BOOK_SIZES as readonly number[]).indexOf(size);
  return BOOK_SIZES[Math.min(Math.max(i + dir, 0), BOOK_SIZES.length - 1)];
};
function readBook(): BookType {
  try {
    const v = JSON.parse(localStorage.getItem(BOOK_KEY) ?? '{}') as Partial<BookType> | null;
    return {
      size: (BOOK_SIZES as readonly number[]).includes(v?.size ?? 0) ? v!.size! : BOOK_DEFAULT.size,
      leading: v?.leading === 'tight' || v?.leading === 'loose' ? v.leading : 'normal',
      face: v?.face === 'serif' ? 'serif' : 'sans',
      cols: v?.cols === 'one' ? 'one' : 'auto',
    };
  } catch {
    return BOOK_DEFAULT;
  }
}
function readTurn(): TurnStyle {
  try {
    const v = localStorage.getItem(TURN_KEY);
    return v === 'paper' || v === 'none' ? v : 'slide';
  } catch {
    return 'slide';
  }
}
function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private window: for this session only */
  }
}
function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
function writeFlag(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    /* private window: for this session only */
  }
}
/** Where the reader is: the page at the top of the visible reading pane and how far into it. */
export function readingSpot(): { page: number; frac: number } | null {
  const pane = document.querySelector<HTMLElement>(
    '.pane:not([aria-hidden]) .pdf-pane, .pane:not([aria-hidden]) .translation-pane',
  );
  if (!pane) return null;
  const own = adapterOf(pane);
  if (own) return own.get();
  const top = pane.getBoundingClientRect().top + 1;
  for (const el of Array.from(pane.querySelectorAll<HTMLElement>('[data-page-no]'))) {
    if (el.parentElement?.closest('[data-page-no]')) continue;
    const r = el.getBoundingClientRect();
    if (r.bottom > top) {
      const n = Number(el.dataset.pageNo);
      return n > 0 ? { page: n, frac: r.height > 0 ? Math.min(Math.max((top - r.top) / r.height, 0), 0.98) : 0 } : null;
    }
  }
  return null;
}
function readMode(): ViewMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'flow' ? 'flow' : 'page';
  } catch {
    return 'page';
  }
}
/** What the program shows when it is started: the document read last, or the home page. */
export type StartWith = 'last' | 'home';
function readStart(): StartWith {
  try {
    return localStorage.getItem(START_KEY) === 'home' ? 'home' : 'last';
  } catch {
    return 'last';
  }
}
function readPanes(): Panes {
  try {
    const v = localStorage.getItem(PANES_KEY);
    return v === 'src' || v === 'tgt' ? v : 'both';
  } catch {
    return 'both';
  }
}

interface ViewState {
  /** 整页预览 | 逐句对照 */
  mode: ViewMode;
  currentPage: number;
  pageCount: number;
  zoom: number;
  /** true: zoom follows the pane width (适合宽度) until the user zooms manually */
  zoomFit: boolean;
  editMode: boolean;
  sidebarOpen: boolean;
  /** the home page is shown over the open documents */
  homeOpen: boolean;
  /** reading with every bar put away */
  focusMode: boolean;
  setFocusMode: (on: boolean) => void;
  setHomeOpen: (on: boolean) => void;
  sidebarTab: SidebarTab;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  /** the row of that page to point at (its id), when it was looked for or linked to */
  settingsRow: string;
  startWith: StartWith;
  setStartWith: (s: StartWith) => void;
  /** a newer release, once the daily look has found one */
  newVersion: string;
  searchOpen: boolean;
  /** Block briefly outlined in both panes (search result / jump target). */
  flashBlockId: string | null;
  flashSeq: number;
  /** a document about to be opened at a particular place, instead of where it was left */
  openAt: { docId: string; page: number; frac: number } | null;
  /** fraction (0..1) into the target page for the next nav request (restored reading position) */
  navFrac: number;
  /** Block id currently hovered — cross-pane highlight. */
  hoverBlockId: string | null;
  /** Left pane width in percent (resizable divider). */
  leftPanePct: number;
  panes: Panes;
  setPanes: (p: Panes) => void;
  /** 缩略图: the column of page pictures left of the reading area */
  /** 翻页: one page (or spread) at a time instead of scrolling; see pagedKind */
  paged: boolean;
  togglePaged: () => void;
  turnStyle: TurnStyle;
  setTurnStyle: (t: TurnStyle) => void;
  /** paged, one pane, and there is room for two pages side by side */
  spread: boolean;
  /** pages on screen besides currentPage (the right page of a spread, short pages in the e-book) */
  alsoShown: number[];
  book: BookType;
  setBook: (patch: Partial<BookType>) => void;
  thumbsOpen: boolean;
  toggleThumbs: () => void;
  /**
   * Going somewhere (a page number typed, the outline, a search hit, a thumbnail…) — not
   * paging through. Where the reader was is remembered, for 返回 (jumpBack).
   */
  jumpPage: (page: number, frac?: number) => void;
  /** where the reader was before each jump, most recent last */
  jumpHistory: { page: number; frac: number }[];
  jumpBack: () => void;
  dropJumpHistory: () => void;
  /** 找论文: the dialog, and what to search for when it opens (a reference clicked in the text) */
  paperSearch: { open: boolean; query: string; seq: number };
  openPaperSearch: (query?: string) => void;
  closePaperSearch: () => void;
  toasts: ToastItem[];
  /** Bumped to request both panes scroll to currentPage. */
  pageNavSeq: number;
  /** the page of the last jump (currentPage follows scrolling and may differ by then) */
  navPage: number;

  setMode: (mode: ViewMode) => void;
  setPage: (page: number) => void;
  /** scrolling reached this page (the second page of a spread in view stays the current one) */
  followPage: (page: number) => void;
  setPageCount: (n: number) => void;
  setZoom: (z: number, fit?: boolean) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  setEditMode: (on: boolean) => void;
  setSidebarOpen: (on: boolean) => void;
  setSidebarTab: (tab: SidebarTab) => void;
  setSettingsOpen: (on: boolean) => void;
  openSettings: (tab?: SettingsTab, row?: string) => void;
  setSearchOpen: (on: boolean) => void;
  flashBlock: (id: string | null) => void;
  setHoverBlock: (id: string | null) => void;
  setLeftPanePct: (pct: number) => void;
  requestPageNav: (page: number, frac?: number) => void;
  /** `action`: one button on it; it then stays a little longer */
  toast: (text: string, kind?: ToastItem['kind'], action?: ToastItem['action']) => number;
  dismissToast: (id: number) => void;
}

let toastSeq = 1;
/** how long a message with a button stays (撤销 has to be reachable) */
export const TOAST_WITH_ACTION = 8000;

const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
function stepZoom(z: number, dir: 1 | -1): number {
  if (dir > 0) return ZOOM_STEPS.find((s) => s > z + 0.005) ?? 4;
  return [...ZOOM_STEPS].reverse().find((s) => s < z - 0.005) ?? 0.25;
}

export const useViewStore = create<ViewState>((set, get) => ({
  mode: readMode(),
  currentPage: 1,
  pageCount: 0,
  zoom: 1,
  zoomFit: true,
  editMode: false,
  sidebarOpen: true,
  homeOpen: false,
  focusMode: false,
  setFocusMode: (on) => {
    set({ focusMode: on });
    if (on) get().toast('专注阅读：按 Esc 退出', 'info');
  },
  setHomeOpen: (on) => set({ homeOpen: on }),
  sidebarTab: 'assistant',
  settingsOpen: false,
  settingsTab: 'look',
  settingsRow: '',
  startWith: readStart(),
  setStartWith: (startWith) => {
    set({ startWith });
    store(START_KEY, startWith);
  },
  newVersion: '',
  searchOpen: false,
  openAt: null,
  flashBlockId: null,
  flashSeq: 0,
  navFrac: 0,
  navPage: 1,
  hoverBlockId: null,
  leftPanePct: 48,
  panes: readPanes(),
  thumbsOpen: readFlag(THUMBS_KEY),
  paged: readFlag(PAGED_KEY),
  togglePaged: () => {
    const paged = !get().paged;
    set({ paged });
    writeFlag(PAGED_KEY, paged);
  },
  turnStyle: readTurn(),
  setTurnStyle: (turnStyle) => {
    set({ turnStyle });
    store(TURN_KEY, turnStyle);
  },
  spread: false,
  alsoShown: [],
  book: readBook(),
  setBook: (patch) => {
    const book = { ...get().book, ...patch };
    set({ book });
    store(BOOK_KEY, JSON.stringify(book));
  },
  toggleThumbs: () => {
    const thumbsOpen = !get().thumbsOpen;
    set({ thumbsOpen });
    writeFlag(THUMBS_KEY, thumbsOpen);
  },
  jumpHistory: [],
  jumpPage: (page, frac = 0) => {
    const here = readingSpot() ?? { page: get().currentPage, frac: get().navFrac };
    // a jump to (about) where one already is is not a place to come back from
    if (Math.abs(here.page + here.frac - (page + frac)) >= 1) {
      set({ jumpHistory: [...get().jumpHistory, here].slice(-20) });
    }
    get().requestPageNav(page, frac);
  },
  jumpBack: () => {
    const hist = get().jumpHistory;
    const to = hist[hist.length - 1];
    if (!to) return;
    const here = readingSpot() ?? { page: get().currentPage, frac: get().navFrac };
    // where one comes back from is the next place to go back to: two places, back and forth
    set({ jumpHistory: [...hist.slice(0, -1), here] });
    get().requestPageNav(to.page, to.frac);
  },
  dropJumpHistory: () => set({ jumpHistory: [] }),
  paperSearch: { open: false, query: '', seq: 0 },
  openPaperSearch: (query = '') => set({ paperSearch: { open: true, query, seq: get().paperSearch.seq + 1 } }),
  closePaperSearch: () => set({ paperSearch: { ...get().paperSearch, open: false } }),
  setPanes: (panes) => {
    if (panes === get().panes) return;
    set({ panes });
    try {
      localStorage.setItem(PANES_KEY, panes);
    } catch {
      /* private window: the choice lasts this session */
    }
  },
  toasts: [],
  pageNavSeq: 0,

  setMode: (mode) => {
    set({ mode });
    store(MODE_KEY, mode);
  },
  setPage: (page) => {
    const { pageCount } = get();
    const clamped = pageCount > 0 ? Math.min(Math.max(1, page), pageCount) : Math.max(1, page);
    if (clamped !== get().currentPage) set({ currentPage: clamped });
  },
  followPage: (page) => {
    const { spread, currentPage } = get();
    if (spread && (page + 1) >> 1 === (currentPage + 1) >> 1) return;
    if (page > 0) get().setPage(page);
  },
  setPageCount: (pageCount) => set({ pageCount }),
  setZoom: (zoom, fit = false) => set({ zoom: Math.min(Math.max(0.25, zoom), 4), zoomFit: fit }),
  // round to clean 10% steps so the label reads 80% → 90% → 100%
  zoomIn: () => (pagedKind(get()) === 'book' ? get().setBook({ size: nextSize(get().book.size, 1) }) : set({ zoom: Math.min(stepZoom(get().zoom, +1), 4), zoomFit: false })),
  zoomOut: () => (pagedKind(get()) === 'book' ? get().setBook({ size: nextSize(get().book.size, -1) }) : set({ zoom: Math.max(stepZoom(get().zoom, -1), 0.25), zoomFit: false })),
  setEditMode: (on) => set({ editMode: on }),
  setSidebarOpen: (on) => set({ sidebarOpen: on }),
  setSidebarTab: (tab) => set({ sidebarTab: tab, sidebarOpen: true }),
  setSettingsOpen: (on) => set({ settingsOpen: on }),
  openSettings: (tab, row = '') => set({ settingsOpen: true, settingsRow: row, ...(tab ? { settingsTab: tab } : {}) }),
  setSearchOpen: (on) => set({ searchOpen: on }),
  flashBlock: (id) => {
    const seq = get().flashSeq + 1;
    set({ flashBlockId: id, flashSeq: seq });
    // clear afterwards so flashing the same block again restarts the animation
    if (id) window.setTimeout(() => get().flashSeq === seq && set({ flashBlockId: null }), 1800);
  },
  setHoverBlock: (id) => set({ hoverBlockId: id }),
  setLeftPanePct: (pct) => set({ leftPanePct: Math.min(Math.max(25, pct), 72) }),
  requestPageNav: (page, frac = 0) => {
    get().setPage(page);
    set({ pageNavSeq: get().pageNavSeq + 1, navPage: get().currentPage, navFrac: Math.min(Math.max(frac, 0), 1) });
  },
  toast: (text, kind = 'info', action) => {
    const id = toastSeq++;
    // the same thing said again replaces itself instead of piling up
    set({ toasts: [...get().toasts.filter((t) => t.text !== text), { id, kind, text, action }] });
    window.setTimeout(() => get().dismissToast(id), action ? TOAST_WITH_ACTION : kind === 'error' ? 6000 : 3500);
    return id;
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

/**
 * What is paged right now: the pages themselves (整页预览), the e-book (逐句对照 with the
 * translation alone), or nothing — the sentence table and editing stay scrolled.
 */
export function pagedKind(s: Pick<ViewState, 'paged' | 'editMode' | 'mode' | 'panes'>): 'page' | 'book' | null {
  if (!s.paged || s.editMode) return null;
  if (s.mode === 'page') return 'page';
  return s.panes === 'tgt' ? 'book' : null;
}
