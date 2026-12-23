import { useEffect, useRef, useState } from 'react';
import { useDocStore } from '../stores/doc';
import { useViewStore } from '../stores/view';
import { resolveShortcuts } from '../lib/shortcuts';
import { useLibraryStore } from '../stores/library';
import { useReviewStore } from '../stores/review';
import { useSettingsStore } from '../stores/settings';
import { Icon } from './Icon';
import { withTransition } from '../lib/transition';
import { getLang, setLang } from '../lib/i18n';
import { IMPORT_ACCEPT, IMPORT_HINT, canImport } from '../lib/files';

/**
 * Tab strip of open documents. × closes the tab (the document stays in the
 * library); the library menu reopens documents or deletes them for good.
 * Tabs can be dragged into another order, which is remembered.
 */
export function DocumentTabs() {
  const documents = useDocStore((s) => s.documents);
  const openIds = useDocStore((s) => s.openIds);
  const activeId = useDocStore((s) => s.activeId);
  const setActive = useDocStore((s) => s.setActive);
  const closeDocument = useDocStore((s) => s.closeDocument);
  const moveTab = useDocStore((s) => s.moveTab);
  // dragging a tab to another place: which tab, and where it would land
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  const deleteDocument = useDocStore((s) => s.deleteDocument);
  const uploadFile = useDocStore((s) => s.uploadFile);
  const uploading = useDocStore((s) => s.uploading);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [libOpen, setLibOpen] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const libRef = useRef<HTMLDivElement>(null);
  const homeOpen = useViewStore((s) => s.homeOpen);
  const setHomeOpen = useViewStore((s) => s.setHomeOpen);
  const atHome = homeOpen || !activeId;

  const byId = new Map(documents.map((d) => [String(d.id), d]));
  const tabs = openIds.map((id) => byId.get(id)).filter((d): d is NonNullable<typeof d> => !!d);

  useEffect(() => {
    if (!libOpen) return;
    const onDown = (e: MouseEvent) => {
      if (libRef.current && !libRef.current.contains(e.target as Node)) {
        setLibOpen(false);
        setConfirmId(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLibOpen(false);
        setConfirmId(null);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [libOpen]);

  const shortcut = resolveShortcuts(useSettingsStore((s) => s.settings.ui?.shortcuts)).library;
  const openReview = useReviewStore((s) => s.openToday);
  const waiting = useReviewStore((s) => s.today?.cards.length ?? 0);
  const onPick = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (!canImport(file.name)) {
      useDocStore.setState({ error: IMPORT_HINT });
      return;
    }
    void uploadFile(file);
  };

  return (
    <div className="doc-tabs">
      <button
        type="button"
        className={`btn btn-ghost btn-sm home-tab ${atHome ? 'active' : ''}`}
        aria-pressed={atHome}
        title="首页：所有文档和上次读到的地方"
        onClick={() => {
          withTransition(() => setHomeOpen(true));
          void useDocStore.getState().loadDocuments();
        }}
      >
        <Icon name="home" size={15} />
        首页
      </button>
      <div className="lib-menu" ref={libRef}>
        <button
          type="button"
          className={`btn btn-ghost btn-sm ${libOpen ? 'active' : ''}`}
          title="文档库：打开或删除已上传的文档"
          aria-expanded={libOpen}
          onClick={() => {
            setLibOpen(!libOpen);
            setConfirmId(null);
          }}
        >
          <Icon name="library" size={15} />
          文档库
          <span className="lib-count">{documents.length}</span>
        </button>
        {libOpen && (
          <div className="menu lib-dropdown" role="menu">
            {documents.length > 1 && (
              <button
                type="button"
                className="lib-find"
                onClick={() => {
                  setLibOpen(false);
                  useLibraryStore.getState().openLibrary();
                }}
              >
                <Icon name="search" size={14} />
                <span>在全部文档里搜索或提问</span>
                <kbd>{shortcut}</kbd>
              </button>
            )}
            {documents.length === 0 && <div className="menu-empty">还没有文档，拖拽 PDF 到窗口即可上传</div>}
            {documents.map((d) => {
              const id = String(d.id);
              const isOpen = openIds.includes(id);
              const confirming = confirmId === id;
              return (
                <div key={id} className={`lib-row ${String(activeId) === id ? 'current' : ''}`}>
                  <button
                    type="button"
                    className="lib-open"
                    title={isOpen ? '切换到此文档' : '打开此文档'}
                    onClick={() => {
                      setActive(id);
                      setLibOpen(false);
                    }}
                  >
                    <Icon name="page" size={14} />
                    <span className="lib-title">{d.title}</span>
                    <span className="lib-meta">
                      {d.page_count} 页{isOpen ? '，已打开' : ''}
                    </span>
                  </button>
                  {confirming ? (
                    <span className="lib-confirm">
                      <button type="button" className="btn btn-xs btn-danger" onClick={() => void deleteDocument(id)}>
                        确认删除
                      </button>
                      <button type="button" className="btn btn-xs" onClick={() => setConfirmId(null)}>
                        取消
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="icon-btn danger-hover"
                      title="永久删除（含译文、笔记、术语和复习卡片）"
                      aria-label={`删除 ${d.title}`}
                      onClick={() => setConfirmId(id)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {documents.length > 0 && (
        <button type="button" className="btn btn-ghost btn-sm review-tab" title="复习：术语、公式、划过的句子和答错的题，快忘的时候再看一眼" onClick={() => void openReview()}>
          <Icon name="cards" size={15} />
          复习
          {waiting > 0 && <span className="lib-count is-waiting">{waiting}</span>}
        </button>
      )}

      <div className="doc-tabs-scroll" role="tablist">
        {tabs.map((doc) => {
          const id = String(doc.id);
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
              onAuxClick={(e) => {
                if (e.button === 1) closeDocument(id); // middle-click closes, like a browser
              }}
              title={doc.title}
            >
              <span className="doc-tab-title">{doc.title}</span>
              <button
                type="button"
                className="doc-tab-close"
                aria-label={`关闭 ${doc.title}`}
                title="关闭标签（文档仍保留在文档库）"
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
      <button
        type="button"
        className="btn btn-ghost btn-sm lang-switch"
        title={getLang() === 'en' ? '切换到中文界面' : 'Switch the interface to English'}
        onClick={() => setLang(getLang() === 'en' ? 'zh' : 'en')}
      >
        <Icon name="globe" size={15} />
        {getLang() === 'en' ? '中文' : 'EN'}
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm doc-tab-add"
        title="找论文：输入 arXiv 编号、DOI 或标题，下载并导入"
        onClick={() => useViewStore.getState().openPaperSearch()}
      >
        <Icon name="search" size={15} />
        找论文
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm doc-tab-add"
        title="上传 PDF 或 Word 文档"
        disabled={uploading}
        onClick={() => fileInputRef.current?.click()}
      >
        <Icon name="upload" size={15} />
        {uploading ? '上传中…' : '上传'}
      </button>
      <input
        ref={fileInputRef}
        type="file"
        accept={IMPORT_ACCEPT}
        style={{ display: 'none' }}
        onChange={(e) => {
          onPick(e.target.files);
          e.target.value = '';
        }}
      />
    </div>
  );
}
