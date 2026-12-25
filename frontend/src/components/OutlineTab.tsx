import { useEffect, useRef, useState } from 'react';
import { useChatStore } from '../stores/chat';
import { useDocStore } from '../stores/doc';
import { usePaperIndex, usePaperIndexStore } from '../stores/paperIndex';
import { readingSpot, useViewStore } from '../stores/view';
import { Icon } from './Icon';

const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', ' ']);

/** Go to a place in the document and outline the block there. */
export function jumpTo(page: number, y: number, blockId: number | null, pageHeight?: number) {
  const view = useViewStore.getState();
  const frac = pageHeight ? Math.max(0, y / pageHeight - 0.04) : 0;
  view.jumpPage(page, frac);
  if (blockId != null) window.setTimeout(() => view.flashBlock(String(blockId)), 260);
}

function Section({ title, count, children, initial = true }: { title: string; count?: number; children: React.ReactNode; initial?: boolean }) {
  const [open, setOpen] = useState(initial);
  return (
    <section className="ol-section">
      <button type="button" className="ol-section-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? 'chevronDown' : 'next'} size={13} />
        <span>{title}</span>
        {count != null && <span className="ol-count">{count}</span>}
      </button>
      {open && children}
    </section>
  );
}

/**
 * 目录: the paper (when it was found as one), its sections, figures and tables, and its
 * references — each a place to jump to; a reference can be looked up and imported.
 */
