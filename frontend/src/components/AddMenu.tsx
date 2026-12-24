/** ＋: the one place where documents come from — the library, the computer, the web, or nothing at all. */
import { useMemo, useState } from 'react';
import { menuKeys, usePopover } from '../hooks/usePopover';
import { FILES_ID, FOLDER_ID, findPapers, newBlank, pickFiles, pickFolder, takeFiles, takeFolder } from '../lib/addDocs';
import { IMPORT_ACCEPT } from '../lib/files';
import { useDocStore } from '../stores/doc';
import { Icon } from './Icon';

/** The file inputs behind 从电脑选文件 and 导入文件夹; once, in App. */
export function AddInputs() {
  return (
    <div hidden>
      <input
        id={FILES_ID}
        type="file"
        multiple
        accept={IMPORT_ACCEPT}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) takeFiles(files);
        }}
      />
      <input
        id={FOLDER_ID}
        ref={(el) => el?.setAttribute('webkitdirectory', '')}
        type="file"
        multiple
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length && !takeFolder(files)) useDocStore.setState({ error: '这个文件夹里没有 PDF、Word 或 PPT 文件' });
        }}
      />
    </div>
  );
}

/** The four ways to add one; `onPick` closes the menu. */
export function AddItems({ onPick }: { onPick: () => void }) {
  const uploading = useDocStore((s) => s.uploading);
  const item = (icon: string, text: string, note: string, run: () => void, off = false) => (
    <button
      type="button"
      role="menuitem"
      className="menu-item add-item"
      disabled={off}
      onClick={() => {
        onPick();
        run();
      }}
    >
      <Icon name={icon} size={15} />
      <span>
        {text}
        <small>{note}</small>
      </span>
    </button>
  );
  return (
    <>
      {item('upload', '从电脑选文件', 'PDF、Word、PPT，可以一次选几份', pickFiles, uploading)}
      {item('library', '导入一个文件夹', '一门课的讲义，按周放好', pickFolder)}
      {item('globe', '找论文', '输入 arXiv 编号、DOI 或标题，下载进来', findPapers)}
      {item('docPlus', '新建空白文档', '从一张空白页开始写', newBlank, uploading)}
    </>
  );
}

/** On the home page: 添加, next to the library it adds to. */
export function AddButton() {
  const [open, setOpen] = useState<'' | 'down' | 'up'>('');
  const ref = usePopover<HTMLDivElement>(!!open, () => setOpen(''));
  const uploading = useDocStore((s) => s.uploading);
  return (
    <div className="add-menu" ref={ref}>
      <button
        type="button"
        className="btn btn-primary btn-sm"
        aria-haspopup="menu"
        aria-expanded={!!open}
        onClick={(e) => setOpen(open ? '' : window.innerHeight - e.currentTarget.getBoundingClientRect().bottom < 260 ? 'up' : 'down')}
      >
        <Icon name="plus" size={14} />
        {uploading ? '正在添加…' : '添加'}
      </button>
      {open && (
        <div className={`menu add-list${open === 'up' ? ' is-up' : ''}`} role="menu" onKeyDown={menuKeys}>
          <AddItems onPick={() => setOpen('')} />
        </div>
      )}
    </div>
  );
}

/** In the tab bar, where a browser has it: another document, from the library first of all. */
export function NewTabButton() {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState('');
  const ref = usePopover<HTMLDivElement>(open, () => setOpen(false));
  const documents = useDocStore((s) => s.documents);
  const openIds = useDocStore((s) => s.openIds);
  const uploading = useDocStore((s) => s.uploading);
  const setActive = useDocStore((s) => s.setActive);
  const q = find.trim().toLowerCase();
  const rows = useMemo(
    () => documents.filter((d) => (q ? d.title.toLowerCase().includes(q) : !openIds.includes(String(d.id)))).slice(0, q ? 30 : 7),
    [documents, openIds, q],
  );
  const go = (id: string) => {
    setOpen(false);
    setActive(id);
  };
  return (
    <div className="add-menu new-tab" ref={ref}>
      <button
        type="button"
        className="icon-btn"
        title="打开或添加文档"
        aria-label="打开或添加文档"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={uploading}
        onClick={() => {
          setFind('');
          setOpen(!open);
        }}
      >
        <Icon name="plus" size={16} />
      </button>
      {uploading && <span className="new-tab-busy">正在添加…</span>}
      {open && (
        <div className="menu add-list" role="menu" onKeyDown={menuKeys}>
          {documents.length > 0 && (
            <>
              <label className="add-find">
                <Icon name="search" size={13} />
                <input autoFocus placeholder="打开文档库里的…" aria-label="按名称找文档" spellCheck={false} value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && rows[0] && go(String(rows[0].id))} />
              </label>
              <div className="add-docs">
                {rows.map((d) => (
                  <button key={d.id} type="button" role="menuitem" className="menu-item lib-open" onClick={() => go(String(d.id))}>
                    <Icon name="page" size={14} />
                    <span className="lib-title">{d.title}</span>
                    <span className="lib-meta">{openIds.includes(String(d.id)) ? '已打开' : `${d.page_count} 页`}</span>
                  </button>
                ))}
                {!rows.length && <p className="menu-empty">{q ? '没有这个名字的文档' : '库里的文档都已经打开了'}</p>}
              </div>
              <div className="menu-sep" />
            </>
          )}
          <AddItems onPick={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
