import { useEffect, useRef, useState, type RefObject } from 'react';
import * as pdfjs from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { api } from '../api/client';
import { pageAtFraction, scrollPageIntoView } from '../hooks/useSyncScroll';
import { useDocStore } from '../stores/doc';
import { PANE_READY, PDF_CHANGED } from '../stores/scan';
import { useViewStore } from '../stores/view';
import { HighlightLayer } from './HighlightLayer';
import { useTranslationStore } from '../stores/translation';
import type { Block } from '../types';

pdfjs.GlobalWorkerOptions.workerSrc = pdfjsWorker;
/** what Chinese, Japanese and Korean PDFs need when they name a standard encoding instead of carrying their own */
const CMAPS = { cMapUrl: '/cmaps/', cMapPacked: true };

interface PageDims {
  width: number; // pt
  height: number; // pt
}

const DEFAULT_DIMS: PageDims = { width: 595, height: 842 };
const VIRTUAL_PAD = 2; // render current ± 2

function bboxStyle(b: Block, zoom: number): React.CSSProperties {
  const [x0, y0, x1, y1] = b.bbox;
  return {
    left: x0 * zoom,
    top: y0 * zoom,
    width: Math.max(1, (x1 - x0) * zoom),
    height: Math.max(1, (y1 - y0) * zoom),
  };
}

/** Translucent overlay rect over a source block (highlight + sync anchor). */
function BlockOverlay({
  block,
  zoom,
  hovered,
  flash,
}: {
  block: Block;
  zoom: number;
  hovered: boolean;
  flash: boolean;
}) {
  const flashSeq = useViewStore((s) => s.flashSeq);
  return (
    <div
      key={flash ? `f${flashSeq}` : undefined}
      className={`block-overlay ${hovered ? 'hovered' : ''} ${flash ? 'flash' : ''}`}
      data-block-id={block.id}
      style={bboxStyle(block, zoom)}
    />
  );
}

/*
 * Drawing pages without stutter in long documents:
 *  - a page that was drawn recently is kept as a bitmap, so coming back to it is instant;
 *  - while the reader is scrolling fast, pages that only fly past are not drawn at all —
 *    the small thumbnail under the canvas stands in until scrolling pauses;
 *  - the text layer (selection, look-up) is built when the browser is idle.
 */
const bitmaps = new Map<string, ImageBitmap>(); // LRU: oldest first
/** the same document loaded again after its file has changed: pictures of its pages are not the same */
const edition = new WeakMap<PDFDocumentProxy, number>();
let editions = 0;
const BITMAP_LIMIT = 8;
function keepBitmap(key: string, bm: ImageBitmap) {
  const prev = bitmaps.get(key);
  if (prev && prev !== bm) prev.close(); // never the one being kept: moving it to the front must not spoil it
  bitmaps.delete(key);
  bitmaps.set(key, bm);
  while (bitmaps.size > BITMAP_LIMIT) {
    const [k, old] = bitmaps.entries().next().value as [string, ImageBitmap];
    old.close();
    bitmaps.delete(k);
  }
}
/** a closed bitmap reports 0 × 0: drawing it throws */
const usable = (bm: ImageBitmap | undefined | null): bm is ImageBitmap => !!bm && bm.width > 0 && bm.height > 0;
function cachedBitmap(key: string): ImageBitmap | null {
  const bm = bitmaps.get(key);
  if (bm && !usable(bm)) bitmaps.delete(key);
  return usable(bm) ? bm : null;
}
function anyBitmap(prefix: string): ImageBitmap | null {
  let found: ImageBitmap | null = null;
  for (const [k, bm] of bitmaps) if (k.startsWith(prefix) && usable(bm)) found = bm;
  return found;
}
let lastScroll = 0;
if (typeof window !== 'undefined') {
  window.addEventListener('scroll', () => (lastScroll = performance.now()), { capture: true, passive: true });
}
const onScreen = (el: Element | null) => {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.top < window.innerHeight;
};
/**
 * Resolves once scrolling has paused for a moment (false if cancelled meanwhile). A page that
 * is on screen does not wait for the scrolling to stop altogether: after a short while it is
 * drawn anyway, so a long steady scroll does not show only previews.
 */