export function OutlineTab({ docId }: { docId: string | null }) {
  const detail = useDocStore((s) => s.detail);
  const idx = usePaperIndex(docId);
  const state = usePaperIndexStore((s) => (docId ? s.byDoc[docId] : undefined));
  const load = usePaperIndexStore((s) => s.load);
  const openPaperSearch = useViewStore((s) => s.openPaperSearch);
  const currentPage = useViewStore((s) => s.currentPage);
  const [absOpen, setAbsOpen] = useState(false);
  const send = useChatStore((s) => s.send);
  const streaming = useChatStore((s) => s.streaming);
  const setSidebarTab = useViewStore((s) => s.setSidebarTab);

  useEffect(() => {
    if (docId) void load(docId, true);
  }, [docId, load]);
  useEffect(() => {
    // a heading was translated again, or its translation edited
    let timer = 0;
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => docId && void load(docId, true), 700);
    };
    window.addEventListener('pdftr:translations-changed', soon);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pdftr:translations-changed', soon);
    };
  }, [docId, load]);

  // the section one went to stays marked until one scrolls on: near the end of the document, or
  // with two headings close together, another one would be nearer the top third
  const [picked, setPicked] = useState<number | null>(null);
  const pickedAt = useRef(0);
  const go = (i: number) => {
    const o = idx!.outline[i];
    pickedAt.current = Date.now();
    setPicked(i);
    jumpTo(o.page, o.y, o.block_id, h(o.page));
  };
  useEffect(() => {
    if (picked == null) return;
    const on = (e: Event) => {
      if (Date.now() - pickedAt.current < 150) return; // the click that picked it
      if (e.type === 'keydown' && !SCROLL_KEYS.has((e as KeyboardEvent).key)) return;
      if (e.type === 'pointerdown' && (e.target as Element).closest?.('.sidebar')) return;
      setPicked(null);
    };
    const kinds = ['wheel', 'touchmove', 'pointerdown', 'keydown'];
    for (const k of kinds) document.addEventListener(k, on, { capture: true, passive: true });
    return () => {
      for (const k of kinds) document.removeEventListener(k, on, { capture: true });
    };
  }, [picked]);
  useEffect(() => setPicked(null), [docId]);

  const [byDom, setByDom] = useState<number | null>(null);
  useEffect(() => {
    if (!idx) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const pane = document.querySelector('.pane-right:not([aria-hidden]) .translation-pane');
      if (!pane || pane.classList.contains('book-view')) return setByDom(bySpot());
      // a third of the way down; higher at the very beginning and lower towards the end, where
      // the last sections could not be scrolled up that far
      const tall = pane.clientHeight;
      const rest = pane.scrollHeight - pane.scrollTop - tall;
      const down = Math.max(Math.min(tall / 3, pane.scrollTop + 90), tall - Math.max(rest, 0));
      const line = pane.getBoundingClientRect().top + down;
      let found: number | null = null;
      let first: number | null = null;
      idx.outline.forEach((o, i) => {
        if (o.block_id == null) return;
        const el = pane.querySelector(`[data-block-id="${o.block_id}"]`);
        if (!el) return;
        first ??= i;
        if (el.getBoundingClientRect().top <= line) found = i;
      });
      // all of the headings on screen are still to come: one is in the section before them
      setByDom(found ?? (first == null ? bySpot() : first > 0 ? first - 1 : null));
    };
    // without the headings on screen (原文 alone, the book): by how far down the page one is
    const bySpot = (): number | null => {
      const at = readingSpot();
      if (!at) return null;
      return idx.outline.reduce<number | null>((acc, o, i) => {
        const down = o.y / (idx.page_sizes?.[String(o.page)]?.[1] || 842);
        return o.page < at.page || (o.page === at.page && down <= at.frac + 0.2) ? i : acc;
      }, null);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('scroll', onScroll, true);
      cancelAnimationFrame(raf);
    };
  }, [idx, currentPage]);

  if (!docId) return <div className="ol-empty">打开一份文档后，这里会列出它的章节、图表和参考文献。</div>;
  const paper = detail && String(detail.id) === docId ? detail.paper : null;
  const h = (page: number) => idx?.page_sizes?.[String(page)]?.[1];
  const figs = idx ? Object.values(idx.figs).sort((a, b) => a.page - b.page || a.y - b.y) : [];
  const refs = idx ? Object.values(idx.refs) : [];
  // the section being read: the last heading scrolled past the top third of the text
  const here = picked ?? byDom ?? -1;

  return (
    <div className="ol-tab">
      {paper && (
        <div className="ol-paper">
          <div className="ol-paper-title">{paper.title}</div>
          {paper.authors?.length > 0 && <div className="ol-paper-authors">{paper.authors.join(', ')}</div>}
          <div className="ol-paper-meta">
            {[paper.year, paper.venue].filter(Boolean).join(' · ')}
            {paper.doi && !paper.doi.toLowerCase().startsWith('10.48550/') && (
              <a href={`https://doi.org/${paper.doi}`} target="_blank" rel="noreferrer">
                DOI
              </a>
            )}
            {paper.arxiv && (
              <a href={`https://arxiv.org/abs/${paper.arxiv}`} target="_blank" rel="noreferrer">
                arXiv
              </a>
            )}
          </div>
          {paper.abstract && (
            <button type="button" className={`ol-paper-abs ${absOpen ? 'open' : ''}`} onClick={() => setAbsOpen(!absOpen)}>
              {paper.abstract}
            </button>
          )}
        </div>
      )}
      {state === 'loading' && !idx && <div className="ol-empty">正在整理目录…</div>}
      {state === 'error' && <div className="ol-empty">目录没能读出来，稍后再打开这一页试试。</div>}
      {idx && (
        <>
          <Section title="章节" count={idx.outline.length}>
            {idx.outline.length === 0 ? (
              <div className="ol-empty">这份文档没有识别出章节标题。</div>
            ) : (
              <ul className="ol-list">
                {idx.outline.map((o, i) => (
                  <li key={`${o.page}-${i}`} className="ol-row">
                    <button
                      type="button"
                      className={`ol-item lv${o.level} ${i === here ? 'here' : ''}`}
                      aria-current={i === here ? 'true' : undefined}
                      onClick={() => go(i)}
                    >
                      <span className="ol-item-text">
                        {o.title}
                        {o.title_zh && o.title_zh !== o.title && <span className="ol-item-zh">{o.title_zh}</span>}
                      </span>
                      <span className="ol-page">{o.page}</span>
                    </button>
                    {o.block_id != null && (
                      <button
                        type="button"
                        className="ol-explain"
                        title="让阅读助手讲解这一节"
                        disabled={streaming}
                        onClick={() => {
                          setSidebarTab('assistant');
                          void send(`讲解这一节：${o.title}`, o.page, { mode: 'section', sectionId: o.block_id! });
                        }}
                      >
                        讲解
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Section>
          {figs.length > 0 && (
            <Section title="图表" count={figs.length}>
              <ul className="ol-list">
                {figs.map((f) => (
                  <li key={f.key}>
                    <button type="button" className="ol-item ol-fig" onClick={() => jumpTo(f.page, f.y, f.block_id, h(f.page))}>
                      <span className="ol-item-text">
                        <b>{f.label}</b> {f.caption.slice(f.label.length).replace(/^[\s.:：\-—|]+/, '')}
                      </span>
                      <span className="ol-page">{f.page}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {refs.length > 0 && (
            <Section title="参考文献" count={refs.length} initial={refs.length <= 40}>
              <ul className="ol-list ol-refs">
                {refs.map((r) => (
                  <li key={r.key} className="ol-ref">
                    <button type="button" className="ol-ref-text" onClick={() => jumpTo(r.page, r.y, r.block_id, h(r.page))}>
                      {r.text}
                    </button>
                    <button
                      type="button"
                      className="link-btn ol-ref-find"
                      title={`查找这篇论文：${r.query}`}
                      onClick={() => openPaperSearch(r.query)}
                    >
                      找这篇
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
    </div>
  );
}
