import { create } from 'zustand';
import { api, ApiError } from '../api/client';
import type { Block, BlockLayout, JobInfo, PageFigure, TranslateRequest } from '../types';
import { useDocStore } from './doc';
import { useViewStore } from './view';

export interface PageData {
  pageNo: number;
  width: number; // PDF pt
  height: number; // PDF pt
  blocks: Block[];
  /** absolute URL of the text-free page background, if any */
  background?: string | null;
  original?: string | null;
  figures?: PageFigure[];
  loading: boolean;
  loaded: boolean;
}

interface TranslationState {
  /** page number -> page block data */
  pages: Record<number, PageData>;
  /** running job (translate / extract-terms) */
  job: JobInfo | null;
  /** running jobs of the documents that are not on the screen (document id → job) */
  elsewhere: Record<string, JobInfo>;
  /** block ids that failed in the last completed job */
  failedBlockIds: string[];
  busy: boolean;

  loadPage: (docId: string, pageNo: number) => Promise<void>;
  getPage: (pageNo: number) => PageData | undefined;
  getBlock: (blockId: string) => Block | undefined;
  setBlockTranslation: (blockId: string, text: string) => void;
  setBlockLayout: (blockId: string, layout: BlockLayout | null) => void;
  /** where one of the reader's own blocks stands on its page */
  setBlockBox: (blockId: string, bbox: [number, number, number, number]) => void;
  /** the reader's edit of the original text / its formatting (undefined: leave that part) */
  setBlockSource: (blockId: string, patch: { text?: string | null; layout?: BlockLayout | null }) => void;
  saveBlockTranslation: (blockId: string, text: string) => Promise<void>;
  startTranslate: (body: TranslateRequest) => Promise<string | null>;
  startRetranslateBlock: (blockId: string) => Promise<string | null>;
  setJob: (job: JobInfo | null) => void;
  patchJob: (patch: Partial<JobInfo>) => void;
  setFailedBlockIds: (ids: string[]) => void;
  refreshPage: (docId: string, pageNo: number) => Promise<void>;
  reset: () => void;
}

