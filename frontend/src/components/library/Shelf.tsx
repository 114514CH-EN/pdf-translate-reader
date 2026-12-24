import { useState, type DragEvent, type HTMLAttributes } from 'react';
import { useDocStore } from '../../stores/doc';
import { useLibraryStore, type Shelf } from '../../stores/library';
import type { Course, DocumentRow } from '../../types';
import { Icon } from '../Icon';
import { CourseDialog, NotesDialog } from './Dialogs';
import { DOC_DRAG } from './drag';
import './library.css';

type Where = { course_id?: number | null; week?: number | 'auto' | null };

/** Cards can be dropped on a course or on a week. */
export function useDocDrop() {
  const [over, setOver] = useState('');
  const dropProps = (key: string, where: Where): HTMLAttributes<HTMLElement> => {
    const mine = (e: DragEvent) => Array.from(e.dataTransfer.types).includes(DOC_DRAG);
    return {
      onDragOver: (e) => {
        if (!mine(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (over !== key) setOver(key);
      },
      onDragLeave: (e) => {
        if (mine(e) && !e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === key ? '' : o));
      },
      onDrop: (e) => {
        if (!mine(e)) return;
        e.preventDefault();
        setOver('');
        try {
          void useLibraryStore.getState().place(JSON.parse(e.dataTransfer.getData(DOC_DRAG)) as string[], where);
        } catch {
          /* not one of ours after all */
        }
      },
    };
  };
  return { dropProps, over };
}

const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export interface Group {
  key: string;
  /** undefined: not grouped; 0: no week */
  week?: number;
  docs: DocumentRow[];
}

/** A course is shown week by week, its handouts in the order of their names. */
export function groupsOf(docs: DocumentRow[], course: Course | null, byWeek: boolean): Group[] {
  if (!course || !byWeek) return [{ key: 'all', docs }];
  const by = new Map<number, DocumentRow[]>();
  for (const d of docs) by.set(d.week ?? 0, [...(by.get(d.week ?? 0) ?? []), d]);
  const weeks = [...by.keys()].sort((a, b) => (a || 999) - (b || 999));
  if (!weeks.length) return [{ key: 'all', docs: [] }];
  // nothing says which week: a heading over everything would only be in the way
  if (weeks.length === 1 && weeks[0] === 0) return [{ key: 'all', docs: [...docs].sort((a, b) => natural.compare(a.title, b.title)) }];
  return weeks.map((w) => ({ key: `w${w}`, week: w, docs: by.get(w)!.sort((a, b) => natural.compare(a.title, b.title)) }));
}

/** "10-12 至 10-18", and whether today is in it. */
export function weekDates(course: Course, week: number): { text: string; now: boolean } | null {
  if (!course.start_on || !week) return null;
  const a = new Date(`${course.start_on}T12:00`);
  a.setDate(a.getDate() + (week - 1) * 7);
  const z = new Date(a);
  z.setDate(z.getDate() + 6);
  const f = (d: Date) => `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = new Date().setHours(12, 0, 0, 0);
  return { text: `${f(a)} 至 ${f(z)}`, now: today >= a.getTime() && today <= z.getTime() };
}

export function WeekHead({ course, week, docs }: { course: Course; week: number; docs: DocumentRow[] }) {
  const [notes, setNotes] = useState(false);
  const when = weekDates(course, week);
  return (
    <div className="home-week-head">
      <h3>{week ? `第 ${week} 周` : '没有标周的'}</h3>
      {when && <span>{when.text}</span>}
      {when?.now && <b>本周</b>}
      <span className="home-week-n">{`${docs.length} 份`}</span>
      {week > 0 && (
        <button type="button" className="link-btn" onClick={() => setNotes(true)}>
          导出这周的笔记
        </button>
      )}
      {notes && <NotesDialog course={course} week={week} onClose={() => setNotes(false)} />}
    </div>
  );
}

export function ShelfTabs({ dropProps, over }: Pick<ReturnType<typeof useDocDrop>, 'dropProps' | 'over'>) {
  const documents = useDocStore((s) => s.documents);
  const courses = useLibraryStore((s) => s.courses);
  const shelf = useLibraryStore((s) => s.shelf);
  const setShelf = useLibraryStore((s) => s.setShelf);
  const [adding, setAdding] = useState(false);
  const count = (id: number) => documents.filter((d) => d.course_id === id).length;
  const loose = documents.filter((d) => !d.course_id).length;
  const tab = (id: Shelf, label: string, n: number, where?: Where) => (
    <button
      key={String(id)}
      type="button"
      role="tab"
      aria-selected={shelf === id}
      className={over === `shelf:${id}` ? 'is-over' : ''}
      onClick={() => setShelf(id)}
      {...(where ? dropProps(`shelf:${id}`, where) : {})}
    >
      <span className={`shelf-name${typeof id === 'number' ? '' : ' is-ours'}`}>{label}</span>
      <small>{n}</small>
    </button>
  );
  return (
    <div className="shelf">
      <div className="shelf-tabs" role="tablist" aria-label="课程">
        {tab('all', '全部', documents.length)}
        {courses.map((c) => tab(c.id, c.name, count(c.id), { course_id: c.id }))}
        {courses.length > 0 && loose > 0 && tab('none', '未归类', loose, { course_id: null })}
      </div>
      <button type="button" className="shelf-add" onClick={() => setAdding(true)} title="把一门课的讲义放在一起：按周排，一起搜索和提问，共用术语">
        <Icon name="plus" size={14} />
        新建课程
      </button>
      {adding && <CourseDialog course={null} onClose={() => setAdding(false)} />}
    </div>
  );
}

/** What can be done with the course that is open. */
export function CourseBar({ course }: { course: Course }) {
  const openLibrary = useLibraryStore((s) => s.openLibrary);
  const [dialog, setDialog] = useState<'' | 'edit' | 'notes'>('');
  return (
    <div className="course-bar">
      <button type="button" className="btn btn-sm" onClick={() => openLibrary('search', '', course.id)}>
        <Icon name="search" size={14} />
        搜索这门课
      </button>
      <button type="button" className="btn btn-sm" onClick={() => openLibrary('ask', '', course.id)}>
        <Icon name="chat" size={14} />
        向这门课提问
      </button>
      <button type="button" className="btn btn-sm" onClick={() => setDialog('notes')} disabled={!course.docs}>
        <Icon name="download" size={14} />
        导出笔记
      </button>
      <button type="button" className="btn btn-sm" onClick={() => setDialog('edit')}>
        <Icon name="settings" size={14} />
        课程设置
      </button>
      {dialog === 'edit' && <CourseDialog course={course} onClose={() => setDialog('')} />}
      {dialog === 'notes' && <NotesDialog course={course} week={null} onClose={() => setDialog('')} />}
    </div>
  );
}

/** 整理: the ticked documents go somewhere together. */
export function PickBar({ picked, all, onPick, onDone }: { picked: Set<string>; all: string[]; onPick: (p: Set<string>) => void; onDone: () => void }) {
  const courses = useLibraryStore((s) => s.courses);
  const place = useLibraryStore((s) => s.place);
  const documents = useDocStore((s) => s.documents);
  const ids = [...picked];
  const every = all.length > 0 && all.every((id) => picked.has(id));
  const remove = useDocStore((s) => s.deleteDocuments);
  const inCourse = ids.length > 0 && ids.every((id) => documents.find((d) => String(d.id) === id)?.course_id);
  return (
    <div className="pick-bar" role="toolbar" aria-label="整理文档">
      <span>{ids.length ? `已选 ${ids.length} 份` : '点文档来勾选'}</span>
      <button type="button" className="link-btn" onClick={() => onPick(every ? new Set() : new Set(all))}>
        {every ? '全不选' : '全选'}
      </button>
      <span className="home-head-gap" />
      <select
        aria-label="归到哪门课"
        disabled={!ids.length || !courses.length}
        value=""
        title={courses.length ? undefined : '先新建一门课程'}
        onChange={(e) => void place(ids, { course_id: e.target.value === 'none' ? null : Number(e.target.value) })}
      >
        <option value="" disabled>
          归到课程…
        </option>
        {courses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
        <option value="none">不归任何课</option>
      </select>
      <select
        aria-label="第几周"
        disabled={!inCourse}
        value=""
        title={inCourse ? undefined : '先归到一门课，才能标周数'}
        onChange={(e) => void place(ids, { week: e.target.value === 'auto' ? 'auto' : e.target.value === 'none' ? null : Number(e.target.value) })}
      >
        <option value="" disabled>
          标周数…
        </option>
        <option value="auto">从文件名里认</option>
        {Array.from({ length: 20 }, (_, i) => (
          <option key={i} value={i + 1}>
            {`第 ${i + 1} 周`}
          </option>
        ))}
        <option value="none">不标</option>
      </select>
      <button
        type="button"
        className="btn btn-sm btn-danger"
        disabled={!ids.length}
        title="连同译文、笔记、术语和复习卡片；删错了可以马上撤销"
        onClick={() => {
          remove(ids);
          onPick(new Set());
        }}
      >
        删除
      </button>
      <button type="button" className="btn btn-primary btn-sm" onClick={onDone}>
        完成
      </button>
    </div>
  );
}
