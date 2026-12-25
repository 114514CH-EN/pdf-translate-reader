import { useCallback, useEffect, useRef, useState, lazy, Suspense } from 'react';

/** must equal backend/app/config.py APP_VERSION */
const EXPECTED_BACKEND = '2026.12.25-2';
import HomeView from './components/HomeView';
import { api } from './api/client';
import { DocumentTabs } from './components/DocumentTabs';
import { Toolbar } from './components/Toolbar';
import { PageAbsoluteView } from './components/PageAbsoluteView';
import { FlowTranslationPane } from './components/FlowTranslationPane';
import { PaperSearch } from './components/PaperSearch';
import { CitationHover } from './components/CitationHover';
import { JumpBack, ThumbRail } from './components/ThumbRail';
import { Sidebar } from './components/Sidebar';
import { FormulaEditor } from './components/FormulaEditor';
import { PlaceTool } from './components/PlaceTool';
import { Icon } from './components/Icon';
import { ProgressStrip } from './components/ProgressStrip';
import { SearchBar } from './components/SearchBar';
import { SelectionToolbar } from './components/SelectionToolbar';
import { BookPane } from './components/BookPane';
import { PagedReader } from './components/PagedReader';
import { KeepPlace } from './hooks/useKeepPlace';
import { turnPage } from './lib/turn';
import { JobsProgressBanner } from './components/JobsProgressBanner';
import { MissingBanner } from './components/MissingBanner';
import { ScanBanner } from './components/ScanBanner';
import { usePaperIndexStore } from './stores/paperIndex';
import { useScanStore } from './stores/scan';
import { UploadDropZone } from './components/UploadDropZone';
import { useSyncScroll } from './hooks/useSyncScroll';
import { useJobEvents } from './hooks/useJobEvents';
import { useJobsElsewhere } from './hooks/useJobsElsewhere';
import { useChatStore } from './stores/chat';
import { useDocStore } from './stores/doc';
import { pagedKind, useViewStore, type SettingsTab } from './stores/view';
import { useTranslationStore } from './stores/translation';
import { useSettingsStore } from './stores/settings';
import { useReviewStore } from './stores/review';
import { goTo, useLibraryStore } from './stores/library';
import { AddInputs } from './components/AddMenu';
import { FolderDialog, ImportCard } from './components/library/Dialogs';
import { DocMenu } from './components/library/DocMenu';
import { TOOLBAR_EVENT, actionFor, comboFromEvent, resolveShortcuts } from './lib/shortcuts';
import { applyEinkPages, applyPageTone, applyTheme, nextTheme, rememberTheme, type PageTone, type ThemeMode } from './lib/theme';
import { isPetMode } from './pet/mode';

/** Only the pet build downloads this — the classic reader never fetches it. */
// loaded when first needed: the PDF engine (pdf.js, ≈400 KB) and the settings window
const PdfPane = lazy(() => import('./components/PdfPane').then((m) => ({ default: m.PdfPane })));
const SettingsWindow = lazy(() => import('./components/settings/SettingsWindow').then((m) => ({ default: m.SettingsWindow })));
const ReviewWindow = lazy(() => import('./components/review/ReviewWindow').then((m) => ({ default: m.ReviewWindow })));
const LibraryWindow = lazy(() => import('./components/library/LibraryWindow').then((m) => ({ default: m.LibraryWindow })));
const PetAssistant = lazy(() =>
  // it wakes up with its memory (pet/keep.ts), not a moment before it
  Promise.all([import('./pet/PetAssistant'), import('./pet/keep').then((m) => m.recall())]).then(([m]) => ({ default: m.PetAssistant })),
);

