import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import { canImport, type FolderFile } from '../../lib/files';
import { useDocStore } from '../../stores/doc';
import { useLibraryStore } from '../../stores/library';
import { useViewStore } from '../../stores/view';
import type { Course } from '../../types';

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' lib-wide' : ' modal-sm'}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="btn btn-icon" aria-label="关闭" onClick={onClose}>
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** A new course, or one to be changed. */
export function CourseDialog({ course, onClose }: { course: Course | null; onClose: () => void }) {
  const { addCourse, changeCourse, removeCourse, setShelf, offerFolder } = useLibraryStore.getState();
  const [name, setName] = useState(course?.name ?? '');
  const [start, setStart] = useState(course?.start_on ?? '');
  const [error, setError] = useState('');
  const [sure, setSure] = useState(false);
  const pick = useRef<HTMLInputElement | null>(null);
  const save = async () => {
    try {
      if (course) await changeCourse(course.id, { name, start_on: start || null });
      else setShelf((await addCourse(name, start || null)).id);
      onClose();
    } catch (e) {
      setError(why(e));
    }
  };
  return (
    <Dialog title={course ? '课程设置' : '新建课程'} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="modal-body lib-form">
          <label>
            <span>课程名</span>
            <input autoFocus maxLength={80} value={name} placeholder="例如 信号与系统" onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            <span>第 1 周从哪天开始（可以不填）</span>
            <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            <small>填了以后，每一周会显示日期，并标出「本周」</small>
          </label>
          {error && <p className="lib-error">{error}</p>}
          {!course && (
            <p className="lib-aside">
              讲义都在一个文件夹里？
              <button type="button" className="link-btn" onClick={() => pick.current?.click()}>
                直接导入整个文件夹
              </button>
              ，或者把它拖进窗口。
              <input
                ref={(el) => {
                  pick.current = el;
                  el?.setAttribute('webkitdirectory', '');
                }}
                type="file"
                hidden
                multiple
                onChange={(e) => {
                  const files: FolderFile[] = Array.from(e.target.files ?? [])
                    .filter((f) => canImport(f.name))
                    .map((file) => ({ file, path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name }));
                  e.target.value = '';
                  if (!files.length) {
                    setError('这个文件夹里没有 PDF、Word 或 PPT 文件');
                    return;
                  }
                  offerFolder(files[0].path.split('/')[0], files);
                  onClose();
                }}
              />
            </p>
          )}
        </div>
        <div className="modal-foot">
          {course && (
            <button
              type="button"
              className="btn btn-danger lib-remove"
              title="文档不会删除，只是不再归在这门课里"
              onClick={() => (sure ? void removeCourse(course.id).then(onClose, (e) => setError(why(e))) : setSure(true))}
              onBlur={() => setSure(false)}
            >
              {sure ? (course.terms ? `确认删除，${course.terms} 个共用术语会变成全局` : '确认删除（文档会留下）') : '删除课程'}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={!name.trim()}>
            {course ? '保存' : '新建'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** A folder was handed over: which course is it, and what was understood of it. */
export function FolderDialog() {
  const folder = useLibraryStore((s) => s.folder);
  const courses = useLibraryStore((s) => s.courses);
  const { dropFolder, importFiles, addCourse, setShelf } = useLibraryStore.getState();
  const [name, setName] = useState('');
  const [weeks, setWeeks] = useState<(number | null)[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!folder) return;
    setName(folder.name);
    setError('');
    setWeeks(null);
    api
      .guessWeeks(folder.files.map((f) => f.path.replace(/\.\w+$/, '')))
      .then(setWeeks)
      .catch(() => setWeeks(null));
  }, [folder]);
  const byWeek = useMemo(() => {
    const n = new Map<number, number>();
    for (const w of weeks ?? []) n.set(w ?? 0, (n.get(w ?? 0) ?? 0) + 1);
    return [...n.entries()].sort(([a], [b]) => (a || 999) - (b || 999));
  }, [weeks]);
  if (!folder) return null;
  const same = courses.find((c) => c.name.toLowerCase() === name.trim().toLowerCase());
  const go = async () => {
    try {
      const course = same ?? (await addCourse(name.trim(), null));
      setShelf(course.id);
      useViewStore.getState().setHomeOpen(true);
      void importFiles(folder.files, course);
    } catch (e) {
      setError(why(e));
    }
  };
  return (
    <Dialog title={`导入「${folder.name}」`} onClose={dropFolder}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        <div className="modal-body lib-form">
          <label>
            <span>作为哪门课</span>
            <input autoFocus maxLength={80} value={name} list="lib-course-names" onChange={(e) => setName(e.target.value)} />
            <datalist id="lib-course-names">
              {courses.map((c) => (
                <option key={c.id} value={c.name} />
              ))}
            </datalist>
            <small>{same ? `会放进已有的「${same.name}」` : '会新建这门课'}</small>
          </label>
          <div>
            <p className="lib-count-line">{`找到 ${folder.files.length} 份 PDF、Word 和 PPT`}</p>
            {byWeek.length > 0 && (
              <ul className="lib-weeks">
                {byWeek.map(([w, n]) => (
                  <li key={w}>{w ? `第 ${w} 周：${n} 份` : `没认出周数：${n} 份`}</li>
                ))}
              </ul>
            )}
            <small>周数从文件名和子文件夹的名字里认，比如 Week 3、wk03、第三周，导入后可以改。已经在文档库里的文件不会重复导入。</small>
          </div>
          {error && <p className="lib-error">{error}</p>}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={dropFolder}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={!name.trim()}>
            {`导入 ${folder.files.length} 份`}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** How far a folder has got: a card in the corner, reading goes on meanwhile. */
export function ImportCard() {
  const im = useLibraryStore((s) => s.importing);
  const stopImport = useLibraryStore((s) => s.stopImport);
  if (!im) return null;
  const fresh = im.done - im.known - im.failed.length;
  return (
    <div className="lib-importing" role="status">
      <div className="lib-importing-head">
        <strong>{im.over ? (im.done < im.total ? '停下了' : '导入完成') : `正在导入 ${im.done + 1} / ${im.total}`}</strong>
        <button type="button" className="link-btn" onClick={stopImport}>
          {im.over ? '关闭' : '停止'}
        </button>
      </div>
      {!im.over && <div className="lib-importing-now lib-file">{im.now}</div>}
      {!im.over && (
        <div className="lib-bar" aria-hidden="true">
          <span style={{ width: `${(im.done / im.total) * 100}%` }} />
        </div>
      )}
      {im.over && (
        <div className="lib-importing-now">
          {[`新导入 ${fresh} 份`, im.known ? `已经有的 ${im.known} 份` : '', im.failed.length ? `没成功 ${im.failed.length} 份` : ''].filter(Boolean).join('，')}
        </div>
      )}
      {im.over && im.failed.length > 0 && (
        <details>
          <summary>哪几份没成功</summary>
          <ul>
            {im.failed.map((f) => (
              <li key={f.name}>
                <b>{f.name}</b>
                <span>{f.why}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

const NOTION_KEY = 'pdftr.notes.notion';

/** 导出笔记: a week (or the course) as Markdown, to copy or to download with its source files. */
export function NotesDialog({ course, week, onClose }: { course: Course; week: number | null; onClose: () => void }) {
  const documents = useDocStore((s) => s.documents);
  const toast = useViewStore((s) => s.toast);
  const weeks = useMemo(() => {
    const mine = documents.filter((d) => d.course_id === course.id).map((d) => d.week ?? 0);
    return [...new Set(mine)].sort((a, b) => (a || 999) - (b || 999));
  }, [documents, course.id]);
  const [at, setAt] = useState<number | null>(week);
  const [notion, setNotion] = useState(() => {
    try {
      return localStorage.getItem(NOTION_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [text, setText] = useState<{ text: string; kept: number } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const base = window.location.origin;
  useEffect(() => {
    let live = true;
    setText(null);
    setError('');
    api
      .courseNotes(course.id, { week: at, notion, base })
      .then((t) => live && setText(t))
      .catch((e: unknown) => live && setError(why(e)));
    return () => {
      live = false;
    };
  }, [course.id, at, notion, base]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text?.text ?? '');
      toast('已复制，可以直接粘贴到 Notion', 'success');
    } catch {
      toast('复制失败：浏览器不允许访问剪贴板', 'error');
    }
  };
  const save = async (zip: boolean) => {
    setBusy(true);
    try {
      await api.downloadCourseNotes(course.id, { week: at, notion, base, zip });
    } catch (e) {
      setError(why(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={`导出笔记：${course.name}`} onClose={onClose} wide>
      <div className="modal-body lib-form">
        <div className="lib-notes-opts">
          <label>
            <span>哪一周</span>
            <select value={at ?? 'all'} onChange={(e) => setAt(e.target.value === 'all' ? null : Number(e.target.value))}>
              <option value="all">整门课</option>
              {weeks.map((w) => (
                <option key={w} value={w}>
                  {w ? `第 ${w} 周` : '没有标周的'}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-check">
            <input
              type="checkbox"
              checked={notion}
              onChange={(e) => {
                setNotion(e.target.checked);
                try {
                  localStorage.setItem(NOTION_KEY, e.target.checked ? '1' : '0');
                } catch {
                  /* private window */
                }
              }}
            />
            行内公式写成 $$…$$（Notion 的写法）
          </label>
        </div>
        {error ? <p className="lib-error">{error}</p> : <pre className="lib-notes">{text ? text.text : '正在整理…'}</pre>}
        {text && text.kept === 0 && <small>这里还没有划线、笔记或公式卡，导出的只有文档总结、术语和原文件链接。</small>}
        <small>页码是链接：这个软件开着的时候，点一下就回到那一页。</small>
      </div>
      <div className="modal-foot">
        <button type="button" className="btn" disabled={!text || busy} onClick={() => void save(true)} title="Markdown、公式的原图和每一份原文件，打成一个 zip">
          下载，连同原文件
        </button>
        <button type="button" className="btn" disabled={!text || busy} onClick={() => void save(false)}>
          下载 .md
        </button>
        <button type="button" className="btn btn-primary" disabled={!text} onClick={() => void copy()}>
          复制
        </button>
      </div>
    </Dialog>
  );
}
