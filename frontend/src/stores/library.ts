/**
 * 课程: which handouts belong together, looking through all of them at once, and bringing in
 * a whole folder.
 */
import { create } from 'zustand';
import { api, streamSSEJson } from '../api/client';
import { canImport, type FolderFile } from '../lib/files';
import type { Course, CourseMessage, CourseSource, LibrarySearch } from '../types';
import { useDocStore } from './doc';
import { useViewStore } from './view';

/** what the home page shows: everything, the documents of no course, or one course */
export type Shelf = 'all' | 'none' | number;

const SHELF_KEY = 'pdftr.shelf';
const readShelf = (): Shelf => {
  try {
    const v = localStorage.getItem(SHELF_KEY);
    return v === 'none' ? 'none' : Number(v) > 0 ? Number(v) : 'all';
  } catch {
    return 'all';
  }
};
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface Importing {
  course: string;
  total: number;
  done: number;
  now: string;
  known: number;
  failed: { name: string; why: string }[];
  /** the reader asked to stop, or it is through */
  over: boolean;
}

interface LibraryState {
  courses: Course[];
  shelf: Shelf;
  /** 搜索 / 提问 across documents */
  open: boolean;
  tab: 'search' | 'ask';
  q: string;
  /** null: every document */
  scope: number | null;
  found: LibrarySearch | null;
  searching: boolean;
  messages: CourseMessage[];
  /** which conversation `messages` is (undefined: none loaded) */
  messagesOf: number | null | undefined;
  answering: boolean;
  /** what the model looked for */
  words: string[];
  importing: Importing | null;
  /** a dropped folder, waiting to be told which course it is */
  folder: { name: string; files: FolderFile[] } | null;

  loadCourses: () => Promise<void>;
  setShelf: (s: Shelf) => void;
  addCourse: (name: string, startOn: string | null) => Promise<Course>;
  changeCourse: (id: number, change: { name?: string; start_on?: string | null }) => Promise<void>;
  removeCourse: (id: number) => Promise<void>;
  place: (ids: string[], where: { course_id?: number | null; week?: number | 'auto' | null }) => Promise<void>;
  openLibrary: (tab?: 'search' | 'ask', q?: string, scope?: number | null) => void;
  closeLibrary: () => void;
  setTab: (tab: 'search' | 'ask') => void;
  setScope: (scope: number | null) => void;
  setQ: (q: string) => void;
  loadChat: () => Promise<void>;
  ask: (question: string) => Promise<void>;
  stopAnswer: () => void;
  clearChat: () => Promise<void>;
  offerFolder: (name: string, files: FolderFile[]) => void;
  dropFolder: () => void;
  importFiles: (files: FolderFile[], course: Course | null) => Promise<void>;
  stopImport: () => void;
}

let searchTimer = 0;
let searchAbort: AbortController | null = null;
let answerAbort: AbortController | null = null;
let stopImporting = false;

