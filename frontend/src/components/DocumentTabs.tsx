import { useState } from 'react';
import { kb } from '../lib/keyHint';
import { withTransition } from '../lib/transition';
import { useDocStore } from '../stores/doc';
import { useLibraryStore } from '../stores/library';
import { useReviewStore } from '../stores/review';
import { useSettingsStore } from '../stores/settings';
import { jobRuns, useTranslationStore } from '../stores/translation';
import { useViewStore } from '../stores/view';
import { NewTabButton } from './AddMenu';
import { Icon } from './Icon';
import { openDocMenu } from './library/DocMenu';
import { ThemeMenu } from './ThemeMenu';

/**
 * The bar that is on every page. Left: the places one can go to (首页, 复习, 搜索). Middle: the open
 * documents, and ＋ for another one. Right: 主题 and 设置, which belong to the whole program.
 * × closes a tab (the document stays on the home page); tabs can be dragged into another order.
 */
export function DocumentTabs() {
  const documents = useDocStore((s) => s.documents);
  const job = useTranslationStore((s) => s.job);
  const elsewhere = useTranslationStore((s) => s.elsewhere);
  const openIds = useDocStore((s) => s.openIds);
  const activeId = useDocStore((s) => s.activeId);
  const setActive = useDocStore((s) => s.setActive);
  const closeDocument = useDocStore((s) => s.closeDocument);
  const moveTab = useDocStore((s) => s.moveTab);
  // dragging a tab to another place: which tab, and where it would land
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  const homeOpen = useViewStore((s) => s.homeOpen);
  const setHomeOpen = useViewStore((s) => s.setHomeOpen);
  const newVersion = useViewStore((s) => s.newVersion);
  const atHome = homeOpen || !activeId;
  const openReview = useReviewStore((s) => s.openToday);
  const waiting = useReviewStore((s) => s.today?.cards.length ?? 0);
  const openLibrary = useLibraryStore((s) => s.openLibrary);
  const unset = useSettingsStore((s) => s.loaded && s.settings.api.configured === false);
  const dot = unset ? '翻译服务还没有设置' : newVersion ? `有新版本 v${newVersion}` : '';

  const byId = new Map(documents.map((d) => [String(d.id), d]));
  const tabs = openIds.map((id) => byId.get(id)).filter((d): d is NonNullable<typeof d> => !!d);

  return (
    <div className="doc-tabs">
      <button
        type="button"
        className={`btn btn-ghost btn-sm home-tab ${atHome ? 'active' : ''}`}
        aria-pressed={atHome}
        title="首页：所有文档，和上次读到的地方"
        onClick={() => {
          withTransition(() => setHomeOpen(true));
          void useDocStore.getState().loadDocuments();
        }}
      >
        <Icon name="home" size={15} />
        首页
      </button>
      {documents.length > 0 && (
        <>
          <button type="button" className="btn btn-ghost btn-sm review-tab" title="复习：术语、公式和划过的句子，快忘的时候再看一眼" onClick={() => void openReview()}>
            <Icon name="cards" size={15} />
            复习
            {waiting > 0 && <span className="lib-count is-waiting">{waiting}</span>}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" title={`在全部文档里搜索或提问${kb('library')}`} onClick={() => openLibrary()}>
            <Icon name="search" size={15} />
            搜索
          </button>
        </>
      )}

      <div className="doc-tabs-scroll" role="tablist">
        {tabs.map((doc) => {
          const id = String(doc.id);
          // (the document on the screen has its own bar)
          const work = id !== String(activeId) ? elsewhere[id] : homeOpen && jobRuns(job) ? job : null;
          return (
            <div
              key={id}
              role="tab"
              aria-selected={!homeOpen && id === String(activeId)}
              className={`doc-tab ${!homeOpen && id === String(activeId) ? 'active' : ''} ${
                dragId === id ? 'dragging' : ''
              } ${dropAt?.id === id && dragId !== id ? (dropAt.after ? 'drop-after' : 'drop-before') : ''}`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/x-pdftr-tab', id);
                setDragId(id);
              }}
              onDragOver={(e) => {
                if (!dragId) return; // only our own tabs, not files dragged in from outside
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const r = e.currentTarget.getBoundingClientRect();
                const after = e.clientX > r.left + r.width / 2;
                if (dropAt?.id !== id || dropAt.after !== after) setDropAt({ id, after });
              }}
              onDrop={(e) => {
                if (!dragId) return;
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                const after = e.clientX > r.left + r.width / 2;
                const i = tabs.findIndex((t) => String(t.id) === id);
                const next = after ? tabs[i + 1] : tabs[i];
                moveTab(dragId, next ? String(next.id) : null);
                setDragId(null);
                setDropAt(null);
              }}
              onDragEnd={() => {
                setDragId(null);
                setDropAt(null);
              }}
              onClick={() => setActive(id)}
              onContextMenu={(e) => {
                e.preventDefault();
                openDocMenu(id, e, true);
              }}
              onAuxClick={(e) => {
                if (e.button === 1) closeDocument(id); // middle-click closes, like a browser
              }}
              title={work && work.total > 0 ? `${doc.title}\n正在处理：${work.done}/${work.total}` : doc.title}
            >
              {work && (
                <i className="doc-tab-work" aria-hidden="true">
                  <i style={{ width: `${work.total > 0 ? Math.max(4, Math.round((work.done / work.total) * 100)) : 4}%` }} />
                </i>
              )}
              <span className="doc-tab-title">{doc.title}</span>
              <button
                type="button"
                className="doc-tab-close"
                aria-label={`关闭 ${doc.title}`}
                title="关闭标签（文档还在首页）"
                onClick={(e) => {
                  e.stopPropagation();
                  closeDocument(id);
                }}
              >
                <Icon name="close" size={12} />
              </button>
            </div>
          );
        })}
      </div>
      <NewTabButton />
      <span className="doc-tabs-gap" />
      <div className="top-tools">
        <ThemeMenu />
        <button type="button" className="icon-btn" title={`${dot ? `${dot}，` : ''}设置${kb('openSettings')}`} aria-label="设置" onClick={() => useViewStore.getState().openSettings(unset ? 'translate' : undefined)}>
          <Icon name="settings" />
          {dot && <i className="nav-dot" />}
        </button>
      </div>
    </div>
  );
}
