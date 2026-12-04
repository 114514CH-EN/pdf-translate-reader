import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { useDocStore } from '../stores/doc';
import { useHighlightStore } from '../stores/highlights';
import { useTranslationStore } from '../stores/translation';
import { useViewStore } from '../stores/view';
import type { PageProgress } from '../types';
import { resolveShortcuts, type ShortcutAction } from '../lib/shortcuts';
import { useSettingsStore } from '../stores/settings';
import { Icon } from './Icon';

const kb = (a: ShortcutAction) => {
  const c = resolveShortcuts(useSettingsStore.getState().settings.ui?.shortcuts)[a];
  return c ? `（${c}）` : '';
};

type State = 'done' | 'partial' | 'none' | 'failed' | 'empty';
const stateOf = (p?: PageProgress): State =>
  !p ? 'none' : p.failed > 0 ? 'failed' : p.total === 0 ? 'empty' : p.done >= p.total ? 'done' : p.done > 0 ? 'partial' : 'none';
const STATE_LABEL: Record<State, string> = {
  done: '已翻译',
  partial: '部分翻译',
  none: '未翻译',
  failed: '有翻译失败的段落',
  empty: '没有文字',
};

/**
 * 缩略图: every page as a small picture, left of the reading area — the page being read
 * marked, each page's translation state under it, pages with highlights or notes flagged.
 * Click one to go there (返回 brings you back). The pictures load as they scroll into view.
 */
export function ThumbRail({ docId }: { docId: string }) {
  const pageCount = useViewStore((s) => s.pageCount);
  const currentPage = useViewStore((s) => s.currentPage);
  const toggle = useViewStore((s) => s.toggleThumbs);
  const job = useTranslationStore((s) => s.job);
  const firstPage = useTranslationStore((s) => Object.values(s.pages).find((p) => p.loaded));
  const stamp = useDocStore((s) => (s.detail && String(s.detail.id) === docId ? s.detail.updated_at ?? '' : ''));
  const highlights = useHighlightStore((s) => (s.docId === docId ? s.items : []));
  const [progress, setProgress] = useState<Record<number, PageProgress>>({});
  const [notePages, setNotePages] = useState<Set<number>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);
  const hovering = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const r = await api.progress(docId);
      setProgress(Object.fromEntries(r.pages.map((p) => [p.page_no, p])));
    } catch {
      /* informational */
    }
  }, [docId]);
  useEffect(() => {
    void refresh();
    api
      .listNotes(docId)
      .then((ns) => setNotePages(new Set(ns.map((n) => n.page_no).filter((n): n is number => !!n))))
      .catch(() => undefined);
    const on = () => void refresh();
    window.addEventListener('pdftr:translations-changed', on);
    return () => window.removeEventListener('pdftr:translations-changed', on);
  }, [docId, refresh]);
  const jobDone = job?.done ?? -1;
  useEffect(() => {
    if (job) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Math.floor(jobDone / 10), job?.status]);

  // keep the page being read in sight (not while the pointer is in the column: that is browsing)
  useEffect(() => {
    if (hovering.current) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-thumb="${currentPage}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [currentPage]);

  const marked = new Set(highlights.map((h) => h.page_no));
  const ratio = firstPage ? firstPage.height / Math.max(firstPage.width, 1) : 842 / 595;
  const pages = Array.from({ length: pageCount || 0 }, (_, i) => i + 1);

  return (
    <aside className="thumb-rail" aria-label="缩略图">
      <div className="thumb-head">
        <span>缩略图</span>
        <span className="thumb-count">{`${pageCount} 页`}</span>
        <button type="button" className="icon-btn thumb-close" title={`收起缩略图${kb('toggleThumbs')}`} onClick={toggle}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <div
        className="thumb-list"
        ref={listRef}
        onPointerEnter={() => (hovering.current = true)}
        onPointerLeave={() => (hovering.current = false)}
      >
        {pages.map((n) => {
          const st = stateOf(progress[n]);
          const marks = [marked.has(n) && '有高亮', notePages.has(n) && '有笔记'].filter(Boolean) as string[];
          return (
            <button
              key={n}
              type="button"
              data-thumb={n}
              className={`thumb ${n === currentPage ? 'current' : ''}`}
              aria-current={n === currentPage ? 'page' : undefined}
              title={`第 ${n} 页 · ${STATE_LABEL[st]}${marks.length ? ' · ' + marks.join('、') : ''}`}
              onClick={() => useViewStore.getState().jumpPage(n)}
            >
              <span className="thumb-img" style={{ aspectRatio: `1 / ${ratio}` }}>
                <img
                  src={`/api/documents/${encodeURIComponent(docId)}/pages/${n}/thumb.jpg?r=${encodeURIComponent(stamp)}`}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                />
                {marks.length > 0 && <span className="thumb-mark" aria-hidden />}
              </span>
              <span className="thumb-foot">
                <span className={`thumb-tr ${st}`} aria-hidden />
                <span className="thumb-no">{n}</span>
              </span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}

/** 返回第 N 页: after a jump, the way back to where one was (Alt+←). */
export function JumpBack() {
  const hist = useViewStore((s) => s.jumpHistory);
  const currentPage = useViewStore((s) => s.currentPage);
  const jumpBack = useViewStore((s) => s.jumpBack);
  const drop = useViewStore((s) => s.dropJumpHistory);
  const to = hist[hist.length - 1];
  if (!to || to.page === currentPage) return null;
  return (
    <div className="jump-back" role="group" aria-label="返回跳转前的位置">
      <button type="button" className="jump-back-go" title={`回到跳转前的位置${kb('jumpBack')}`} onClick={jumpBack}>
        <Icon name="prev" size={14} />
        {`返回第 ${to.page} 页`}
      </button>
      <button type="button" className="jump-back-x" aria-label="不用了" title="不用了" onClick={drop}>
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}
