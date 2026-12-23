/**
 * What the pet keeps for you: a book of bookmarks, a diary, and the terms you got wrong.
 *
 *   书签 — 24 of them, each with a small fact on its back. A finished focus round or the
 *          day's goal turns up one you do not have yet (never a duplicate, three a day at
 *          most); six are for particular things: a week in a row, a document read to the
 *          end, a festival…
 *   日记 — one entry for each day something was read, written from the reading log. Days
 *          without reading are simply not mentioned.
 *   错词 — terms answered wrong in 考术语 go into the daily review (stores/review.ts); the
 *          list here only holds what could not be handed over yet.
 *
 * Everything is kept in this browser's localStorage, with a copy in the app's own folder
 * (keep.ts); nothing is sent anywhere else.
 */
import { dayOf, type Stats } from './companion';

export const ALBUM_KEY = 'pdftr.pet.album';
export const DRAWS_A_DAY = 3;
const KEEP_DAYS = 60;
const KEEP_DOCS = 40;

export interface MarkInfo {
  id: string;
  name: string;
  /** on its back */
  fact: string;
  /** how to get it, for the six that are not simply found */
  how?: string;
}

export const MARKS: MarkInfo[] = [
  { id: 'sine', name: '正弦波', fact: '1807 年傅里叶提出：再复杂的周期信号，也能拆成许多正弦波相加。' },
  { id: 'bolt', name: '闪电', fact: '闪电的通道能热到三万度左右，大约是太阳表面的五倍。' },
  { id: 'magnet', name: '磁铁', fact: '把磁铁切成两半，得到的不是单独的南极和北极，而是两块小磁铁。' },
  { id: 'gears', name: '齿轮', fact: '两个咬合的齿轮转向相反；中间再夹一个，两头的就又同向了。' },
  { id: 'compass', name: '圆规', fact: '圆规画完圆不改开度，正好能把圆周分成六等份。' },
  { id: 'moon', name: '月亮', fact: '月球自转一圈和绕地球一圈一样久，所以我们总是看到它的同一面。' },
  { id: 'peak', name: '高山', fact: '珠穆朗玛峰顶气压很低，水烧到 70 度左右就开了。' },
  { id: 'snow', name: '雪花', fact: '水分子结冰时按六边形排列，所以雪花大多有六个角。' },
  { id: 'comb', name: '蜂巢', fact: '用最短的边围出一样大的格子，六边形最省。这件事 1999 年才被证明。' },
  { id: 'sunflower', name: '向日葵', fact: '花盘里螺旋的条数通常是斐波那契数，比如 34 条和 55 条。' },
  { id: 'fold', name: '对折的纸', fact: '一张纸要是能对折 42 次，厚度就超过地球到月球的距离。' },
  { id: 'lighthouse', name: '灯塔', fact: '灯塔的菲涅耳透镜把一块厚玻璃切成一圈圈薄环，又轻又亮。' },
  { id: 'wave', name: '海浪', fact: '海浪能跑很远，海水却大多只在原地打转。' },
  { id: 'rainbow', name: '彩虹', fact: '彩虹其实是一整个圆，站在地面上只看得到上面一截。' },
  { id: 'cat', name: '猫', fact: '猫在空中翻身不用蹬任何东西，靠的是前半身和后半身分开扭。' },
  { id: 'pencil', name: '铅笔', fact: '铅笔芯里没有铅，是石墨掺了黏土，黏土越多越硬。' },
  { id: 'hourglass', name: '沙漏', fact: '沙漏漏沙的快慢，几乎和上面还剩多少沙没有关系。' },
  { id: 'pendulum', name: '单摆', fact: '摆得不大的时候，摆一个来回的时间和摆幅几乎无关。' },
  { id: 'dipper', name: '北斗', fact: '北斗七星里有五颗真的是邻居，正朝着同一个方向一起飞。', how: '连续读书 7 天' },
  { id: 'rings', name: '年轮', fact: '树的年轮记着当年的气候，宽的那圈多半是个好年景。', how: '连续读书 30 天' },
  { id: 'dawn', name: '晨光', fact: '看见太阳刚露头时，它其实还在地平线下面，是空气把光折了过来。', how: '早上 5 点到 8 点之间读一页' },
  { id: 'scroll', name: '卷轴', fact: '现存最早印有确切日期的书是 868 年的《金刚经》，日期就印在卷尾。', how: '把一份 5 页以上的文档读完' },
  { id: 'owl', name: '猫头鹰', fact: '猫头鹰的眼珠不会转，所以脖子能扭 270 度。', how: '考术语累计答对 50 题' },
  { id: 'lantern', name: '灯笼', fact: '孔明灯能飞起来，是因为里面的热空气比外面的冷空气轻。', how: '在节日当天读一页' },
];
const FOUND = MARKS.filter((m) => !m.how).map((m) => m.id);
export const markOf = (id: string): MarkInfo | undefined => MARKS.find((m) => m.id === id);