function Toasts() {
  const toasts = useViewStore((s) => s.toasts);
  const dismiss = useViewStore((s) => s.dismissToast);
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} role="status" onClick={() => dismiss(t.id)}>
          {t.kind === 'success' && <Icon name="check" size={14} className="toast-icon" />}
          {t.kind === 'error' && <Icon name="alert" size={14} className="toast-icon" />}
          <span>{t.text}</span>
          {t.action && (
            <button
              type="button"
              className="toast-action"
              onClick={(e) => {
                e.stopPropagation();
                dismiss(t.id);
                t.action!.run();
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    el.isContentEditable
  );
}

export default function App() {
  const documents = useDocStore((s) => s.documents);
  const activeId = useDocStore((s) => s.activeId);
  const homeOpen = useViewStore((s) => s.homeOpen);
  const settingsOpen = useViewStore((s) => s.settingsOpen);
  const focusMode = useViewStore((s) => s.focusMode);
  const loadDocuments = useDocStore((s) => s.loadDocuments);
  const reviewing = useReviewStore((s) => s.view !== null);
  const libraryOpen = useLibraryStore((s) => s.open);
  const openDocument = useDocStore((s) => s.openDocument);

  const mode = useViewStore((s) => s.mode);
  const leftPanePct = useViewStore((s) => s.leftPanePct);
  const panes = useViewStore((s) => s.panes);
  const paged = useViewStore(pagedKind);
  const spread = useViewStore((s) => s.spread);
  const thumbsOpen = useViewStore((s) => s.thumbsOpen);
  // scanned pages: they are read in the background and come in while one is reading
  useEffect(() => (activeId ? useScanStore.getState().watch(String(activeId)) : undefined), [activeId]);
  // 返回 belongs to the document it was made in
  useEffect(() => useViewStore.getState().dropJumpHistory(), [activeId]);
  const setLeftPanePct = useViewStore((s) => s.setLeftPanePct);
  const requestPageNav = useViewStore((s) => s.requestPageNav);
  const currentPage = useViewStore((s) => s.currentPage);
  const editMode = useViewStore((s) => s.editMode);
  // 原文也能编辑: in edit mode the left pane turns into editable blocks of the original
  const srcEdits = useDocStore((s) => s.detail?.src_edits ?? 0);
  const [srcOriginal, setSrcOriginal] = useState(false);
  useEffect(() => {
    // leaving edit mode: find out whether the original now carries edits
    const id = useDocStore.getState().activeId;
    if (editMode || !id) return;
    void api.getDocument(id).then((d) => useDocStore.getState().patchDetail({ src_edits: d.src_edits ?? 0 })).catch(() => undefined);
  }, [editMode]);
  useEffect(() => setSrcOriginal(false), [activeId]);
  // an upload or open that went wrong (a file type it cannot read, a password, a failed
  // Word conversion) only set `error` in the store, which nothing showed: say it
  useEffect(
    () =>
      useDocStore.subscribe((s, prev) => {
        if (!s.error || s.error === prev.error) return;
        useViewStore.getState().toast(s.error, 'error');
        useDocStore.setState({ error: null });
      }),
    [],
  );
  // the window / tab is named after what is being read
  useEffect(() => {
    const base = isPetMode() ? 'PDF 双语翻译阅读器（桌宠版）' : 'PDF 双语翻译阅读器';
    const doc = documents.find((d) => String(d.id) === String(activeId));
    document.title = doc ? `${doc.title} - ${base}` : base;
  }, [activeId, documents]);
  const showSrcEdited = mode === 'page' && (editMode || (srcEdits > 0 && !srcOriginal));

  const job = useTranslationStore((s) => s.job);
  const refreshPage = useTranslationStore((s) => s.refreshPage);
  const resetTranslations = useTranslationStore((s) => s.reset);

  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const dividerRef = useRef<HTMLDivElement>(null);

  // initial load
  useEffect(() => {
    void loadDocuments();
    void useLibraryStore.getState().loadCourses();
    // how many cards are waiting (the count on 复习): after the page itself, it is in no hurry
    const t = window.setTimeout(() => void useReviewStore.getState().refresh(), 1500);
    return () => window.clearTimeout(t);
  }, [loadDocuments]);

  // when a doc becomes active, refresh detail + reset per-doc state
  useEffect(() => {
    if (activeId) {
      useViewStore.setState({ currentPage: 1, pageCount: 0 }); // each doc starts at its first page
      resetTranslations();
      // the assistant panel resets itself in loadFor(docId) — resetting here would race it
      void openDocument(activeId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  // on startup, reopen the tab that was read last (the list comes most recently opened
  // first); closing the last tab leaves the empty state
  const bootRef = useRef(false);
  const openIds = useDocStore((s) => s.openIds);
  useEffect(() => {
    if (bootRef.current || documents.length === 0) return;
    bootRef.current = true;
    // a link from exported notes: /?doc=12&page=3
    const link = new URLSearchParams(window.location.search);
    const wanted = link.get('doc');
    if (wanted) {
      window.history.replaceState(null, '', window.location.pathname);
      if (documents.some((d) => String(d.id) === wanted)) {
        void goTo(wanted, Math.max(1, Number(link.get('page')) || 1));
        return;
      }
      useViewStore.getState().toast('这个链接指向的文档已经不在文档库里了', 'error');
    }
    if (activeId || openIds.length === 0) return;
    const last = documents.find((d) => openIds.includes(String(d.id)));
    useDocStore.getState().setActive(last ? String(last.id) : openIds[0]);
    if (useViewStore.getState().startWith === 'home') useViewStore.getState().setHomeOpen(true);
  }, [activeId, documents, openIds]);

  // said, or opened again, after the page had to be loaded anew (settings: another language, a backup)
  useEffect(() => {
    try {
      const said = sessionStorage.getItem('pdftr.restored');
      const reopen = sessionStorage.getItem('pdftr.settings.reopen') as SettingsTab | null;
      sessionStorage.removeItem('pdftr.restored');
      sessionStorage.removeItem('pdftr.settings.reopen');
      if (said) useViewStore.getState().toast(said, 'success');
      if (reopen) useViewStore.getState().openSettings(reopen);
    } catch {
      /* private window */
    }
  }, []);

  // detect an old backend process still serving this (new) page
  const [backendStale, setBackendStale] = useState<string | null>(null);
  // after an update the backend re-parses old documents in the background
  const [upgrading, setUpgrading] = useState(0);
  useEffect(() => {
    let timer = 0;
    let seen = false;
    const check = () => {
      fetch('/api/health')
        .then((r) => r.json())
        .then((h: { version?: string; upgrading?: number }) => {
          if (h.version !== EXPECTED_BACKEND) setBackendStale(h.version ?? '旧版本');
          const left = h.upgrading ?? 0;
          setUpgrading(left);
          if (left > 0) {
            seen = true;
            timer = window.setTimeout(check, 1500);
          } else if (seen) {
            window.location.reload(); // show the documents with their new layout
          }
        })
        .catch(() => undefined);
    };
    check();
    return () => window.clearTimeout(timer);
  }, []);

  // a quiet look for a new release, at most once a day (local app only)
  useEffect(() => {
    const KEY = 'pdftr.update.checked';
    const timer = window.setTimeout(() => {
      try {
        if (Date.now() - Number(localStorage.getItem(KEY) || 0) < 20 * 3600 * 1000) return;
      } catch {
        return;
      }
      fetch('/api/health')
        .then((r) => r.json())
        .then((h: { cloud?: boolean }) => (h.cloud ? null : fetch('/api/update/check').then((r) => (r.ok ? r.json() : null))))
        .then((u: { newer?: boolean; latest?: string } | null) => {
          if (!u) return;
          try {
            localStorage.setItem(KEY, String(Date.now()));
          } catch {
            /* private mode */
          }
          if (u.newer) {
            const view = useViewStore.getState();
            useViewStore.setState({ newVersion: u.latest ?? '' });
            view.toast(`有新版本 v${u.latest}`, 'info', { label: '去更新', run: () => view.openSettings('about') });
          }
        })
        .catch(() => undefined);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, []);

  // settings (theme + shortcuts) are needed app-wide, not only in the modal
  const ui = useSettingsStore((s) => s.settings.ui);
  useEffect(() => {
    void useSettingsStore.getState().load();
  }, []);
  // the assistant has just been set up: what waited for it (the summary, the pet's hint) goes on
  const canAsk = useSettingsStore((s) => s.settings.assistant?.configured);
  const waitsForSetup = useChatStore((s) => s.notConfigured);
  useEffect(() => {
    if (canAsk && waitsForSetup && !settingsOpen) void useChatStore.getState().refreshSummary();
  }, [canAsk, waitsForSetup, settingsOpen]);
  const theme = (ui?.theme as ThemeMode | undefined) ?? 'system';
  const settingsLoaded = useSettingsStore((s) => s.loaded);
  useEffect(() => {
    applyTheme(theme);
    if (settingsLoaded) rememberTheme(theme);
  }, [theme, settingsLoaded]);
  const pageTone = ui?.pageTone as PageTone | undefined;
  useEffect(() => applyPageTone(pageTone), [pageTone]);
  const einkPages = ui?.einkPages as string | undefined;
  useEffect(() => applyEinkPages(einkPages), [einkPages]);

  // keyboard shortcuts (configurable in 设置 → 快捷键; ignored while typing)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.shortcut-capture')) return; // the settings dialog is recording a key
      const combo = comboFromEvent(e);
      if (!combo) return;
      const map = resolveShortcuts(useSettingsStore.getState().settings.ui?.shortcuts);
      const hasDoc = !!useDocStore.getState().activeId;
      const atHome = useViewStore.getState().homeOpen || !hasDoc;
      // a window is open over the page: its keys are its own, and nothing happens behind it
      if (document.querySelector('.modal-backdrop') || useReviewStore.getState().view !== null) return;
      // search replaces the browser's find, also while typing in a field
      if (actionFor(combo, map) === 'search' && atHome) {
        const field = document.querySelector<HTMLInputElement>('.home-search input');
        if (!field) return;
        e.preventDefault();
        field.focus();
        field.select();
        return;
      }
      if (actionFor(combo, map) === 'search' && hasDoc) {
        e.preventDefault();
        useViewStore.getState().setSearchOpen(true);
        window.dispatchEvent(new Event('pdftr:focus-search'));
        return;
      }
      if (actionFor(combo, map) === 'library' && useDocStore.getState().documents.length > 0) {
        e.preventDefault();
        const chosen = window.getSelection()?.toString().replace(/\s+/g, ' ').trim() ?? '';
        useLibraryStore.getState().openLibrary(undefined, chosen && chosen.length <= 80 ? chosen : undefined);
        return;
      }
      {
        const v = useViewStore.getState();
        if (e.key === 'Escape' && v.focusMode && !v.editMode && !v.settingsOpen && !isTypingTarget(e.target)) {
          v.setFocusMode(false);
          return;
        }
      }
      if (isTypingTarget(e.target)) return;
      const action = actionFor(combo, map);
      // on the home page only what concerns the whole program
      if (!action || (atHome && action !== 'toggleTheme' && action !== 'openSettings')) return;
      e.preventDefault();
      const view = useViewStore.getState();
      switch (action) {
        case 'prevPage':
          if (!turnPage(-1)) requestPageNav(view.currentPage - 1);
          break;
        case 'nextPage':
          if (!turnPage(1)) requestPageNav(view.currentPage + 1);
          break;
        case 'toggleMode':
          view.setMode(view.mode === 'page' ? 'flow' : 'page');
          break;
        case 'togglePaged':
          view.togglePaged();
          break;
        case 'toggleThumbs':
          view.toggleThumbs();
          break;
        case 'jumpBack':
          view.jumpBack();
          break;
        case 'cyclePanes':
          view.setPanes(view.panes === 'both' ? 'tgt' : view.panes === 'tgt' ? 'src' : 'both');
          break;
        case 'toggleEdit':
          view.setEditMode(!view.editMode);
          break;
        case 'focusMode':
          view.setFocusMode(!view.focusMode);
          break;
        case 'zoomIn':
          view.zoomIn();
          break;
        case 'zoomOut':
          view.zoomOut();
          break;
        case 'openSettings':
          view.openSettings();
          break;
        case 'toggleTheme': {
          const st = useSettingsStore.getState();
          void st.save({ ui: { theme: nextTheme((st.settings.ui?.theme as ThemeMode) ?? 'system') } });
          break;
        }
        default:
          window.dispatchEvent(new CustomEvent(TOOLBAR_EVENT, { detail: action }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requestPageNav]);

  // sync scroll between panes in both modes
  useSyncScroll(leftRef, rightRef, !!activeId, showSrcEdited);

  useJobsElsewhere();

  // job SSE: on done, refresh current page blocks
  const lastProgressRefresh = useRef(0);
  const refreshLoaded = () => {
    const id = useDocStore.getState().activeId;
    if (!id) return;
    const loaded = Object.values(useTranslationStore.getState().pages)
      .filter((pg) => pg.loaded)
      .map((pg) => pg.pageNo);
    for (const n of loaded) void refreshPage(id, n);
  };
  useJobEvents(job?.id ?? null, {
    onProgress: () => {
      // show translations as they arrive (throttled)
      const now = Date.now();
      if (now - lastProgressRefresh.current > 2500) {
        lastProgressRefresh.current = now;
        refreshLoaded();
      }
    },
    onDone: (done) => {
      useTranslationStore.getState().setFailedBlockIds((done.result?.failed_ids ?? []).map(String));
      const id = useDocStore.getState().activeId;
      if (id) {
        // a job can touch every page: refresh all pages already loaded
        const loaded = Object.values(useTranslationStore.getState().pages)
          .filter((pg) => pg.loaded)
          .map((pg) => pg.pageNo);
        const { currentPage: p } = useViewStore.getState();
        for (const n of loaded.length ? loaded : [p]) void refreshPage(id, n);
        // the outline has the headings in both languages now
        void usePaperIndexStore.getState().load(id, true);
      }
    },
  });

  // resizable divider
  const onDividerPointerDown = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startPct = useViewStore.getState().leftPanePct;
    const main = dividerRef.current?.parentElement;
    const mainW = main?.clientWidth ?? window.innerWidth;
    const onMove = (ev: PointerEvent) => {
      const delta = ((ev.clientX - startX) / mainW) * 100;
      setLeftPanePct(startPct + delta);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.classList.remove('resizing');
    };
    document.body.classList.add('resizing');
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, [setLeftPanePct]);

  return (
    <UploadDropZone>
      <div className={`app ${homeOpen && activeId ? 'at-home' : ''} ${focusMode && activeId && !homeOpen ? 'is-focus' : ''}`}>
        <header className="topbar">
          <DocumentTabs />
        </header>

        {backendStale && (
          <div className="stale-banner" role="alert">
            后台服务还是旧版本（{backendStale}），和这个页面不配套。如果刚更新过，先按 F5 刷新；还在的话，关闭旧的服务窗口（黑色命令行窗口）后
            重新打开程序（PDFTranslate.exe，或源码版的 run.bat）。
          </div>
        )}
        {upgrading > 0 && !backendStale && (
          <div className="stale-banner is-info" role="status">
            刚更新过：正在按新版本重新整理 {upgrading} 份文档的版面，已有译文会保留。完成后页面会自动刷新。
          </div>
        )}
        {job && activeId && <JobsProgressBanner docId={activeId} />}
        {activeId && !homeOpen && <ScanBanner docId={String(activeId)} />}
        {activeId && !homeOpen && upgrading === 0 && <MissingBanner key={String(activeId)} docId={String(activeId)} />}

        {/* the home page lies over all of this, which stays as it is underneath */}
        <div className="desk">
        {activeId && <Toolbar />}
        <ProgressStrip />

        <main className="main" aria-label="阅读区">
          <SearchBar />
          {!activeId ? (
            <HomeView />
          ) : (
          <>
          {!focusMode &&
            (thumbsOpen ? (
              <ThumbRail docId={activeId} />
            ) : (
              <button
                type="button"
                className="thumb-handle"
                title="缩略图（P）"
                aria-label="打开缩略图"
                onClick={() => useViewStore.getState().toggleThumbs()}
              >
                <Icon name="thumbs" size={14} />
              </button>
            ))}
          <div className={`split panes-${panes}${paged ? ` is-paged is-paged-${paged}` : ''}${spread ? ' is-spread' : ''}`}>
          <JumpBack />
          <section
            className="pane pane-left"
            style={panes === 'both' ? { width: paged === 'page' ? '50%' : `${leftPanePct}%` } : undefined}
            aria-hidden={panes === 'tgt' || undefined}
          >
            {activeId && showSrcEdited ? (
              // the original as editable blocks: in edit mode, and afterwards while it carries edits
              <PageAbsoluteView scrollRef={leftRef} docId={activeId} side="src" />
            ) : (
              <Suspense fallback={null}>
                <PdfPane scrollRef={leftRef} docId={activeId} />
              </Suspense>
            )}
            {activeId && mode === 'page' && !editMode && srcEdits > 0 && (
              <button
                type="button"
                className="src-view-switch"
                title="这份文档的原文被你修改过。可以在「修改后的原文」和「原始 PDF」之间切换"
                onClick={() => setSrcOriginal((v) => !v)}
              >
                {srcOriginal ? '正在看原始 PDF，点击看修改后的原文' : '正在看修改后的原文，点击看原始 PDF'}
              </button>
            )}
          </section>
          <div
            ref={dividerRef}
            className="split-divider"
            role="separator"
            aria-orientation="vertical"
            onPointerDown={onDividerPointerDown}
          />
          <section className="pane pane-right" aria-hidden={panes === 'src' || undefined}>
            {activeId ? (
              mode === 'page' ? (
                <PageAbsoluteView scrollRef={rightRef} docId={activeId} />
              ) : paged === 'book' ? (
                <BookPane scrollRef={rightRef} docId={activeId} />
              ) : (
                <FlowTranslationPane scrollRef={rightRef} docId={activeId} />
              )
            ) : null}
          </section>
          </div>

          <KeepPlace leftRef={leftRef} rightRef={rightRef} swap={`${showSrcEdited}:${editMode}:${paged ?? ''}`} />
          <PagedReader leftRef={leftRef} rightRef={rightRef} />
          <Sidebar docId={activeId} />
          </>
          )}
        </main>
        {homeOpen && activeId && (
          <div className="home-over">
            <HomeView />
          </div>
        )}
        </div>

        {focusMode && activeId && !homeOpen && (
          <button type="button" className="focus-exit" onClick={() => useViewStore.getState().setFocusMode(false)}>
            退出专注阅读
          </button>
        )}

        {/* hint bar */}
        <footer className="statusbar">
          <span>
            {!activeId || homeOpen
              ? '把 PDF、Word、PPT 或一门课的文件夹拖进窗口就能添加'
              : editMode
                ? '编辑模式：点击原文或译文即可修改，Ctrl+Z 撤销'
                : paged
                  ? '滚轮、←/→、空格翻页，也可以点页面两边'
                  : '←/→ 翻页，拖拽分隔线调整布局'}
          </span>
          {activeId && !homeOpen && (
            <span>
              {mode === 'page' ? '整页预览' : paged === 'book' ? '电子书' : panes === 'tgt' ? '连续阅读' : '逐句对照'}，第 {currentPage} 页
            </span>
          )}
        </footer>

        <AddInputs />
        <DocMenu />
        {settingsOpen && (
          <Suspense fallback={null}>
            <SettingsWindow />
          </Suspense>
        )}
        {libraryOpen && (
          <Suspense fallback={null}>
            <LibraryWindow />
          </Suspense>
        )}
        <FolderDialog />
        <ImportCard />
        {reviewing && (
          <Suspense fallback={null}>
            <ReviewWindow />
          </Suspense>
        )}
        <PaperSearch />
        <CitationHover />
        <SelectionToolbar />
        <FormulaEditor />
        <PlaceTool />
        {isPetMode() && (
          <Suspense fallback={null}>
            <PetAssistant />
          </Suspense>
        )}
        <Toasts />
      </div>
    </UploadDropZone>
  );
}
