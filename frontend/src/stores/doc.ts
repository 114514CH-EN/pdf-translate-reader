import { create } from 'zustand';
import { api, ApiError } from '../api/client';
import type { DocDetail, DocumentRow, PaperInfo } from '../types';
import { useTranslationStore } from './translation';
import { TOAST_WITH_ACTION, useViewStore } from './view';

const OPEN_KEY = 'pdftr.openTabs';

function readOpen(): string[] | null {
  try {
    const raw = localStorage.getItem(OPEN_KEY);
    const v: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(v) ? v.map(String) : null;
  } catch {
    return null;
  }
}

function writeOpen(ids: string[]): void {
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify(ids));
  } catch {
    /* storage unavailable: tabs just aren't remembered */
  }
}

interface DocState {
  /** every document in the library */
  documents: DocumentRow[];
  /** ids shown as tabs (closing a tab removes it here; the document stays in the library) */
  openIds: string[];
  activeId: string | null;
  detail: DocDetail | null;
  loading: boolean;
  uploading: boolean;
  error: string | null;

  loadDocuments: () => Promise<void>;
  openDocument: (id: string) => Promise<void>;
  closeDocument: (id: string) => void;
  /** drag a tab: put `id` in front of `before` (null: at the end) */
  moveTab: (id: string, before: string | null) => void;
  /** 从零开始: a new document of one empty page, opened in edit mode */
  createBlank: (title: string) => Promise<void>;
  ensureOpen: (id: string) => void;
  /** `courseId`: the course it goes into */
  uploadFile: (file: File, courseId?: number | null) => Promise<string | null>;
  /** download a found paper's PDF and open it (an already imported paper just opens); throws on failure */
  importPaper: (paper: PaperInfo) => Promise<void>;
  /** gone from the shelf at once, from the disk when the message with 撤销 has gone */
  deleteDocuments: (ids: string[]) => void;
  /** another name, or another language to translate into */
  changeDocument: (id: string, change: { title?: string; target_lang?: string }) => Promise<void>;
  setActive: (id: string | null) => void;
  patchDetail: (patch: Partial<DocDetail>) => void;
}