export interface DayEntry {
  pages: number;
  minutes: number;
  focus: number;
  /** titles read that day */
  docs: string[];
  /** titles read to the end that day */
  done: string[];
  /** bookmarks found that day */
  marks: string[];
}

export interface Album {
  /** the day we met */
  met: string;
  /** the last day it said hello */
  hello: string;
  days: Record<string, DayEntry>;
  /** bookmark → the day it was found */
  marks: Record<string, string>;
  /** local date `drawn` belongs to */
  day: string;
  drawn: number;
  /** pages seen of documents not finished yet, latest document last */
  read: [string, number[]][];
  finished: string[];
  /** source term (lower case) → how many times it still has to be answered right */
  wrong: Record<string, number>;
  /** the last day an eye break earned a treat */
  rested: string;
  /** the last day the review was done to its end */
  reviewed: string;
  /** dress up on festivals */
  dress: boolean;
}

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const record = (v: unknown): [string, unknown][] => (v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v) : []);

/** `known`: days it is already known to have been around (an older version kept no first day). */
export function loadAlbum(now = Date.now(), known: string[] = []): Album {
  const today = dayOf(now);
  const first = [today, ...known.filter(isDay)].sort()[0];
  let raw: Partial<Album> = {};
  try {
    raw = (JSON.parse(window.localStorage.getItem(ALBUM_KEY) ?? '{}') as Partial<Album> | null) ?? {};
  } catch {
    /* damaged or blocked: start over */
  }
  const days: Record<string, DayEntry> = {};
  for (const [d, e] of record(raw.days)) {
    if (!isDay(d) || !e || typeof e !== 'object') continue;
    const x = e as Partial<DayEntry>;
    days[d] = { pages: count(x.pages), minutes: count(x.minutes), focus: count(x.focus), docs: strings(x.docs), done: strings(x.done), marks: strings(x.marks) };
  }
  return {
    met: isDay(raw.met) && raw.met <= today ? raw.met : first,
    hello: isDay(raw.hello) ? raw.hello : '',
    days,
    marks: Object.fromEntries(record(raw.marks).filter(([id, d]) => markOf(id) && isDay(d))) as Record<string, string>,
    day: isDay(raw.day) ? raw.day : today,
    drawn: count(raw.drawn),
    read: Array.isArray(raw.read)
      ? raw.read.filter((r) => Array.isArray(r) && typeof r[0] === 'string' && Array.isArray(r[1])).map(([id, p]) => [id, p.filter((n) => count(n) > 0)])
      : [],
    finished: strings(raw.finished),
    wrong: Object.fromEntries(record(raw.wrong).filter(([, n]) => count(n) > 0)) as Record<string, number>,
    rested: isDay(raw.rested) ? raw.rested : '',
    reviewed: isDay(raw.reviewed) ? raw.reviewed : '',
    dress: raw.dress !== false,
  };
}