async function scrollPause(cancelled: () => boolean, el: () => Element | null, quiet = 120, patience = 220): Promise<boolean> {
  const start = performance.now();
  let prev: { t: number; top: number } | null = null;
  while (!cancelled()) {
    const now = performance.now();
    const wait = quiet - (now - lastScroll);
    if (wait <= 0) return true;
    const node = el();
    if (node && onScreen(node)) {
      // flung past at speed (over ~12 px a millisecond), it would be gone before it was drawn
      const top = node.getBoundingClientRect().top;
      const speed = prev ? Math.abs(top - prev.top) / Math.max(now - prev.t, 1) : Infinity; // px per ms
      prev = { t: now, top };
      if (now - start >= patience && speed < 12) return true;
    } else prev = null;
    await new Promise((r) => window.setTimeout(r, Math.min(wait, 50)));
  }
  return false;
}
const idle = (fn: () => void) =>
  typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(fn, { timeout: 700 }) : window.setTimeout(fn, 60);

/**
 * What a page shows before it is drawn sharp: the small thumbnail (usually cached already),
 * covered by the larger preview once that has loaded.
 */
function PagePictures({ thumb, preview, lazy }: { thumb: string; preview: string | null; lazy?: boolean }) {
  const loading = lazy ? 'lazy' : undefined;
  return (
    <>
      <img className="pdf-thumb-under" src={thumb} alt="" loading={loading} decoding="async" draggable={false} />
      {preview && (
        <img className="pdf-thumb-under pdf-preview-under" src={preview} alt="" loading={loading} decoding="async" draggable={false} />
      )}
    </>
  );
}

function PdfPageView({
  doc,
  pageNo,
  zoom,
  dims,
  blocks,
  hoverId,
  thumb,
  preview,
}: {
  doc: PDFDocumentProxy;
  pageNo: number;
  zoom: number;
  dims: PageDims;
  blocks: Block[];
  hoverId: string | null;
  thumb: string | null;
  preview: string | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const flashId = useViewStore((s) => s.flashBlockId);
  const [drawn, setDrawn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const isCancelled = () => cancelled;
    let task: RenderTask | null = null;
    let page: PDFPageProxy | null = null;
    let layer: InstanceType<typeof pdfjs.TextLayer> | null = null;
    const dpr = window.devicePixelRatio || 1;
    const pageKey = `${doc.fingerprints?.[0] ?? ''}~${edition.get(doc) ?? 0}:${pageNo}:`;
    const key = `${pageKey}${zoom}:${dpr}`;

    const textLayer = (viewport: ReturnType<PDFPageProxy['getViewport']>) =>
      idle(() => {
        if (cancelled || !page || !textLayerRef.current) return;
        const tl = textLayerRef.current;
        tl.replaceChildren();
        layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport });
        layer.render().catch(() => undefined);
      });

    (async () => {
      try {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const w = Math.floor(dims.width * zoom * dpr);
        const h = Math.floor(dims.height * zoom * dpr);
        let cached = cachedBitmap(key);
        // a picture right away: this page at this size, or at another zoom (scaled) meanwhile
        const quick = cached ?? anyBitmap(pageKey);
        let shown = false;
        if (quick) {
          try {
            canvas.width = w;
            canvas.height = h;
            canvas.getContext('2d')?.drawImage(quick, 0, 0, w, h);
            shown = true;
          } catch {
            // the cached picture is unusable: forget it and draw the page afresh
            for (const [k, bm] of bitmaps) if (bm === quick) bitmaps.delete(k);
            cached = null;
          }
        }
        setDrawn(shown);
        if (cached) keepBitmap(key, cached); // most recently used
        page = await doc.getPage(pageNo);
        if (cancelled || !canvasRef.current) return;
        const viewport = page.getViewport({ scale: zoom });
        if (cached) {
          textLayer(viewport);
          return;
        }
        if (!(await scrollPause(isCancelled, () => canvasRef.current))) return;
        // draw off screen, then put it on the canvas in one go (no half-drawn page)
        const off = document.createElement('canvas');
        off.width = Math.floor(viewport.width * dpr);
        off.height = Math.floor(viewport.height * dpr);
        const ctx = off.getContext('2d');
        if (!ctx) return;
        const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined;
        task = page.render({ canvasContext: ctx, viewport, transform });
        await task.promise;
        if (cancelled || !canvasRef.current) return;
        const c = canvasRef.current;
        c.width = off.width;
        c.height = off.height;
        c.getContext('2d')?.drawImage(off, 0, 0);
        setDrawn(true);
        createImageBitmap(off).then((bm) => keepBitmap(key, bm), () => undefined);
        textLayer(viewport);
      } catch (e) {
        if (!cancelled && (e as Error)?.name !== 'RenderingCancelledException') {
          console.warn(`第 ${pageNo} 页渲染失败`, e);
        }
      }
    })();

    return () => {
      cancelled = true;
      try {
        task?.cancel();
        layer?.cancel(); // still writing its words: the next one would find them among its own
      } catch {
        /* already finished */
      }
    };
  }, [doc, pageNo, zoom, dims.width, dims.height]);

  return (
    <div
      className="pdf-page"
      data-page-no={pageNo}
      style={{
        width: dims.width * zoom,
        height: dims.height * zoom,
        '--scale-factor': zoom,
      } as React.CSSProperties}
    >
      {!drawn && thumb && <PagePictures thumb={thumb} preview={preview} />}
      <canvas ref={canvasRef} className="pdf-canvas" style={{ width: dims.width * zoom, height: dims.height * zoom }} />
      <HighlightLayer pageNo={pageNo} pane="src" zoom={zoom} />
      <div ref={textLayerRef} className="textLayer" aria-hidden="false" />
      {blocks.map((b) => (
        <BlockOverlay key={b.id} block={b} zoom={zoom} hovered={hoverId === b.id} flash={flashId !== null && flashId === String(b.id)} />
      ))}
      {!drawn && !thumb && <div className="page-rendering">渲染中…</div>}
    </div>
  );
}