function errMsg(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

/** Deleted, but the message with 撤销 is still there: not shown, and not gone yet. */
const leaving = new Map<string, () => void>();
const present = (rows: DocumentRow[]) => (leaving.size ? rows.filter((d) => !leaving.has(String(d.id))) : rows);

export const useDocStore = create<DocState>((set, get) => ({
  documents: [],
  openIds: readOpen() ?? [],
  activeId: null,
  detail: null,
  loading: false,
  uploading: false,
  error: null,

  async loadDocuments() {
    set({ loading: true, error: null });
    try {
      const documents = present(await api.listDocuments());
      const ids = new Set(documents.map((d) => String(d.id)));
      const stored = readOpen();
      // first run (nothing remembered yet): open the most recent document
      const openIds = (stored ?? (documents[0] ? [String(documents[0].id)] : [])).filter((id) => ids.has(id));
      set({ documents, openIds, loading: false });
      writeOpen(openIds);
      const { activeId } = get();
      if (activeId && !ids.has(String(activeId))) {
        set({ activeId: null, detail: null });
      }
    } catch (e) {
      set({ loading: false, error: errMsg(e) });
    }
  },

  async openDocument(id) {
    leaving.get(String(id))?.(); // opened from a search result while it was on its way out: it stays
    // reset paging *before* panes re-render for the new doc (child effects run
    // before App's, so they would otherwise request the old doc's page range)
    if (get().activeId !== id) useViewStore.setState({ currentPage: 1, pageCount: 0 });
    get().ensureOpen(id);
    set({ activeId: id, error: null });
    try {
      const detail = await api.getDocument(id);
      set({ detail });
      // the page count normally comes from pdf.js in the original pane, which is not
      // mounted when a document opens straight into edit mode (a new blank document):
      // without this the counter read "1 / –" and later pages could not be reached
      if (get().activeId === id && useViewStore.getState().pageCount === 0 && detail.page_count > 0) {
        useViewStore.setState({ pageCount: detail.page_count });
      }
    } catch (e) {
      set({ error: errMsg(e) });
    }
  },

  ensureOpen(id) {
    const sid = String(id);
    if (get().openIds.includes(sid)) return;
    const openIds = [...get().openIds, sid];
    set({ openIds });
    writeOpen(openIds);
  },

  moveTab(id, before) {
    const sid = String(id);
    if (sid === before) return;
    const rest = get().openIds.filter((x) => x !== sid);
    const at = before === null ? rest.length : rest.indexOf(before);
    if (at < 0) return;
    const openIds = [...rest.slice(0, at), sid, ...rest.slice(at)];
    if (openIds.join() === get().openIds.join()) return;
    set({ openIds });
    writeOpen(openIds);
  },

  closeDocument(id) {
    const sid = String(id);
    const { activeId, openIds } = get();
    const idx = openIds.indexOf(sid);
    const rest = openIds.filter((x) => x !== sid);
    set({ openIds: rest });
    writeOpen(rest);
    if (String(activeId) === sid) {
      // activate the neighbouring tab, or show the empty state
      const next = rest[idx] ?? rest[idx - 1] ?? null;
      if (next) {
        const { homeOpen } = useViewStore.getState();
        get().setActive(next);
        useViewStore.setState({ homeOpen }); // a tab closed from the home page: one stays there
      } else set({ activeId: null, detail: null });
    }
  },

  async createBlank(title) {
    set({ uploading: true, error: null });
    try {
      const { doc_id } = await api.createBlank(title);
      await get().loadDocuments();
      useViewStore.setState({ homeOpen: false });
      await get().openDocument(String(doc_id));
      useViewStore.getState().setEditMode(true); // an empty document is there to be written in
      set({ uploading: false });
      useViewStore.getState().toast('空白文档已建好：点工具栏的「文本框」开始写', 'info');
    } catch (e) {
      set({ uploading: false, error: errMsg(e) });
    }
  },

  async uploadFile(file, courseId) {
    set({ uploading: true, error: null });
    try {
      const { doc_id, warning, converted_by } = await api.uploadDocument(file, { courseId });
      if (warning) useViewStore.getState().toast(warning, 'error');
      else if (converted_by) useViewStore.getState().toast(`已用 ${converted_by} 转成 PDF`, 'success');
      await get().loadDocuments();
      useViewStore.setState({ homeOpen: false });
      await get().openDocument(String(doc_id));
      set({ uploading: false });
      return doc_id;
    } catch (e) {
      set({ uploading: false, error: errMsg(e) });
      return null;
    }
  },

  async importPaper(paper) {
    const { doc_id, existing, warning } = await api.importPaper(paper);
    const view = useViewStore.getState();
    if (warning) view.toast(warning, 'error');
    else view.toast(existing ? '这篇论文已经在文档库里，已为你打开' : `已导入：${paper.title}`, 'success');
    await get().loadDocuments();
    useViewStore.setState({ homeOpen: false });
    await get().openDocument(String(doc_id));
  },

  deleteDocuments(all) {
    const ids = all.map(String).filter((id) => !leaving.has(id));
    const rows = get().documents.filter((d) => ids.includes(String(d.id)));
    if (!rows.length) return;
    const view = useViewStore.getState();
    const tabs = get().openIds;
    const { activeId: wasActive } = get();
    const wasHome = view.homeOpen;
    let since: string | null = null; // what was shown instead
    const back = () => {
      window.clearTimeout(timer);
      for (const id of ids) leaving.delete(id);
      view.dismissToast(toast);
      // where they were: on the shelf and among the tabs
      const now = get().openIds;
      const openIds = [...tabs.filter((id) => now.includes(id) || ids.includes(id)), ...now.filter((id) => !tabs.includes(id))];
      set({ openIds });
      writeOpen(openIds);
      void get().loadDocuments();
      if (wasActive && ids.includes(String(wasActive)) && get().activeId === since) {
        get().setActive(wasActive);
        useViewStore.setState({ homeOpen: wasHome });
      }
    };
    for (const id of ids) leaving.set(id, back);
    const timer = window.setTimeout(() => {
      for (const id of ids) {
        api
          .deleteDocument(id)
          .catch((e: unknown) => set({ error: `没有删掉：${errMsg(e)}` }))
          .finally(() => {
            leaving.delete(id);
            if (!leaving.size) void get().loadDocuments();
          });
      }
    }, TOAST_WITH_ACTION);
    const toast = view.toast(rows.length === 1 ? `已删除「${rows[0].title}」` : `已删除 ${rows.length} 份文档`, 'info', { label: '撤销', run: back });
    set({ documents: present(get().documents) });
    for (const id of ids) if (get().openIds.includes(id)) get().closeDocument(id);
    since = get().activeId;
  },

  async changeDocument(id, change) {
    const r = await api.changeDocument(id, change);
    set({ documents: get().documents.map((d) => (String(d.id) === id ? { ...d, title: r.title, target_lang: r.target_lang } : d)) });
    if (get().activeId !== id) return;
    const { detail } = get();
    const other = detail && detail.target_lang !== r.target_lang;
    get().patchDetail({ title: r.title, target_lang: r.target_lang });
    if (other) {
      // the other language's text, if there is any
      const { pages, refreshPage } = useTranslationStore.getState();
      for (const p of Object.values(pages)) if (p.loaded) void refreshPage(id, p.pageNo);
      window.dispatchEvent(new Event('pdftr:translations-changed'));
    }
  },

  setActive(id) {
    if (get().activeId !== id) useViewStore.setState({ currentPage: 1, pageCount: 0 });
    if (id) get().ensureOpen(id);
    if (id) useViewStore.setState({ homeOpen: false });
    set({ activeId: id });
    if (id) void get().openDocument(id);
    else set({ detail: null });
  },

  patchDetail(patch) {
    const { detail } = get();
    if (detail) set({ detail: { ...detail, ...patch } });
  },
}));

// the window is closed while something can still be brought back: it was meant to go
window.addEventListener('pagehide', () => {
  for (const id of leaving.keys()) void fetch(`/api/documents/${encodeURIComponent(id)}`, { method: 'DELETE', keepalive: true }).catch(() => undefined);
});