export function saveAlbum(a: Album): void {
  try {
    window.localStorage.setItem(ALBUM_KEY, JSON.stringify(a));
  } catch {
    /* private window: lasts for this page only */
  }
}

// ------------------------------------------------------------------ diary

const BLANK: DayEntry = { pages: 0, minutes: 0, focus: 0, docs: [], done: [], marks: [] };

function edit(a: Album, day: string, change: (e: DayEntry) => DayEntry): Album {
  const days = { ...a.days, [day]: change(a.days[day] ?? BLANK) };
  for (const d of Object.keys(days).sort().slice(0, -KEEP_DAYS)) delete days[d];
  return { ...a, days };
}

/** Bring the day's entry in step with the reading log. */
export function logDay(a: Album, s: Stats, title?: string): Album {
  if (!s.pages.length) return a;
  return edit(a, s.day, (e) => ({
    ...e,
    pages: s.pages.length,
    minutes: s.minutes,
    focus: s.focus,
    docs: title && !e.docs.includes(title) ? [...e.docs, title].slice(-12) : e.docs,
  }));
}

/** A page was read. `finished` when that completes the document (nine pages in ten is complete). */
export function readPage(a: Album, docId: string, page: number, pageCount: number, title: string, now = Date.now()): { album: Album; finished: boolean } {
  if (a.finished.includes(docId) || pageCount < 5) return { album: a, finished: false };
  const seen = a.read.find(([id]) => id === docId)?.[1] ?? [];
  const pages = seen.includes(page) ? seen : [...seen, page];
  const rest = a.read.filter(([id]) => id !== docId);
  if (pages.filter((n) => n <= pageCount).length < Math.ceil(pageCount * 0.9)) {
    if (pages === seen) return { album: a, finished: false };
    return { album: { ...a, read: [...rest, [docId, pages] as [string, number[]]].slice(-KEEP_DOCS) }, finished: false };
  }
  const next = { ...a, read: rest, finished: [...a.finished, docId].slice(-500) };
  return { album: edit(next, dayOf(now), (e) => ({ ...e, done: [...e.done, title] })), finished: true };
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const TAILS = [
  '折角有点翘，明天压一压。',
  '偷吃了一粒掉在键盘上的饼干屑。',
  '有一行字挠得我好痒。',
  '夜里梦见自己是一本很厚的书。',
  '趁你不注意，我在窗口边上来回跑了三趟。',
  '学会了一个新词，但是忘了。',
  '数到第七个公式的时候睡着了一下下，别告诉别人。',
  '今天的光标跑得好快，差点没追上。',
  '想当书签，又想当书。',
  '翻页的声音真好听，虽然是我自己配的。',
];

const short = (t: string, n = 22) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** The entry as the pet writes it: the same words for the same day. */
export function diaryText(day: string, e: DayEntry): string {
  const h = hash(day);
  const out: string[] = [[`今天一起翻了 ${e.pages} 页。`, `我数了，今天是 ${e.pages} 页。`, `${e.pages} 页，每一页我都在旁边。`][h % 3]];
  const others = e.docs.filter((t) => !e.done.includes(t));
  if (e.done.length) out.push(`《${short(e.done[0])}》读完了${e.done.length > 1 ? `，还不止这一份` : ''}！值得记一笔。`);
  if (others.length === 1) out.push(`${e.done.length ? '也' : ''}读了《${short(others[0])}》。`);
  else if (others.length > 1) out.push(`读了《${short(others[others.length - 1])}》，还有另外 ${others.length - 1} 份。`);
  if (e.minutes >= 5) out.push(e.minutes >= 60 ? `加起来有 ${Math.floor(e.minutes / 60)} 小时 ${e.minutes % 60} 分。` : `加起来 ${e.minutes} 分钟。`);
  if (e.focus) out.push(e.focus > 1 ? `专注了 ${e.focus} 轮，我一声没吭。` : '专注了一轮，我一声没吭。');
  const found = e.marks.map((id) => markOf(id)?.name).filter(Boolean);
  if (found.length) out.push(`捡到${found.map((n) => `「${n}」`).join('')}书签。`);
  out.push(TAILS[(h >>> 8) % TAILS.length]);
  return out.join('');
}

const at = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};
/** "12月23日 周三" */
export function dayName(day: string): string {
  const d = at(day);
  return `${d.getMonth() + 1}月${d.getDate()}日 周${'日一二三四五六'[d.getDay()]}`;
}
/** 1 on the day we met */
export function daysKnown(a: Album, day: string): number {
  return Math.max(1, Math.round((at(day).getTime() - at(a.met).getTime()) / 86_400_000) + 1);
}

