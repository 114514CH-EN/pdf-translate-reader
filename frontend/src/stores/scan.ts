/**
 * 扫描版 PDF: how far the reading of a scanned document has got. The pages are read on this
 * computer (backend: services/scan_job.py) and arrive in batches; each time the document is
 * loaded again without losing the reader's place.
 */
import { create } from 'zustand';
import { api } from '../api/client';
import type { ScanStatus } from '../types';
import { useDocStore } from './doc';
import { useTranslationStore } from './translation';
import { useViewStore } from './view';

/** the PDF of a document was written anew: the original pane loads it again, in place */
export const PDF_CHANGED = 'pdftr:pdf-changed';
/** the original pane has its document on screen (fit to width measures it then) */
export const PANE_READY = 'pdftr:pane-ready';
/** all scanned pages of the open document have been read (the pet is glad) */
export const SCAN_DONE = 'pdftr:scan-done';

interface ScanState {
  docId: string | null;
  status: ScanStatus | null;
  /** finished while the reader was watching: say so until they close it */
  finished: boolean;
  /** the offer was declined earlier, but they are asking for it now */
  asked: boolean;
  /** begin to watch a document; returns how to stop */
  watch: (docId: string) => () => void;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  offer: () => void;
  close: () => void;
}

const err = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** publishing the caller has already got, per watched document */
let known = 0;
let poke: (() => void) | null = null;

/** New pages have come: the PDF, the page data on screen and the pictures' addresses. */
async function take(docId: string, pages: number[] | null) {
  const detail = await api.getDocument(docId);
  if (String(useDocStore.getState().activeId) !== docId) return;
  useDocStore.getState().patchDetail({ updated_at: detail.updated_at });
  window.dispatchEvent(new CustomEvent(PDF_CHANGED, { detail: { docId } }));
  const tr = useTranslationStore.getState();
  const here = useViewStore.getState().currentPage;
  const loaded = Object.keys(tr.pages).map(Number).filter((n) => !pages || pages.includes(n));
  loaded.sort((a, b) => Math.abs(a - here) - Math.abs(b - here));
  await Promise.all(loaded.map((n) => tr.refreshPage(docId, n)));
  window.dispatchEvent(new Event('pdftr:translations-changed')); // progress, outline, thumbnails
}

export const useScanStore = create<ScanState>((set, get) => ({
  docId: null,
  status: null,
  finished: false,
  asked: false,

  watch(docId) {
    let off = false;
    let timer = 0;
    let first = true;
    let busyNow = false; // one look at a time; a poke during one asks for another
    let again = false;
    set({ docId, status: null, finished: false, asked: false });
    const look = async () => {
      window.clearTimeout(timer);
      if (busyNow) {
        again = true;
        return;
      }
      busyNow = true;
      let next = 0;
      try {
        if (first) known = (await api.getDocument(docId)).scan_number ?? 0;
        const status = await api.getScan(docId, useViewStore.getState().currentPage, known);
        if (off) return;
        first = false;
        const was = get().status;
        set({ status });
        if (status.number !== known) {
          known = status.number;
          if (status.pages === null || status.pages.length) await take(docId, status.pages);
        }
        if (off) return;
        const busy = status.state === 'running' || status.state === 'stopping';
        if (busy) next = status.shown === 0 ? 700 : 1500;
        else if (was && (was.state === 'running' || was.state === 'stopping')) {
          void useDocStore.getState().loadDocuments();
          if (status.state === 'done') {
            set({ finished: true });
            window.dispatchEvent(new CustomEvent(SCAN_DONE, { detail: { pages: status.total } }));
          }
        }
      } catch {
        next = off ? 0 : 6000; // the program is restarting, perhaps
      } finally {
        busyNow = false;
      }
      if (again) {
        again = false;
        next = 50;
      }
      if (next && !off) timer = window.setTimeout(() => void look(), next);
    };
    poke = () => void look();
    void look();
    return () => {
      off = true;
      window.clearTimeout(timer);
      poke = null;
    };
  },

  async start() {
    const { docId } = get();
    if (!docId) return;
    try {
      const status = await api.startScan(docId, useViewStore.getState().currentPage);
      if (get().docId === docId) set({ status: { ...status, pages: [], number: known }, asked: false });
      poke?.();
    } catch (e) {
      useViewStore.getState().toast(`没能开始识别：${err(e)}`, 'error');
    }
  },

  async stop() {
    const { docId, status } = get();
    if (!docId) return;
    set({ asked: false, status: status && { ...status, state: status.state === 'running' ? 'stopping' : 'declined' } });
    try {
      await api.stopScan(docId);
    } catch {
      /* it goes on; the next look shows it */
    }
    poke?.();
  },

  offer: () => set({ asked: true }),
  close: () => set({ finished: false, asked: false }),
}));

/** Pages that are still pictures: why there is nothing to translate on them. */
export function unreadScan(): 'running' | 'waiting' | null {
  const s = useScanStore.getState();
  if (!s.status || s.docId !== String(useDocStore.getState().activeId)) return null;
  if (s.status.state === 'running') return 'running';
  return s.status.state === 'offer' || s.status.state === 'declined' ? 'waiting' : null;
}