function errMsg(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

/**
 * A page asked for before the reader changed to another document may arrive after it, and
 * must not be put among the pages of the next one.
 */
const gone = (docId: string) => String(useDocStore.getState().activeId) !== String(docId);

/** a job was started for a document that is not on the screen (any more) */
export const JOBS_CHANGED = 'pdftr:jobs-changed';

export const jobRuns = (job: JobInfo | null | undefined): boolean => job?.status === 'running' || job?.status === 'pending';

export const useTranslationStore = create<TranslationState>((set, get) => ({
  pages: {},
  job: null,
  elsewhere: {},
  failedBlockIds: [],
  busy: false,

  async loadPage(docId, pageNo) {
    const existing = get().pages[pageNo];
    if (existing?.loading || existing?.loaded) return;
    // in the moment of the change a pane may still stand on a page number of the last document
    const count = useDocStore.getState().documents.find((d) => String(d.id) === String(docId))?.page_count ?? 0;
    if (gone(docId) || (count > 0 && pageNo > count)) return;
    set({
      pages: {
        ...get().pages,
        [pageNo]: {
          pageNo,
          width: existing?.width ?? 595,
          height: existing?.height ?? 842,
          blocks: existing?.blocks ?? [],
          background: existing?.background ?? null,
          original: existing?.original ?? null,
          figures: existing?.figures ?? [],
          loading: true,
          loaded: false,
        },
      },
    });
    try {
      const data = await api.getPageBlocks(docId, pageNo);
      if (gone(docId)) return;
      set({
        pages: {
          ...get().pages,
          [pageNo]: {
            pageNo,
            width: data.width,
            height: data.height,
            blocks: data.blocks,
            background: data.background ?? null,
            original: data.original ?? null,
            figures: data.figures ?? [],
            loading: false,
            loaded: true,
          },
        },
      });
    } catch (e) {
      if (gone(docId)) return;
      const notFound = e instanceof ApiError && e.status === 404;
      if (!notFound) {
        useViewStore.getState().toast(`第 ${pageNo} 页加载失败：${errMsg(e)}`, 'error');
      }
      set({
        pages: {
          ...get().pages,
          [pageNo]: {
            pageNo,
            width: existing?.width ?? 595,
            height: existing?.height ?? 842,
            blocks: existing?.blocks ?? [],
            loading: false,
            loaded: true,
          },
        },
      });
    }
  },

  getPage: (pageNo) => get().pages[pageNo],

  getBlock(blockId) {
    for (const p of Object.values(get().pages)) {
      const b = p.blocks.find((x) => x.id === blockId);
      if (b) return b;
    }
    return undefined;
  },

  setBlockTranslation(blockId, text) {
    const pages = { ...get().pages };
    for (const key of Object.keys(pages)) {
      const p = pages[Number(key)];
      const idx = p.blocks.findIndex((b) => String(b.id) === String(blockId));
      if (idx >= 0) {
        const blocks = p.blocks.slice();
        blocks[idx] = {
          ...blocks[idx],
          translation: text || null,
          translated: !!text,
          translation_edited: 1,
        };
        pages[Number(key)] = { ...p, blocks };
        set({ pages });
        return;
      }
    }
  },

  setBlockLayout(blockId, layout) {
    const pages = { ...get().pages };
    for (const key of Object.keys(pages)) {
      const p = pages[Number(key)];
      const idx = p.blocks.findIndex((b) => String(b.id) === String(blockId));
      if (idx >= 0) {
        const blocks = p.blocks.slice();
        blocks[idx] = { ...blocks[idx], layout };
        pages[Number(key)] = { ...p, blocks };
        set({ pages });
        return;
      }
    }
  },

  setBlockBox(blockId, bbox) {
    const pages = { ...get().pages };
    for (const key of Object.keys(pages)) {
      const p = pages[Number(key)];
      const idx = p.blocks.findIndex((b) => String(b.id) === String(blockId));
      if (idx >= 0) {
        const blocks = p.blocks.slice();
        blocks[idx] = { ...blocks[idx], bbox };
        pages[Number(key)] = { ...p, blocks };
        set({ pages });
        return;
      }
    }
  },

  setBlockSource(blockId, patch) {
    const pages = { ...get().pages };
    for (const key of Object.keys(pages)) {
      const p = pages[Number(key)];
      const idx = p.blocks.findIndex((b) => String(b.id) === String(blockId));
      if (idx >= 0) {
        const blocks = p.blocks.slice();
        const cur = blocks[idx].src_edit ?? { text: null, layout: null };
        const next = {
          text: patch.text !== undefined ? patch.text || null : cur.text,
          layout: patch.layout !== undefined ? patch.layout : cur.layout,
        };
        blocks[idx] = { ...blocks[idx], src_edit: next.text || next.layout ? next : null };
        pages[Number(key)] = { ...p, blocks };
        set({ pages });
        return;
      }
    }
  },

  async saveBlockTranslation(blockId, text) {
    get().setBlockTranslation(blockId, text);
    try {
      await api.putTranslation(blockId, text);
      window.dispatchEvent(new Event('pdftr:translations-changed'));
    } catch (e) {
      useViewStore.getState().toast(`保存译文失败：${errMsg(e)}`, 'error');
    }
  },

  async startTranslate(body) {
    set({ busy: true });
    try {
      const { job_id } = await api.translate(body);
      set({ busy: false });
      return job_id;
    } catch (e) {
      set({ busy: false });
      useViewStore.getState().toast(`发起翻译失败：${errMsg(e)}`, 'error');
      return null;
    }
  },

  async startRetranslateBlock(blockId) {
    set({ busy: true });
    try {
      const { job_id } = await api.retranslateBlock(blockId);
      set({ busy: false });
      return job_id;
    } catch (e) {
      set({ busy: false });
      useViewStore.getState().toast(`重新翻译失败：${errMsg(e)}`, 'error');
      return null;
    }
  },

  setJob(job) {
    // the reader went to another document while this one's job was being started: it is
    // followed from there (see useJobsElsewhere)
    const doc = job?.doc_id ?? job?.params?.doc_id;
    if (doc != null && String(doc) !== String(useDocStore.getState().activeId)) {
      window.dispatchEvent(new Event(JOBS_CHANGED));
      return;
    }
    set({ job });
  },

  patchJob(patch) {
    const { job } = get();
    if (job) set({ job: { ...job, ...patch } });
  },

  setFailedBlockIds: (ids) => set({ failedBlockIds: ids }),

  async refreshPage(docId, pageNo) {
    const existing = get().pages[pageNo];
    set({
      pages: {
        ...get().pages,
        [pageNo]: {
          pageNo,
          width: existing?.width ?? 595,
          height: existing?.height ?? 842,
          blocks: existing?.blocks ?? [],
          background: existing?.background ?? null,
          original: existing?.original ?? null,
          figures: existing?.figures ?? [],
          loading: true,
          loaded: existing?.loaded ?? false,
        },
      },
    });
    try {
      const data = await api.getPageBlocks(docId, pageNo);
      if (gone(docId)) return;
      set({
        pages: {
          ...get().pages,
          [pageNo]: {
            pageNo,
            width: data.width,
            height: data.height,
            blocks: data.blocks,
            background: data.background ?? null,
            original: data.original ?? null,
            figures: data.figures ?? [],
            loading: false,
            loaded: true,
          },
        },
      });
    } catch (e) {
      if (gone(docId)) return;
      useViewStore.getState().toast(`刷新第 ${pageNo} 页失败：${errMsg(e)}`, 'error');
      const cur = get().pages[pageNo];
      if (cur) set({ pages: { ...get().pages, [pageNo]: { ...cur, loading: false } } });
    }
  },

  reset() {
    set({ pages: {}, job: null, failedBlockIds: [], busy: false });
  },
}));