/** The first words of the day. */
export function greeting(a: Album, now: number, festival?: string): string {
  const today = dayOf(now);
  const known = daysKnown(a, today);
  if (festival) return festival;
  if ([7, 30, 50, 100, 200, 300].includes(known) || (known > 1 && known % 365 === 0)) return `今天是我们认识的第 ${known} 天！`;
  const h = new Date(now).getHours();
  const hi = h < 5 ? '这么晚还在呀' : h < 11 ? '早上好' : h < 13 ? '中午好' : h < 18 ? '下午好' : h < 23 ? '晚上好' : '这么晚还在呀';
  const last = Object.keys(a.days).filter((d) => d < today).sort().pop();
  if (!last) return `${hi}，今天想读点什么？`;
  if (last === dayOf(at(today).getTime() - 86_400_000)) return `${hi}！昨天读了 ${a.days[last].pages} 页，今天接着来`;
  return `${hi}！上次一起读书是${dayName(last).split(' ')[0]}，欢迎回来`;
}

// ------------------------------------------------------------------ bookmarks

export function giveMark(a: Album, id: string, now = Date.now()): Album | null {
  if (a.marks[id] || !markOf(id)) return null;
  const day = dayOf(now);
  return edit({ ...a, marks: { ...a.marks, [id]: day } }, day, (e) => ({ ...e, marks: [...e.marks, id] }));
}

/** One of the bookmarks still missing; null when all are found or today's three are used up. */
export function drawMark(a0: Album, now = Date.now(), rnd: () => number = Math.random): { album: Album; id: string } | null {
  const day = dayOf(now);
  const a = a0.day === day ? a0 : { ...a0, day, drawn: 0 };
  const left = FOUND.filter((id) => !a.marks[id]);
  if (!left.length || a.drawn >= DRAWS_A_DAY) return null;
  const id = left[Math.min(left.length - 1, Math.floor(rnd() * left.length))];
  const album = giveMark(a, id, now)!;
  return { album: { ...album, drawn: a.drawn + 1 }, id };
}

/** Which of the special bookmarks a page read right now earns. */
export function earned(a: Album, c: { streak: number; hour: number; finished: boolean; festival: boolean; quizRight: number }): string[] {
  const ids: string[] = [];
  if (c.streak >= 7) ids.push('dipper');
  if (c.streak >= 30) ids.push('rings');
  if (c.hour >= 5 && c.hour < 8) ids.push('dawn');
  if (c.finished) ids.push('scroll');
  if (c.festival) ids.push('lantern');
  if (c.quizRight >= 50) ids.push('owl');
  return ids.filter((id) => !a.marks[id]);
}

// ------------------------------------------------------------------ terms answered wrong

export function answered(a: Album, term: string, right: boolean): Album {
  const key = term.toLowerCase();
  const n = a.wrong[key] ?? 0;
  if (right && !n) return a;
  const wrong = { ...a.wrong };
  // wrong once: right twice before it counts as known
  if (right && n <= 1) delete wrong[key];
  else wrong[key] = right ? n - 1 : 2;
  const keys = Object.keys(wrong);
  if (keys.length > 300) delete wrong[keys[0]];
  return { ...a, wrong };
}