export const useLibraryStore = create<LibraryState>((set, get) => {
  const search = (q: string, scope: number | null, delay: number) => {
    window.clearTimeout(searchTimer);
    searchAbort?.abort();
    const text = q.trim();
    if (!text) {
      set({ found: null, searching: false });
      return;
    }
    set({ searching: true });
    searchTimer = window.setTimeout(() => {
      const ctl = new AbortController();
      searchAbort = ctl;
      api
        .searchLibrary(text, scope, ctl.signal)
        .then((found) => !ctl.signal.aborted && set({ found, searching: false }))
        .catch((e: unknown) => {
          if (ctl.signal.aborted) return;
          set({ searching: false });
          useViewStore.getState().toast(`搜索失败：${why(e)}`, 'error');
        });
    }, delay);
  };
  return {
    courses: [],
    shelf: readShelf(),
    open: false,
    tab: 'search',
    q: '',
    scope: null,
    found: null,
    searching: false,
    messages: [],
    messagesOf: undefined,
    answering: false,
    words: [],
    importing: null,
    folder: null,

    async loadCourses() {
      try {
        const courses = await api.listCourses();
        const { shelf } = get();
        set({ courses });
        if (typeof shelf === 'number' && !courses.some((c) => c.id === shelf)) get().setShelf('all');
      } catch {
        /* the list stays as it was */
      }
    },
    setShelf(shelf) {
      set({ shelf });
      try {
        localStorage.setItem(SHELF_KEY, String(shelf));
      } catch {
        /* private window */
      }
    },
    async addCourse(name, startOn) {
      const c = await api.createCourse({ name, start_on: startOn });
      await get().loadCourses();
      return c;
    },
    async changeCourse(id, change) {
      await api.updateCourse(id, change);
      await get().loadCourses();
    },
    async removeCourse(id) {
      await api.deleteCourse(id);
      if (get().shelf === id) get().setShelf('all');
      if (get().scope === id) set({ scope: null, messagesOf: undefined });
      await Promise.all([get().loadCourses(), useDocStore.getState().loadDocuments()]);
    },
    async place(ids, where) {
      if (!ids.length) return;
      try {
        const rows = await api.placeDocuments(ids, where);
        const by = new Map(rows.map((r) => [String(r.id), r]));
        useDocStore.setState((s) => ({
          documents: s.documents.map((d) => {
            const r = by.get(String(d.id));
            return r ? { ...d, course_id: r.course_id, week: r.week } : d;
          }),
        }));
        window.dispatchEvent(new Event('pdftr:glossary-changed')); // another course, other shared terms
        await get().loadCourses();
      } catch (e) {
        useViewStore.getState().toast(`没有放好：${why(e)}`, 'error');
      }
    },

    openLibrary(tab, q, scope) {
      const { activeId, documents } = useDocStore.getState();
      const at = useViewStore.getState().homeOpen || !activeId;
      const own = at ? get().shelf : documents.find((d) => String(d.id) === String(activeId))?.course_id;
      const to = scope !== undefined ? scope : typeof own === 'number' ? own : null;
      set({ open: true, tab: tab ?? get().tab, scope: to });
      if (q !== undefined) set({ q });
      search(get().q, to, 0);
      void get().loadChat();
    },
    closeLibrary() {
      set({ open: false });
    },
    setTab(tab) {
      set({ tab });
    },
    setScope(scope) {
      set({ scope });
      search(get().q, scope, 0);
      void get().loadChat();
    },
    setQ(q) {
      set({ q });
      search(q, get().scope, 220);
    },

    async loadChat() {
      const { scope, messagesOf, answering } = get();
      if (messagesOf === scope || answering) return;
      set({ messages: [], messagesOf: scope });
      try {
        const messages = await api.courseChat(scope);
        if (get().scope === scope && !get().answering) set({ messages });
      } catch {
        set({ messagesOf: undefined });
      }
    },
    async ask(question) {
      const text = question.trim();
      if (!text || get().answering) return;
      const { scope } = get();
      const ctl = new AbortController();
      answerAbort = ctl;
      set((s) => ({ answering: true, words: [], messages: [...s.messages, { role: 'user', content: text }, { role: 'assistant', content: '' }] }));
      const last = (change: (m: CourseMessage) => CourseMessage) =>
        set((s) => ({ messages: s.messages.map((m, i) => (i === s.messages.length - 1 ? change(m) : m)) }));
      try {
        await streamSSEJson<{ text?: string; sources?: CourseSource[]; words?: string[]; error?: string }>(
          '/library/chat',
          { method: 'POST', body: { message: text, course_id: scope }, signal: ctl.signal },
          (event, d) => {
            if (event === 'token') last((m) => ({ ...m, content: m.content + (d.text ?? '') }));
            else if (event === 'sources') last((m) => ({ ...m, sources: d.sources }));
            else if (event === 'words') set({ words: d.words ?? [] });
            else if (event === 'error') last((m) => ({ ...m, content: m.content || (d.error ?? '出错了'), error: true }));
          },
        );
      } catch (e) {
        if (!ctl.signal.aborted) last((m) => ({ ...m, content: m.content || why(e), error: true }));
      } finally {
        if (ctl.signal.aborted) last((m) => ({ ...m, content: m.content || '（停下了）' }));
        set({ answering: false });
        if (get().scope !== scope) void get().loadChat();
      }
    },
    stopAnswer() {
      answerAbort?.abort();
    },
    async clearChat() {
      const { scope } = get();
      await api.clearCourseChat(scope).catch(() => undefined);
      set({ messages: [] });
    },

    offerFolder(name, files) {
      set({ folder: { name, files } });
    },
    dropFolder() {
      set({ folder: null });
    },
    async importFiles(all, course) {
      const files = all.filter((f) => canImport(f.file.name));
      if (!files.length || (get().importing && !get().importing!.over)) return;
      stopImporting = false;
      set({ folder: null, importing: { course: course?.name ?? '', total: files.length, done: 0, now: files[0].file.name, known: 0, failed: [], over: false } });
      const step = (change: Partial<Importing>) => set((s) => ({ importing: s.importing && { ...s.importing, ...change } }));
      // one after the other: each may start Word or PowerPoint, and the reader can see how far it is
      for (const { file, path } of files) {
        if (stopImporting) break;
        step({ now: file.name });
        try {
          const r = await api.uploadDocument(file, { courseId: course?.id, path, dedupe: true });
          if (r.existing) step({ known: get().importing!.known + 1 });
        } catch (e) {
          step({ failed: [...get().importing!.failed, { name: file.name, why: why(e) }] });
        }
        step({ done: get().importing!.done + 1 });
        if (get().importing!.done % 5 === 0) void useDocStore.getState().loadDocuments();
      }
      step({ over: true });
      await Promise.all([get().loadCourses(), useDocStore.getState().loadDocuments()]);
    },
    stopImport() {
      stopImporting = true;
      if (get().importing?.over) set({ importing: null });
    },
  };
});

/** Leave whatever is open and stand at a place in a document; its block lights up. */
export async function goTo(docId: string | number, page: number, at: { y?: number; blockId?: number | null; pane?: 'src' | 'tgt' } = {}): Promise<void> {
  const id = String(docId);
  const view = useViewStore.getState();
  const frac = Math.max(0, (at.y ?? 0) - 0.06);
  useLibraryStore.getState().closeLibrary();
  view.setHomeOpen(false);
  if (String(useDocStore.getState().activeId) === id) view.jumpPage(page, frac);
  else {
    useViewStore.setState({ openAt: { docId: id, page, frac } });
    await useDocStore.getState().openDocument(id);
  }
  if (!at.blockId) return;
  const block = String(at.blockId);
  // once its page has been drawn
  for (let i = 0; i < 30; i += 1) {
    await new Promise((r) => window.setTimeout(r, 200));
    if (String(useDocStore.getState().activeId) !== id) return;
    if (document.querySelector(`[data-block-id="${CSS.escape(block)}"]`)) break;
  }
  useViewStore.getState().flashBlock(block);
  window.dispatchEvent(new CustomEvent('pdftr:show-block', { detail: { block, pane: at.pane ?? 'src' } }));
}
