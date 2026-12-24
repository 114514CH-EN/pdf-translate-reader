/**
 * What all the places of the review have in common. A place (one for every theme) is made of a
 * view behind the cards, something that holds the cards, and a desk in front; what they show is
 * the same everywhere — cards done, the coming week, the documents, the days in a row — and
 * each place has its own way of showing it.
 */
import { useEffect, useMemo, useRef, type ComponentType, type CSSProperties } from 'react';
import { getLang } from '../../../lib/i18n';
import type { Sky } from '../../../lib/sky';
import { useDocStore } from '../../../stores/doc';
import { useReviewStore } from '../../../stores/review';

export interface View {
  now: Date;
  sky: Sky;
  /** cards done today */
  lit: number;
}

/** How a card that is done gets to its day. */
export interface Flight {
  /** what it turns into on the way (an SVG); without it the card itself gets smaller */
  thing?: string;
  path: (dx: number, dy: number) => Keyframe[];
  sheet?: (small: number) => Keyframe[];
  ms: number;
  easing?: string;
}

export interface World {
  id: string;
  /** it looks different in the morning and at night: the menu offers the times of day */
  hours: boolean;
  Back: ComponentType<View>;
  Hold: ComponentType;
  Desk: ComponentType<View>;
  flight: Flight;
}

/** The same scattered numbers every time. */
export function scatter(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
export const range = (n: number) => Array.from({ length: Math.max(0, n) }, (_, i) => i);
export const r1 = (n: number) => Math.round(n * 10) / 10;

/** A line through the values of `f`, every `step`. */
export function trace(f: (x: number) => number, from = 0, to = 1600, step = 16): string {
  let d = '';
  for (let x = from; x <= to; x += step) d += `${d ? 'L' : 'M'}${x} ${r1(f(x))}`;
  return d;
}
export const land = (f: (x: number) => number, step = 16) => `${trace(f, 0, 1600, step)}V910H0z`;

/** The outline of a fir, from its left foot to its right one. */
export const FIR = [[0.04, 0], [0.3, 0.32], [0.15, 0.32], [0.38, 0.62], [0.27, 0.62], [0.5, 1], [0.73, 0.62], [0.62, 0.62], [0.85, 0.32], [0.7, 0.32], [0.96, 0]];
export const fir = (x: number, y: number, h: number) => `M${FIR.map(([a, b]) => `${r1(x + (a - 0.5) * h * 0.5)} ${r1(y - b * h)}`).join('L')}z`;

/** The picture: 1600 × 900, the lower edge always in sight. */
export const PICTURE = { className: 'sc-view', viewBox: '0 0 1600 900', preserveAspectRatio: 'xMidYMax slice' } as const;

/** Things that move are elements of their own, not parts of the big picture: that way the
 *  graphics card moves them and nothing has to be painted again while one is thinking. */
export const placed = (x: number, y: number, w: number, h: number): CSSProperties => ({
  position: 'absolute',
  left: `calc(50% + var(--u) * ${r1(x - w / 2 - 800)})`,
  bottom: `calc(var(--u) * ${r1(900 - y - h / 2)})`,
  width: `calc(var(--u) * ${r1(w)})`,
  height: `calc(var(--u) * ${r1(h)})`,
});

/** Endless movements are started from here and not from the style sheet: React listens for the end
 *  of every round of a CSS animation, and with fifty flakes that alone keeps the page awake.
 *  Every element that matches says how long (data-sec), how far along it is (data-late) and how
 *  much it sways (data-sway). `on`: whether at all; when it changes, new elements join in. */
export function useLoop<T extends HTMLElement = HTMLDivElement>(sel: string, frames: Keyframe[], on: unknown = true) {
  const box = useRef<T>(null);
  const running = useRef(new Map<Element, Animation>());
  useEffect(() => {
    const all = running.current;
    return () => {
      all.forEach((a) => a.cancel());
      all.clear();
    };
  }, [sel, frames]);
  useEffect(() => {
    const all = running.current;
    if (!on || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      all.forEach((a) => a.cancel());
      all.clear();
      return;
    }
    all.forEach((a, el) => {
      if (el.isConnected) return;
      a.cancel();
      all.delete(el);
    });
    box.current?.querySelectorAll<HTMLElement | SVGElement>(sel).forEach((el) => {
      if (all.has(el)) return;
      const { sec, late, sway } = el.dataset;
      all.set(el, el.animate(
        frames.map((f) => ({ ...f, transform: String(f.transform ?? 'none').replace(/SWAY/g, sway ?? '0') })),
        { duration: (Number(sec) || 8) * 1000, delay: (Number(late) || 0) * -1000, iterations: Infinity },
      ));
    });
  }, [sel, frames, on]);
  return box;
}

/** Marks from this one on have just been made (one at a time; a number that jumps was there before). */
export function useFresh(n: number): number {
  const was = useRef({ n, from: n });
  const w = was.current;
  if (n !== w.n) {
    w.from = n === w.n + 1 ? w.from : n < w.n ? Math.min(w.from, n) : n;
    w.n = n;
  }
  return w.from;
}

export const usePlay = () => useReviewStore((s) => s.play);
export const useStreak = () => useReviewStore((s) => s.today?.streak ?? 0);
export const streakSays = (n: number, what = '它长到了这么高') => (n > 1 ? `你连续复习了 ${n} 天，${what}` : '每天复习，它就会长高');

const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];
export interface Slot {
  name: string;
  /** noon of that day; null: later */
  date: Date | null;
  n: number;
  /** of these, put there just now */
  more: number;
}