/**
 * Left pane: PDF pages rendered with pdf.js canvas + text layer (selectable),
 * continuous vertical column, canvas virtualization around the current page.
 */
export function PdfPane({
  scrollRef,
  docId,
}: {
  scrollRef: RefObject<HTMLDivElement>;
  docId: string | null;
}) {
  const zoom = useViewStore((s) => s.zoom);
  const currentPage = useViewStore((s) => s.currentPage);
  const setPageCount = useViewStore((s) => s.setPageCount);
  const pageNavSeq = useViewStore((s) => s.pageNavSeq);
  const hoverId = useViewStore((s) => s.hoverBlockId);
  const toast = useViewStore((s) => s.toast);
  const pagesMap = useTranslationStore((s) => s.pages);
  const loadPage = useTranslationStore((s) => s.loadPage);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [dims, setDims] = useState<Record<number, PageDims>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0); // 重新加载
  // pages can be added, moved or edited: the document's last change keys its thumbnails
  const stamp = useDocStore((s) => (s.detail && String(s.detail.id) === docId ? s.detail.updated_at ?? '' : ''));
  // which document the loaded PDF is: while switching, the old one is still shown for a moment
  const [pdfFor, setPdfFor] = useState<string | null>(null);
  const thumbUrl = (n: number) =>
    docId && pdfFor === docId
      ? `/api/documents/${encodeURIComponent(docId)}/pages/${n}/thumb.jpg?r=${encodeURIComponent(stamp)}`
      : null;
  const previewUrl = (n: number) => thumbUrl(n)?.replace('/thumb.jpg?', '/preview.jpg?') ?? null;

  // ---- load PDF document bytes from backend ----
  useEffect(() => {
    if (!docId) {
      setPdfDoc(null);
      setDims({});
      setError(null);
      return;
    }
    let cancelled = false;
    let task: ReturnType<typeof pdfjs.getDocument> | null = null;
    setLoading(true);
    setError(null);
    setPdfDoc(null);

    // The request can hang or drop while the program restarts (an update, a second start
    // that hands over to the running one): limit each try, and try again a few times
    // before giving up, instead of showing "正在加载 PDF…" forever.
    let ctl: AbortController | null = null;
    const fetchPdf = async (): Promise<ArrayBuffer> => {
      const waits = [1000, 2000, 4000, 8000];
      for (let i = 0; ; i++) {
        ctl = new AbortController();
        const timer = window.setTimeout(() => ctl?.abort(), 30000);
        try {
          const res = await fetch(api.documentFileUrl(docId), { cache: 'no-store', signal: ctl.signal }); // pages may have been added
          if (res.ok) return await res.arrayBuffer();
          // 4xx (gone, not allowed): no point in asking again
          if (res.status < 500 || i >= waits.length) throw new Error(`获取 PDF 失败 (${res.status})`);
        } catch (e) {
          if (cancelled) throw e;
          if (e instanceof Error && e.message.startsWith('获取 PDF 失败')) throw e;
          if (i >= waits.length) throw new Error('连不上软件的后台服务');
        } finally {
          window.clearTimeout(timer);
        }
        await new Promise((r) => window.setTimeout(r, waits[i]));
        if (cancelled) throw new Error('cancelled');
      }
    };

    (async () => {
      try {
        const data = await fetchPdf();
        if (cancelled) return;
        task = pdfjs.getDocument({ data, ...CMAPS });
        const doc = await task.promise;
        if (cancelled) return;
        setPdfDoc(doc);
        setPdfFor(docId);
        setPageCount(doc.numPages);
        // pre-fetch first-page dims so layout has real sizes quickly
        const p1 = await doc.getPage(1);
        if (cancelled) return;
        const v1 = p1.getViewport({ scale: 1 });
        setDims((d) => ({ ...d, 1: { width: v1.width, height: v1.height } }));
        // fill remaining page dims lazily in background
        void (async () => {
          const next: Record<number, PageDims> = {};
          for (let i = 2; i <= doc.numPages; i++) {
            if (cancelled) return;
            try {
              const vp = (await doc.getPage(i)).getViewport({ scale: 1 });
              next[i] = { width: vp.width, height: vp.height };
            } catch {
              next[i] = DEFAULT_DIMS;
            }
          }
          if (!cancelled) setDims((d) => ({ ...d, ...next }));
        })();
        setLoading(false);
      } catch (e) {
        if (!cancelled) {
          setLoading(false);
          setError(e instanceof Error ? e.message : String(e));
          toast('PDF 加载失败', 'error');
        }
      }
    })();

    return () => {
      cancelled = true;
      (ctl as AbortController | null)?.abort();
      try {
        void task?.destroy();
      } catch {
        /* noop */
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // reload only when the document changes (a ref-based token used to change one
    // render late and reloaded the PDF on the first page navigation)
  }, [docId, attempt]);

  // ---- the file was written anew (scanned pages have been read): load it and swap it in ----
  // The old pages stay on screen until the new ones can take their place.
  const swapped = useRef<ReturnType<typeof pdfjs.getDocument> | null>(null);
  useEffect(() => {
    if (!docId) return;
    let gone = false;
    let turn = 0;
    const on = async (e: Event) => {
      if (String((e as CustomEvent<{ docId: string }>).detail.docId) !== String(docId)) return;
      const mine = ++turn;
      const stale = () => gone || mine !== turn;
      try {
        const res = await fetch(api.documentFileUrl(docId), { cache: 'no-store' });
        if (!res.ok || stale()) return;
        const task = pdfjs.getDocument({ data: await res.arrayBuffer(), ...CMAPS });
        const next = await task.promise;
        const size = async (n: number) => {
          const v = (await next.getPage(n)).getViewport({ scale: 1 });
          return { width: v.width, height: v.height };
        };
        const sizes: Record<number, PageDims> = {};
        for (let n = 1; n <= next.numPages && !stale(); n++) sizes[n] = await size(n);
        // text that is being selected would be lost: wait until that is over
        const el = scrollRef.current;
        const selecting = () => {
          const sel = window.getSelection();
          return !!sel && !sel.isCollapsed && !!el && el.contains(sel.anchorNode);
        };
        for (let i = 0; i < 40 && selecting() && !stale(); i++) await new Promise((r) => window.setTimeout(r, 500));
        if (stale()) {
          void task.destroy();
          return;
        }
        edition.set(next, ++editions);
        const old = swapped.current;
        swapped.current = task;
        setPdfDoc(next);
        setPdfFor(docId);
        setPageCount(next.numPages);
        setDims(sizes);
        window.setTimeout(() => void old?.destroy(), 3000);
      } catch {
        /* the pages on screen stay; the next change loads it again */
      }
    };
    window.addEventListener(PDF_CHANGED, on);
    return () => {
      gone = true;
      window.removeEventListener(PDF_CHANGED, on);
      void swapped.current?.destroy();
      swapped.current = null;
    };
  }, [docId, scrollRef, setPageCount]);

  useEffect(() => {
    if (pdfDoc && !loading) window.dispatchEvent(new Event(PANE_READY));
  }, [pdfDoc, loading]);

  // ---- track current page from scroll position ----
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !pdfDoc) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        // the page at the middle of the pane (a binary search: measuring every page of a
        // long document on every frame was a good part of what made it stutter)
        const best = Number(pageAtFraction(el, 0.5) ?? 0);
        if (best > 0) useViewStore.getState().followPage(best);
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
    // `loading` matters: while it is true the pane renders a placeholder without the
    // scroll ref, so binding on pdfDoc alone attached to nothing and the current page
    // never followed scrolling (later pages then never rendered / loaded).
  }, [pdfDoc, loading, scrollRef]);

  // ---- scroll to page on nav request ----
  useEffect(() => {
    if (pageNavSeq === 0) return;
    const el = scrollRef.current;
    if (!el) return;
    // react to explicit nav requests only — not to scroll-driven page changes
    scrollPageIntoView(el, useViewStore.getState().currentPage, 'auto');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageNavSeq, scrollRef]);

  // ---- virtualization: which pages to render ----
  const pageCount = pdfDoc?.numPages ?? 0;
  const first = Math.max(1, currentPage - VIRTUAL_PAD);
  const last = Math.min(pageCount, currentPage + VIRTUAL_PAD);

  // ---- lazy-load block data for rendered pages (anchors + overlays) ----
  useEffect(() => {
    if (!docId) return;
    for (let n = first; n <= last; n++) {
      void loadPage(docId, n);
    }
  }, [docId, first, last, loadPage]);

  if (!docId) {
    return (
      <div className="pdf-pane pane-empty">
        <div className="empty-hint">请先上传 PDF</div>
      </div>
    );
  }
  if (loading) {
    return (
      <div className="pdf-pane pane-empty">
        <div className="empty-hint">正在加载 PDF…</div>
      </div>
    );
  }
  if (error || !pdfDoc) {
    return (
      <div className="pdf-pane pane-empty">
        <div className="empty-hint">
          PDF 加载失败{error ? `：${error}` : ''}
          <div>
            <button type="button" className="btn btn-sm" onClick={() => setAttempt((n) => n + 1)}>
              重新加载
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="pdf-pane" ref={scrollRef}>
      <div className="pdf-column">
        {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => {
          const d = dims[n] ?? DEFAULT_DIMS;
          const near = n >= first && n <= last;
          const pageBlocks = pagesMap[n]?.blocks ?? [];
          return (
            <div key={n} className="pdf-page-slot" data-page-no={n}>
              {near && pdfDoc ? (
                <PdfPageView
                  doc={pdfDoc}
                  pageNo={n}
                  zoom={zoom}
                  dims={d}
                  blocks={pageBlocks}
                  hoverId={hoverId}
                  thumb={thumbUrl(n)}
                  preview={previewUrl(n)}
                />
              ) : (
                <div
                  className="pdf-page pdf-page-placeholder"
                  data-page-no={n}
                  style={{ width: d.width * zoom, height: d.height * zoom }}
                >
                  {/* far pages: their small picture, so a fast scroll never shows blank sheets */}
                  {thumbUrl(n) ? (
                    <PagePictures thumb={thumbUrl(n)!} preview={previewUrl(n)} lazy />
                  ) : (
                    <div className="page-placeholder-label">第 {n} 页</div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
