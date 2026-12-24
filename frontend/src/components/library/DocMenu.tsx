/** What can be done with one document, the same from its card, from its tab and from the page in front. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useDocStore } from '../../stores/doc';
import { useLibraryStore } from '../../stores/library';
import { Icon } from '../Icon';
import { LANGS } from '../settings/Service';
import { menuKeys } from '../../hooks/usePopover';
import { Dialog } from './Dialogs';

interface DocMenuState {
  menu: { id: string; x: number; y: number; tab: boolean } | null;
  editing: string | null;
}
export const useDocMenu = create<DocMenuState>(() => ({ menu: null, editing: null }));

/** `at`: the pointer, or the button that was pressed */
export function openDocMenu(id: string | number, at: { clientX: number; clientY: number } | HTMLElement, tab = false): void {
  const p = at instanceof HTMLElement ? at.getBoundingClientRect() : null;
  useDocMenu.setState({ menu: { id: String(id), x: p ? p.left : (at as { clientX: number }).clientX, y: p ? p.bottom + 4 : (at as { clientY: number }).clientY, tab } });
}

export function DocMenu() {
  const menu = useDocMenu((s) => s.menu);
  const editing = useDocMenu((s) => s.editing);
  return (
    <>
      {menu && <Menu key={`${menu.id}:${menu.x}:${menu.y}`} {...menu} />}
      {editing && <DocDialog key={editing} id={editing} onClose={() => useDocMenu.setState({ editing: null })} />}
    </>
  );
}

function Menu({ id, x, y, tab }: { id: string; x: number; y: number; tab: boolean }) {
  const { setActive, closeDocument, deleteDocuments } = useDocStore.getState();
  const doc = useDocStore((s) => s.documents.find((d) => String(d.id) === id));
  const openIds = useDocStore((s) => s.openIds);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => useDocMenu.setState({ menu: null });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.left = `${Math.max(8, Math.min(x, window.innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(y, window.innerHeight - el.offsetHeight - 8))}px`;
    el.querySelector('button')?.focus({ preventScroll: true });
  }, [x, y]);
  useEffect(() => {
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('wheel', close, { passive: true });
    window.addEventListener('blur', close);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('wheel', close);
      window.removeEventListener('blur', close);
      document.removeEventListener('keydown', onKey, true);
    };
  }, []);
  if (!doc) return null;
  const item = (icon: string, text: string, run: () => void, cls = '') => (
    <button
      type="button"
      role="menuitem"
      className={`menu-item doc-item ${cls}`}
      onClick={() => {
        close();
        run();
      }}
    >
      <Icon name={icon} size={14} />
      {text}
    </button>
  );
  return (
    <div ref={ref} className="menu doc-menu" role="menu" aria-label={doc.title} onKeyDown={menuKeys} onContextMenu={(e) => e.preventDefault()}>
      {!tab && item('page', '打开', () => setActive(id))}
      {tab && item('close', '关闭标签', () => closeDocument(id))}
      {tab &&
        openIds.length > 1 &&
        item('rows', '关闭其他标签', () => {
          setActive(id);
          for (const other of openIds) if (other !== id) closeDocument(other);
        })}
      {item('edit', '改名、归课程…', () => useDocMenu.setState({ editing: id }))}
      <div className="menu-sep" />
      {item('trash', '删除文档', () => deleteDocuments([id]), 'is-danger')}
    </div>
  );
}

function DocDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const doc = useDocStore((s) => s.documents.find((d) => String(d.id) === id));
  const courses = useLibraryStore((s) => s.courses);
  const [name, setName] = useState(doc?.title ?? '');
  const [course, setCourse] = useState(doc?.course_id ?? 0);
  const [week, setWeek] = useState(doc?.week ?? 0);
  const [lang, setLang] = useState(doc?.target_lang ?? 'zh');
  const [error, setError] = useState('');
  if (!doc) return null;
  const save = async () => {
    const change = { ...(name.trim() !== doc.title ? { title: name.trim() } : {}), ...(lang !== doc.target_lang ? { target_lang: lang } : {}) };
    try {
      if (Object.keys(change).length) await useDocStore.getState().changeDocument(id, change);
      if (course !== (doc.course_id ?? 0) || (course && week !== (doc.week ?? 0))) {
        await useLibraryStore.getState().place([id], { course_id: course || null, week: course ? week || null : null });
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <Dialog title="文档信息" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="modal-body lib-form">
          <label>
            <span>名称</span>
            <input autoFocus maxLength={120} value={name} spellCheck={false} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} />
          </label>
          <div className="lib-form-two">
            <label>
              <span>课程</span>
              <select value={course} onChange={(e) => setCourse(Number(e.target.value))}>
                <option value={0}>不归任何课</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>第几周</span>
              <select value={week} disabled={!course} onChange={(e) => setWeek(Number(e.target.value))}>
                <option value={0}>不标</option>
                {Array.from({ length: Math.max(20, week) }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {`第 ${i + 1} 周`}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            <span>翻译成</span>
            <select value={lang} onChange={(e) => setLang(e.target.value)}>
              {LANGS.map(([v, text]) => (
                <option key={v} value={v}>
                  {text}
                </option>
              ))}
            </select>
            <small>{lang !== doc.target_lang ? '换语言以后要重新翻译；现在的译文留着，换回来就能看到' : '只管这一份文档，新文档翻译成什么在设置里选'}</small>
          </label>
          {error && <p className="lib-error">{error}</p>}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={!name.trim()}>
            保存
          </button>
        </div>
      </form>
    </Dialog>
  );
}
