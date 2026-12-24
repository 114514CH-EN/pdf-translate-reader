import { useEffect, useRef, useState } from 'react';
import { useViewStore } from '../stores/view';
import type { DocumentRow } from '../types';
import { useDocStore } from '../stores/doc';
import { useLibraryStore } from '../stores/library';
import { useReviewStore } from '../stores/review';
import { Icon } from './Icon';
import { withTransition } from '../lib/transition';
import { findPapers, newBlank, pickFiles, pickFolder } from '../lib/addDocs';
import { useSettingsStore } from '../stores/settings';
import { AddButton } from './AddMenu';
import { openDocMenu } from './library/DocMenu';
import { CourseBar, PickBar, ShelfTabs, WeekHead, groupsOf, useDocDrop } from './library/Shelf';
import { DOC_DRAG } from './library/drag';

/**
 * What the window shows when no document is open: the library as cards to pick up
 * where you left off, or — the very first time — how to start.
 *
 * (It used to be two grey panes saying 「请先上传 PDF」 three times.)
 */
type Sort = 'recent' | 'name' | 'progress' | 'pages';

/** "今天" / "昨天" / "3 天前" / "2026-10-02" — when a document was last opened (the server keeps UTC) */
function ago(v: string | null): string {
  if (!v) return '还没打开过';
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(v) || !v.includes(' ') ? v : v.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return '';
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return '今天打开过';
  if (days === 1) return '昨天打开过';
  if (days < 30) return `${days} 天前打开过`;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} 打开过`;
}

/** Today's cards, one line between what is being read and the library. */
function ReviewStrip() {
  const today = useReviewStore((s) => s.today);
  const openToday = useReviewStore((s) => s.openToday);
  if (!today || (!today.cards.length && !today.learning)) return null;
  const n = today.cards.length;
  return (
    <section className="home-review" aria-label="复习">
      <span className="home-review-pile" aria-hidden="true">
        {Array.from({ length: Math.min(6, Math.max(1, n)) }, (_, i) => (
          <i key={i} style={{ ['--i' as string]: i }} />
        ))}
      </span>
      <div>
        <strong>{n ? `今天有 ${n} 张卡片` : '今天的复习做完了'}</strong>
        <span>
          {n
            ? `大约 ${Math.max(1, Math.round((n * 12) / 60))} 分钟${today.done ? `，已经做了 ${today.done} 张` : ''}`
            : `在记 ${today.learning} 张${today.ahead[0]?.n ? `，明天 ${today.ahead[0].n} 张` : ''}`}
        </span>
      </div>
      <button type="button" className={`btn${n ? ' btn-primary' : ''}`} onClick={() => void openToday()}>
        {n ? '开始复习' : '看看'}
      </button>
    </section>
  );
}

export default function HomeView() {
  const documents = useDocStore((s) => s.documents);
  const openDocument = useDocStore((s) => s.openDocument);
  const uploading = useDocStore((s) => s.uploading);
  const setHomeOpen = useViewStore((s) => s.setHomeOpen);
  const openSettings = useViewStore((s) => s.openSettings);
  const unset = useSettingsStore((s) => s.settings.api.configured === false);
  const courses = useLibraryStore((s) => s.courses);
  const shelf = useLibraryStore((s) => s.shelf);
  const course = courses.find((c) => c.id === shelf) ?? null;
  // 整理: documents ticked, to be put into a course or a week together
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const { dropProps, over } = useDocDrop();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  // 悬停预览: rest the pointer on a card for a moment and it comes forward with more to see
  const [peek, setPeek] = useState<{ id: string; x: number; y: number; w: number } | null>(null);
  const peekTimer = useRef(0);
  const armPeek = (id: string, el: HTMLElement) => {
    window.clearTimeout(peekTimer.current);
    peekTimer.current = window.setTimeout(() => {
      const r = el.getBoundingClientRect();
      setPeek({ id, x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width });
    }, 480);
  };
  const dropPeek = (soon = true) => {
    window.clearTimeout(peekTimer.current);
    if (soon) peekTimer.current = window.setTimeout(() => setPeek(null), 120);
    else setPeek(null);
  };
  useEffect(() => () => window.clearTimeout(peekTimer.current), []);

  if (documents.length === 0) {
    return (
      <div className="home">
        <div className="home-start">
          <button type="button" className="home-drop" onClick={pickFiles} disabled={uploading}>
            <span className="home-drop-icon">
              <Icon name="upload" size={26} />
            </span>
            <span className="home-drop-title">{uploading ? '正在添加…' : '把 PDF、Word 或 PPT 拖到这里'}</span>
            <span className="home-drop-sub">一整门课的文件夹也可以，或者点击选择文件</span>
          </button>
          <div className="home-ways">
            <button type="button" className="btn" onClick={pickFolder}>
              <Icon name="library" size={15} />
              导入一个文件夹
            </button>
            <button type="button" className="btn" onClick={findPapers} title="输入 arXiv 编号、DOI 或标题，下载论文并导入">
              <Icon name="globe" size={15} />
              找论文
            </button>
            <button type="button" className="btn" onClick={newBlank} disabled={uploading} title="从一张空白页开始，自己写一份 PDF">
              <Icon name="docPlus" size={15} />
              新建空白文档
            </button>
          </div>
          <ol className="home-steps">
            <li>添加一份 PDF、Word 或 PPT（论文、课件、手册都可以）</li>
            <li>
              {unset ? (
                <button type="button" className="link-btn" onClick={() => openSettings('translate')}>
                  设置翻译服务
                </button>
              ) : (
                <span>翻译服务已经设置好</span>
              )}
              <span>，再点「翻译全文」</span>
            </li>
            <li>左边原文、右边译文，版式一致，对照着读</li>
          </ol>
        </div>
      </div>
    );
  }

  const state = (d: DocumentRow) => {
    const total = d.blocks_total ?? 0;
    const pct = total > 0 ? Math.round(((d.blocks_done ?? 0) / total) * 100) : 0;
    const label = total === 0 ? '无文字' : pct >= 100 ? '已译完' : pct > 0 ? `已译 ${pct}%` : '未翻译';
    return { pct, label };
  };
  const thumb = (d: DocumentRow, page = 1) =>
    `/api/documents/${encodeURIComponent(d.id)}/pages/${page}/original.png?r=${encodeURIComponent(d.updated_at ?? '')}`; // pages can be reordered
  const go = (d: DocumentRow) => {
    dropPeek(false);
    withTransition(() => {
      setHomeOpen(false);
      void openDocument(String(d.id));
    });
  };

  // the list arrives most-recently-opened first: the first one is where the reader left off
  const current = documents[0];
  const at = Math.min(Math.max(current.last_page ?? 1, 1), current.page_count || 1);
  const started = !!current.last_opened_at;
  const cur = state(current);

  const q = query.trim().toLowerCase();
  const mine = documents.filter((d) => shelf === 'all' || (shelf === 'none' ? !d.course_id : d.course_id === shelf));
  const rest = mine
    .filter((d) => !q || d.title.toLowerCase().includes(q))
    .sort((a, b) => {
      if (sort === 'name') return a.title.localeCompare(b.title, 'zh');
      if (sort === 'progress') return state(b).pct - state(a).pct;
      if (sort === 'pages') return b.page_count - a.page_count;
      return 0; // recent: the order the server gave
    });

  const cardOf = (d: DocumentRow) => {
    const st = state(d);
    const page = Math.min(Math.max(d.last_page ?? 1, 1), d.page_count || 1);
    const id = String(d.id);
    const on = picked?.has(id) ?? false;
    const of = shelf === 'all' ? courses.find((c) => c.id === d.course_id) : undefined;
    return (
      <div key={d.id} className="home-cell">
      <button
        type="button"
        className={`home-card${picked ? ' is-picking' : ''}${on ? ' is-picked' : ''}`}
        aria-pressed={picked ? on : undefined}
        draggable
        onDragStart={(e) => {
          dropPeek(false);
          // one of the ticked ones takes the others along
          const ids = on && picked ? [...picked] : [id];
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData(DOC_DRAG, JSON.stringify(ids));
        }}
        onClick={() => {
          if (!picked) {
            go(d);
            return;
          }
          const next = new Set(picked);
          if (on) next.delete(id);
          else next.add(id);
          setPicked(next);
        }}
        onMouseEnter={(e) => !picked && armPeek(id, e.currentTarget)}
        onMouseLeave={() => dropPeek()}
        onContextMenu={(e) => {
          e.preventDefault();
          dropPeek(false);
          openDocMenu(id, e);
        }}
      >
        <span className="home-thumb">
          <img
            src={thumb(d)}
            alt=""
            loading="lazy"
            draggable={false}
            onLoad={(e) => e.currentTarget.classList.toggle('is-wide', e.currentTarget.naturalWidth > e.currentTarget.naturalHeight)}
          />
          {/* what you get by opening it, shown when the card is pointed at */}
          {!picked && <span className="home-thumb-note">{page > 1 ? `读到第 ${page} 页` : '从头开始读'}</span>}
          {picked && <span className="home-tick">{on && <Icon name="check" size={14} />}</span>}
        </span>
        <span className="home-card-title">{d.title}</span>
        <span className="home-card-meta">
          <span>{`${d.page_count} 页`}</span>
          <span>{st.label}</span>
          {of && <span className="home-card-course">{of.name}</span>}
          {of && d.week ? <span>{`第 ${d.week} 周`}</span> : null}
        </span>
        <span className="home-card-bar" aria-hidden="true">
          <span style={{ width: `${st.pct}%` }} />
        </span>
      </button>
      {!picked && (
        <button
          type="button"
          className="home-more"
          title="改名、归课程、删除"
          aria-label={`${d.title} 的更多操作`}
          onMouseEnter={() => dropPeek(false)}
          onClick={(e) => openDocMenu(id, e.currentTarget)}
        >
          <Icon name="more" size={15} />
        </button>
      )}
      </div>
    );
  };

  return (
    <div className="home">
      <div className="home-inner">
        {/* one thing in front: the document being read, shown at the page it was left on */}
        <section className="home-now" aria-label="继续阅读">
          <button type="button" className="home-now-sheet" onClick={() => go(current)} title={`打开 ${current.title}`}>
            <img src={thumb(current, at)} alt="" draggable={false} />
          </button>
          <div className="home-now-body">
            <div className="home-now-kicker">{!started ? '刚添加' : at > 1 ? '上次读到' : '最近打开'}</div>
            <h1 className="home-now-title">{current.title}</h1>
            <div className="home-now-meta">
              <span>
                第 {at} 页，共 {current.page_count} 页
              </span>
              <span>{cur.label}</span>
            </div>
            <div className="home-now-bar" aria-hidden="true">
              <span style={{ width: `${(at / Math.max(current.page_count, 1)) * 100}%` }} />
            </div>
            <div className="home-now-actions">
              <button type="button" className="btn btn-primary home-now-go" onClick={() => go(current)}>
                {at > 1 ? '继续阅读' : '开始阅读'}
              </button>
              <button type="button" className="icon-btn bordered" title="改名、归课程、删除" aria-label="这份文档的更多操作" onClick={(e) => openDocMenu(current.id, e.currentTarget)}>
                <Icon name="more" size={16} />
              </button>
            </div>
          </div>
        </section>

        <ReviewStrip />

        <section className="home-lib" aria-label="全部文档">
          <div className="home-head">
            <h2 className="home-title">文档</h2>
            <span className="home-count">{q ? `${rest.length} / ${mine.length} 份` : `${mine.length} 份`}</span>
            <span className="home-head-gap" />
            <label className="home-search">
              <Icon name="search" size={13} />
              <input
                placeholder="按名称找…"
                aria-label="按名称找文档"
                spellCheck={false}
                autoComplete="off"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && query.trim() && useLibraryStore.getState().openLibrary('search', query.trim())}
              />
            </label>
            <select className="home-sort" aria-label="排序" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="recent">{course ? '按周' : '最近打开'}</option>
              <option value="name">名称</option>
              <option value="progress">翻译进度</option>
              <option value="pages">页数</option>
            </select>
            <button type="button" className={`btn btn-sm${picked ? ' active' : ''}`} aria-pressed={!!picked} title="勾选几份文档，一起归到课程、标周数或删除" onClick={() => setPicked(picked ? null : new Set())}>
              整理
            </button>
            <AddButton />
          </div>
          <ShelfTabs dropProps={dropProps} over={over} />
          {course && <CourseBar course={course} />}
          {q && (
            <button type="button" className="link-btn home-inside" onClick={() => useLibraryStore.getState().openLibrary('search', query.trim())}>
              {`在内容里找「${query.trim()}」`}
            </button>
          )}
          {groupsOf(rest, course, sort === 'recent' && !q).map((g) => (
            <div key={g.key} className={`home-week${g.week !== undefined && over === `week:${g.week}` ? ' is-over' : ''}`} {...(g.week !== undefined ? dropProps(`week:${g.week}`, { course_id: course!.id, week: g.week || null }) : {})}>
              {g.week !== undefined && <WeekHead course={course!} week={g.week} docs={g.docs} />}
              <div className="home-grid">
                {g.docs.map((d) => cardOf(d))}
                {!g.docs.length && !q && (
                  <button type="button" className="home-card home-add" onClick={pickFiles} disabled={uploading}>
                    <span className="home-thumb">
                      <Icon name="plus" size={26} />
                    </span>
                    <span className="home-card-title">{uploading ? '正在添加…' : '添加文档'}</span>
                    <span className="home-card-meta">{course ? '会放进这门课' : '点击选择，或拖到窗口里'}</span>
                  </button>
                )}
              </div>
            </div>
          ))}
          {picked && <PickBar picked={picked} all={rest.map((d) => String(d.id))} onPick={setPicked} onDone={() => setPicked(null)} />}
          {q && rest.length === 0 && <div className="empty-hint">没有名称里带「{query.trim()}」的文档</div>}
        </section>
      </div>
      {(() => {
        const d = peek && documents.find((x) => String(x.id) === peek.id);
        if (!peek || !d) return null;
        const st = state(d);
        const page = Math.min(Math.max(d.last_page ?? 1, 1), d.page_count || 1);
        const w = Math.max(300, Math.round(peek.w * 1.55));
        const left = Math.min(Math.max(12, peek.x - w / 2), window.innerWidth - w - 12);
        const h = w * 0.78 + 150;
        const top = Math.min(Math.max(12, peek.y - h / 2), window.innerHeight - h - 12);
        return (
          <div
            className="home-peek"
            style={{ left, top, width: w }}
            onMouseEnter={() => window.clearTimeout(peekTimer.current)}
            onMouseLeave={() => dropPeek()}
          >
            <button type="button" className="home-peek-sheet" onClick={() => go(d)} aria-label={`打开 ${d.title}`}>
              <img src={thumb(d, page)} alt="" draggable={false} />
            </button>
            <div className="home-peek-body">
              <div className="home-peek-title">{d.title}</div>
              <div className="home-peek-meta">
                <span>{page > 1 ? `读到第 ${page} 页，共 ${d.page_count} 页` : `共 ${d.page_count} 页`}</span>
                <span>{st.label}</span>
                <span>{ago(d.last_opened_at)}</span>
              </div>
              <div className="home-peek-actions">
                <button type="button" className="btn btn-primary btn-sm" onClick={() => go(d)}>
                  {page > 1 ? '继续阅读' : '开始阅读'}
                </button>
                <button
                  type="button"
                  className="icon-btn bordered"
                  title="改名、归课程、删除"
                  aria-label="这份文档的更多操作"
                  onClick={(e) => {
                    openDocMenu(d.id, e.currentTarget);
                    dropPeek(false);
                  }}
                >
                  <Icon name="more" size={15} />
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