/** The next seven days and what comes later, with the cards that come back then. */
export function useWeek(): Slot[] {
  const today = useReviewStore((s) => s.today);
  const landed = useReviewStore((s) => s.landed);
  return useMemo(() => {
    const ahead = today?.ahead ?? [];
    // those that come back after more than a week: all that are being learnt, but not due and not in these seven days
    const later = today ? Math.max(0, today.learning - today.due - ahead.reduce((n, d) => n + d.n, 0)) : 0;
    return range(8).map((i) => {
      const d = ahead[i];
      const date = d && i < 7 ? new Date(`${d.day}T12:00`) : null;
      const more = landed.filter((x) => !x.flying && Math.min(8, x.day) === i + 1).length;
      return {
        // (“tomorrow” is too long for the label)
        name: i === 0 && getLang() !== 'en' ? '明天' : i === 7 ? '以后' : date ? `周${WEEKDAY[date.getDay()]}` : '',
        date,
        n: (i === 7 ? later : (d?.n ?? 0)) + more,
        more,
      };
    });
  }, [today, landed]);
}

const hue = (s: string, n: number) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % n;
export interface Doc {
  title: string;
  /** the card on top is from this one */
  here: boolean;
  /** 0 … 5, the same every time unless another one in the pile has it */
  dye: number;
}

/** The documents the cards of this round are from, and the last ones read; four at most. */
export function useDocs(): Doc[] {
  const cards = useReviewStore((s) => s.today?.cards);
  const docs = useDocStore((s) => s.documents);
  const here = useReviewStore((s) => s.showing);
  const quiz = useReviewStore((s) => (s.view === 'quiz' || s.view === 'made' ? s.docId : null));
  return useMemo(() => {
    const own = quiz ? docs.filter((d) => String(d.id) === String(quiz)).map((d) => d.title) : (cards ?? []).map((c) => c.doc_title ?? '');
    const recent = [...docs].sort((a, b) => String(b.last_opened_at ?? '').localeCompare(String(a.last_opened_at ?? ''))).map((d) => d.title);
    const titles = [...new Set([...own, ...recent].filter(Boolean))].slice(0, 4);
    const pile = here && !titles.includes(here) ? [here, ...titles.slice(0, 3)] : titles;
    const taken: number[] = [];
    return pile.map((title) => {
      let dye = hue(title, 6);
      while (taken.includes(dye)) dye = (dye + 1) % 6;
      taken.push(dye);
      return { title, here: title === here, dye };
    });
  }, [cards, docs, quiz, here]);
}

/** Lit part of the moon. */
export function moonPath(r: number, phase: number): string {
  const lit = Math.cos(2 * Math.PI * phase); // 1 new … -1 full
  const right = phase < 0.5;
  return `M0 ${-r}A${r} ${r} 0 0 ${right ? 1 : 0} 0 ${r}A${r1(Math.abs(lit) * r)} ${r} 0 0 ${lit > 0 === right ? 0 : 1} 0 ${-r}Z`;
}
export const hands = (d: Date) => ({ m: d.getMinutes() * 6, h: ((d.getHours() % 12) + d.getMinutes() / 60) * 30 });

/** The card gets small, turns into something, and that travels. */
export const into = (big = 0.16): Flight['sheet'] => () => [
  { transform: 'none', opacity: 1 },
  { transform: `scale(${big})`, opacity: 1, offset: 0.3 },
  { transform: `scale(${big * 0.55})`, opacity: 0, offset: 0.42 },
  { transform: `scale(${big * 0.55})`, opacity: 0 },
];
export const THING: Keyframe[] = [
  { transform: 'scale(0.2)', opacity: 0 },
  { transform: 'scale(0.4)', opacity: 0, offset: 0.24 },
  { transform: 'scale(1.35)', opacity: 1, offset: 0.42 },
  { transform: 'scale(1)', opacity: 1 },
];

/** Send the card on top to `slot`; `done` when it is there. */
export function launch(card: HTMLElement, slot: HTMLElement, room: HTMLElement, f: Flight, done: () => void): void {
  const a = card.getBoundingClientRect();
  const b = (slot.querySelector<HTMLElement>('[data-land]') ?? slot).getBoundingClientRect();
  const h = Math.min(a.height, 240);
  const ghost = document.createElement('div');
  ghost.className = 'rv-ghost';
  Object.assign(ghost.style, { left: `${a.left + a.width / 2}px`, top: `${a.top + h / 2}px` });
  const sheet = document.createElement('div');
  sheet.className = 'rv-ghost-card';
  Object.assign(sheet.style, { width: `${a.width}px`, height: `${h}px`, left: `${-a.width / 2}px`, top: `${-h / 2}px` });
  ghost.append(sheet);
  const how = { duration: f.ms, easing: f.easing ?? 'cubic-bezier(0.45, 0.05, 0.5, 1)', fill: 'forwards' as const };
  if (f.thing) {
    const thing = document.createElement('div');
    thing.className = 'rv-ghost-thing';
    thing.innerHTML = f.thing;
    ghost.append(thing);
    thing.animate(THING, { duration: f.ms, fill: 'forwards' });
  }
  room.append(ghost);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + h / 2);
  sheet.animate((f.sheet ?? into()!)((b.width * 0.8) / a.width), { duration: f.ms, fill: 'forwards' });
  ghost.animate(f.path(dx, dy), how).onfinish = () => {
    ghost.remove();
    done();
  };
}
