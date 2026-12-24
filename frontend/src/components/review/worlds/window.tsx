/**
 * 默认亮色: a window seat. Paper hills behind each other, a railway, a small town with a clock that
 * is right and, in the evening, as many lit windows as cards have been done today. Across the
 * window runs a line with the cards on it, and a bird for every one that is done.
 */
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Season, Sky } from '../../../lib/sky';
import { hands, land, moonPath, PICTURE, placed, r1, range, scatter, streakSays, trace, useDocs, useFresh, useLoop, usePlay, useStreak, useWeek, type View, type World } from './kit';
import './window.css';

/* ---------- the land: heights at any x, so that everything on it stands on it ---------- */
const far = (x: number) => 502 - 34 * Math.sin((x + 120) / 230) - 20 * Math.sin(x / 97 + 1);
const mid = (x: number) => 604 - 24 * Math.sin((x - 60) / 250) - 9 * Math.sin(x / 118 + 2);
const near = (x: number) => 684 - 22 * Math.sin((x + 200) / 300) + 8 * Math.sin(x / 140);
const RAIL = 560;

/** A range of peaks, each with its side in the shade. */
function peaks(seed: number, base: number, high: number, wide: number) {
  const r = scatter(seed);
  let d = `M-20 ${base}`;
  let shade = '';
  let caps = '';
  for (let x = -20; x < 1640; ) {
    const w = wide * (0.7 + r() * 0.7);
    const h = high * (0.55 + r() * 0.6);
    const [px, py] = [x + w * (0.42 + r() * 0.16), base - h];
    const next = x + w;
    const foot = base - high * r() * 0.22;
    d += `L${r1(px)} ${r1(py)}L${r1(next)} ${r1(foot)}`;
    const k = 0.16 + r() * 0.12;
    shade += `M${r1(px)} ${r1(py)}L${r1(next)} ${r1(foot)}V760H${r1(px - w * 0.1)}L${r1(px + w * 0.09)} ${r1(py + h * 0.5)}L${r1(px - w * 0.03)} ${r1(py + h * 0.27)}z`;
    caps += `M${r1(px)} ${r1(py)}L${r1(px + (next - px) * k * 1.5)} ${r1(py + (foot - py) * k * 1.5)}l${r1(-w * 0.05)} ${r1(-h * 0.05)}l${r1(-w * 0.045)} ${r1(h * 0.09)}l${r1(-w * 0.05)} ${r1(-h * 0.09)}L${r1(px - (px - x) * k * 1.3)} ${r1(py + h * k * 1.3)}z`;
    x = next;
  }
  return { d: `${d}V900H-20z`, shade, caps };
}
const BACK = peaks(5, 500, 128, 150);
const FRONT = peaks(23, 520, 84, 118);

/* ---------- the town ---------- */
interface House {
  x: number;
  w: number;
  h: number;
  wall: string;
  gable?: boolean;
  chimney?: boolean;
}
const HOUSES: House[] = [
  { x: 128, w: 44, h: 36, wall: '#e9dcc3', gable: true },
  { x: 180, w: 62, h: 42, wall: '#dfe5ec', chimney: true },
  { x: 250, w: 46, h: 56, wall: '#c1705f', gable: true, chimney: true },
  { x: 304, w: 64, h: 40, wall: '#ead29b' },
  { x: 376, w: 44, h: 50, wall: '#e9dcc3', chimney: true },
  { x: 1184, w: 60, h: 42, wall: '#dfe5ec', chimney: true },
  { x: 1252, w: 46, h: 54, wall: '#ead29b', gable: true },
  { x: 1378, w: 62, h: 44, wall: '#c1705f', chimney: true },
  { x: 1448, w: 46, h: 52, wall: '#e9dcc3', gable: true },
  { x: 1502, w: 54, h: 38, wall: '#dfe5ec' },
];
const foot = (h: { x: number; w: number }) => r1(mid(h.x + h.w / 2) + 15);
const WINDOWS = HOUSES.flatMap((h, i) => {
  const y = foot(h);
  const n = h.w > 50 ? 3 : 2;
  const rows = h.h > 48 ? 2 : 1;
  return range(n * rows).map((k) => ({ x: h.x + (h.w / (n + 1)) * ((k % n) + 1) - 4.5, y: y - h.h + 9 + Math.floor(k / n) * 20, order: (i * 7 + k * 5) % 23 }));
}).sort((a, b) => a.order - b.order);

function HouseArt({ h, winter }: { h: House; winter: boolean }) {
  const y = foot(h);
  const top = y - h.h;
  const { x, w } = h;
  const rise = h.gable ? w * 0.52 : 23;
  const roof = h.gable ? `M${x - 5} ${top + 3}L${x + w / 2} ${top - rise}L${x + w + 5} ${top + 3}z` : `M${x - 6} ${top + 1}L${x + w * 0.2} ${top - rise}H${x + w * 0.8}L${x + w + 6} ${top + 1}z`;
  return (
    <g>
      {h.chimney && (
        <>
          <path d={`M${x + w * 0.7} ${top - 4}v-26h9v26z`} fill="#8d6257" />
          <path d={`M${x + w * 0.7 - 1.500} ${top - 32}h12v4h-12z`} fill="#6f4a42" />
          {winter && <path d={`M${x + w * 0.7 - 2} ${top - 32}q6.500-6 13 0z`} fill="#fff" />}
        </>
      )}
      <path d={`M${x} ${y + 12}V${top}h${w}v${h.h + 12}z`} fill={h.wall} />
      {h.gable && <path d={`M${x} ${top + 1}L${x + w / 2} ${top - rise + 6}L${x + w} ${top + 1}z`} fill={h.wall} />}
      <path d={`M${x + w * 0.74} ${y + 12}V${top}h${w * 0.26}v${h.h + 12}z`} fill="#1b2440" opacity="0.09" />
      {h.gable ? (
        <>
          <path d={`M${x - 6} ${top + 5}L${x + w / 2} ${top - rise - 2}L${x + w + 6} ${top + 5}l-3 4L${x + w / 2} ${top - rise + 7}L${x - 3} ${top + 9}z`} className="wi-roof" />
          <circle cx={x + w / 2} cy={top - rise * 0.32} r="3.600" fill="#5c6b80" stroke="#fff" strokeOpacity="0.7" strokeWidth="1.200" />
        </>
      ) : (
        <>
          <path d={roof} className="wi-roof" />
          <path d={`M${x + w * 0.09} ${top - rise * 0.36}H${x + w * 0.91}M${x + w * 0.15} ${top - rise * 0.68}H${x + w * 0.85}`} stroke="#1b1420" strokeOpacity="0.14" strokeWidth="1.300" />
          <path d={`M${x} ${top + 1}h${w}v3.500h${-w}z`} fill="#1b2440" opacity="0.16" />
        </>
      )}
      <path d={`M${x + w / 2 - 4.500} ${y + 12}v-13a4.500 4.500 0 019 0v13z`} fill="#6b4c43" />
    </g>
  );
}

function Tower({ now }: { now: Date }) {
  const y = r1(mid(1330) + 12);
  const { h, m } = hands(now);
  return (
    <>
      <g className="wi-dim">
        <path d={`M1312 ${y}V438h36V${y}z`} fill="#c1705f" />
        <path d={`M1336 ${y}V438h12V${y}z`} fill="#1b2440" opacity="0.13" />
        <path d={`M1312 ${y}V438h5V${y}zM1343 ${y}V438h5V${y}z`} fill="#ead9c2" />
        <path d="M1326 536v-11a4 4 0 018 0v11zM1326 566v-11a4 4 0 018 0v11z" fill="#4a3a48" />
        <path d="M1306 432h48v7h-48z" fill="#ead9c2" />
        <path d="M1311 414h38v18h-38z" fill="#c1705f" />
        <path d="M1317 432v-8a4 4 0 018 0v8zM1326 432v-8a4 4 0 018 0v8zM1335 432v-8a4 4 0 018 0v8z" fill="#4a3a48" />
        <path d="M1305 414L1330 366l25 48z" className="wi-roof" />
        <path d="M1330 366l25 48h-14z" fill="#1b1420" opacity="0.16" />
        <path d="M1330 367v-19M1324 354h12" stroke="#4a4250" strokeWidth="1.800" strokeLinecap="round" />
        <path d="M1336 351l7 3-7 3z" fill="#4a4250" />
      </g>
      <g transform="translate(1330 465)" className="sc-clock">
        <circle r="16.500" fill="#4a3a48" />
        <circle r="14" className="wi-face" />
        <path d="M0-12.500v3M0 12.500v-3M12.500 0h-3M-12.500 0h3" stroke="#2a3140" strokeWidth="1.300" />
        <path d="M0 0V-7.500" transform={`rotate(${h})`} className="sc-hand" strokeWidth="2.600" />
        <path d="M0 0V-11" transform={`rotate(${m})`} className="sc-hand" strokeWidth="1.700" />
      </g>
    </>
  );
}

/* ---------- things that grow ---------- */
const TREES: [number, number][] = [
  [62, 1.05], [104, 0.74], [418, 0.94], [462, 0.7], [1128, 0.72], [1168, 0.98], [1530, 1.1], [1578, 0.78],
];
function Tree({ x, s, season }: { x: number; s: number; season: Season }) {
  return (
    <g transform={`translate(${x} ${r1(near(x) + 7)}) scale(${s})`} className="wi-dim">
      <ellipse cx="7" cy="2" rx="25" ry="4.500" fill="#14235a" opacity="0.14" />
      {season === 'winter' ? (
        <>
          <path d="M-3-12h6V2h-6z" fill="#7a5a43" />
          <path d="M0-88-17-55h8l-14 24h9L-29-7h58L14-31h9L9-55h8z" className="wi-leaf" />
          <path d="M0-88-17-55h8l-14 24h9L-29-7H0z" fill="#fff" opacity="0.12" />
          <path d="M0-88-17-55q9 6 17-1 8 7 17 1zM-23-31q12 7 23-1 11 8 23 1L14-37q-14 7-28 0zM-29-7q8 4 14-1 7 5 15 0 8 5 15 0 6 5 14 1l-6-9q-23 7-46 0z" fill="#fff" />
        </>
      ) : (
        <>
          <path d="M-3 3q2-18 0-36h6q-2 18 1 36zM0-24l-9-10M1-30l9-9" fill="#7a5a43" stroke="#7a5a43" strokeWidth="2" />
          <path d="M0-86c17 0 26 14 24 27 9 6 8 25-6 28-6 5-12 4-18 1-6 3-12 4-18-1-14-3-15-22-6-28-2-13 7-27 24-27z" className="wi-leaf" />
          <path d="M24-59c9 6 8 25-6 28-6 5-12 4-18 1-6 3-12 4-18-1 20 0 32-9 42-28z" fill="#14235a" opacity="0.13" />
          <path d="M-13-72q5-8 13-8M-19-52q2-6 7-8M4-64q5-3 9 0" fill="none" stroke="#fff" strokeOpacity="0.36" strokeWidth="2.600" strokeLinecap="round" />
        </>
      )}
    </g>
  );
}

/** Something of the season on the near hill. */
function Guests({ season }: { season: Season }) {
  if (season === 'winter')
    return (
      <g transform={`translate(1010 ${r1(near(1010) + 14)})`} className="wi-dim">
        <ellipse cx="4" cy="1" rx="20" ry="4" fill="#14235a" opacity="0.14" />
        <path d="M-15-19l-17-9m5 3-5 2M15-19l17-11m-5 3 5 1" stroke="#7a5a43" strokeWidth="2" strokeLinecap="round" fill="none" />
        <circle cy="-13" r="14.500" fill="#fdfdff" />
        <circle cy="-33" r="10" fill="#fff" />
        <path d="M-10-3a14.500 14.500 0 0024-14 15 15 0 01-24 14z" fill="#b9c9de" opacity="0.6" />
        <path d="M-9-27q9 5 18 0l1 5q-10 5-20 0zM5-24l5 11-5 1-3-11z" fill="#d9534a" />
        <path d="M-12-41h24M-7-41v-11H7v11z" fill="#39455c" stroke="#39455c" strokeWidth="2.600" strokeLinecap="round" />
        <path d="M1-33l11 2-11 2z" fill="#ef8b3a" />
        <g fill="#2f3a4d">
          <circle cx="-3.500" cy="-36" r="1.300" />
          <circle cx="4" cy="-36" r="1.300" />
          <circle cy="-16" r="1.300" />
          <circle cy="-10" r="1.300" />
        </g>
      </g>
    );
  if (season === 'autumn')
    return (
      <g className="wi-dim">
        {([[964, 1], [1002, 0.78], [610, 0.9]] as const).map(([x, s]) => (
          <g key={x} transform={`translate(${x} ${r1(near(x) + 12)}) scale(${s})`}>
            <ellipse cx="4" cy="1" rx="23" ry="4" fill="#14235a" opacity="0.14" />
            <path d="M-18 0a18 18 0 1136 0z" transform="translate(0 0)" fill="#e2b75c" />
            <path d="M-12-1a12 12 0 0124 0M-6-1a6 6 0 0112 0" fill="none" stroke="#b9853a" strokeWidth="1.800" />
            <path d="M8-16a18 18 0 0110 16h-9q3-8-1-16z" fill="#14235a" opacity="0.12" />
          </g>
        ))}
      </g>
    );
  return (
    <g className="wi-dim">
      {([[600, 1, 1], [640, 0.86, -1], [1004, 0.94, 1], [962, 0.78, -1]] as const).map(([x, s, way]) => (
        <g key={x} transform={`translate(${x} ${r1(near(x) + 13)}) scale(${s * way} ${s})`}>
          <ellipse cx="0" cy="1" rx="17" ry="3" fill="#14235a" opacity="0.14" />
          <path d="M-8-7v7M-3-6v6M5-6v6M10-7v7" stroke="#4b4350" strokeWidth="2.400" strokeLinecap="round" />
          <path d="M-14-12a6 6 0 013-9 6 6 0 019-3 7 7 0 0110 0 6 6 0 017 6 6 6 0 01-2 9q-4 4-9 2-6 3-10 0-6 1-8-5z" fill="#fdfaf2" />
          <path d="M14-20q7-3 9 2 1 5-4 7-5 0-6-4z" fill="#4b4350" />
          <path d="M13-20l-3 2" stroke="#4b4350" strokeWidth="2.200" strokeLinecap="round" />
        </g>
      ))}
    </g>
  );
}

const LAMPS = [448, 1108, 1362];
const CLOUDS: [number, number, number, number][] = [
  [250, 160, 1.05, 210], [1300, 196, 0.86, 260], [800, 92, 0.6, 320], [60, 300, 0.55, 380],
];
const CLOUD = 'M-70 14c-14 0-22-9-20-19 2-9 11-13 19-11 3-15 17-23 31-20 10-15 36-15 45 2 15-6 32 3 32 18 13-2 23 6 23 16 0 9-8 14-18 14z';

const FALLING: Keyframe[] = [
  { transform: 'translate(0, 0) rotate(0deg)' },
  { transform: 'translate(calc(SWAY * 1px), 48vh) rotate(150deg)' },
  { transform: 'translate(calc(SWAY * -0.4px), 96vh) rotate(320deg)' },
];
const GLOWING: Keyframe[] = [
  { opacity: 0 },
  { opacity: 1, transform: 'translate(calc(SWAY * 1px), -26px)', offset: 0.45 },
  { opacity: 0.2, transform: 'translate(calc(SWAY * 0.5px), -14px)', offset: 0.7 },
  { opacity: 0 },
];
const RISING: Keyframe[] = [
  { opacity: 0 },
  { opacity: 0.55, transform: 'translate(3px, -6px) scale(1.15)', offset: 0.12 },
  { opacity: 0, transform: 'translate(26px, -52px) scale(2.3)' },
];
/** a train every two and a half minutes */
const PASSING: Keyframe[] = [
  { transform: 'translateX(0)', offset: 0 },
  { transform: 'translateX(calc(var(--u) * 2000))', offset: 0.34 },
  { transform: 'translateX(calc(var(--u) * 2000))', offset: 1 },
];
const BOBBING: Keyframe[] = [
  { transform: 'translate(0, 0) rotate(-1deg)' },
  { transform: 'translate(calc(var(--u) * 26), calc(var(--u) * -20)) rotate(1.2deg)', offset: 0.5 },
  { transform: 'translate(0, 0) rotate(-1deg)' },
];

function Smoke() {
  const box = useLoop('i', RISING);
  return (
    <div ref={box}>
      {HOUSES.filter((h) => h.chimney).map((h, i) =>
        range(3).map((k) => <i key={`${h.x}${k}`} className="sc-smoke" data-sec="7.2" data-late={k * 2.4 + i} style={placed(h.x + h.w * 0.7 + 5, foot(h) - h.h - 40, 12, 12)} />),
      )}
    </div>
  );
}

/** Snow, petals, leaves or fireflies. */
export function Fall({ kind, many = 1 }: { kind: NonNullable<Sky['falling']>; many?: number }) {
  const bits = useMemo(() => {
    const r = scatter(kind.length * 97);
    return range(Math.round((kind === 'snow' ? 46 : 15) * many)).map((i) => {
      const close = r();
      return {
        i,
        sway: Math.round(r() * 90 - 30),
        sec: (kind === 'fireflies' ? 12 : kind === 'snow' ? 15 : 19) - close * 7,
        late: r() * 22,
        style: { left: `${r1(r() * 104 - 2)}%`, top: kind === 'fireflies' ? `${r1(46 + r() * 32)}%` : undefined, ['--s' as string]: (0.5 + close * 0.8).toFixed(2) } as CSSProperties,
      };
    });
  }, [kind, many]);
  const box = useLoop('i', kind === 'fireflies' ? GLOWING : FALLING, kind);
  return (
    <div className={`sc-fall is-${kind}`} ref={box}>
      {bits.map((b) => (
        <i key={b.i} style={b.style} data-sway={b.sway} data-sec={b.sec.toFixed(1)} data-late={b.late.toFixed(1)} />
      ))}
    </div>
  );
}

function Train() {
  const box = useLoop('.wi-train', PASSING);
  return (
    <div ref={box}>
      <svg className="wi-train" data-sec="150" data-late="4" viewBox="0 0 210 26" style={placed(-150, RAIL - 12, 210, 26)}>
        {[0, 50, 100].map((x) => (
          <g key={x}>
            <path d={`M${x + 1} 4h46v17h-46z`} fill="#d9534a" />
            <path d={`M${x + 1} 4h46v3h-46z`} fill="#f6e9d8" />
            <path d={`M${x + 5} 9h8v6h-8zM${x + 15} 9h8v6h-8zM${x + 25} 9h8v6h-8zM${x + 35} 9h8v6h-8z`} className="wi-carriage" />
            <path d={`M${x + 47} 16h4v2h-4z`} fill="#3a4150" />
          </g>
        ))}
        <path d="M151 4h38q17 2 19 17h-57z" fill="#d9534a" />
        <path d="M151 4h38q3 .3 5 1.200v1.800h-43z" fill="#f6e9d8" />
        <path d="M155 9h8v6h-8zM165 9h8v6h-8zM190 9h8q4 3 5 6h-13z" className="wi-carriage" />
        <path d="M0 21h208v2H0z" fill="#3a4150" />
      </svg>
    </div>
  );
}

const STARS = (() => {
  const r = scatter(11);
  return range(110).map((i) => ({ i, x: r1(r() * 1600), y: r1(r() ** 1.3 * 440), r: r1(0.6 + r() * 1.5), at: r() < 0.7 ? 0 : r() < 0.5 ? 1 : 2 }));
})();

const Back = memo(function Back({ now, sky, lit }: View) {
  const { hour, season } = sky;
  const at = { x: 120 + sky.way * 1360, y: 430 - Math.sin(Math.PI * sky.way) * 330 };
  const evening = hour === 'night' || hour === 'dusk';
  const burning = evening ? Math.min(WINDOWS.length, 4 + lit) : 0;
  const balloon = useLoop('.wi-balloon', BOBBING, !evening);
  const firs = useMemo(() => {
    const r = scatter(41);
    let d = '';
    for (let x = 4; x < 1600; x += 9 + r() * 13) if (Math.sin(x / 75) + r() > 0.35) d += `M${r1(x)} ${r1(far(x) + 5)}l3-${r1(11 + r() * 9)} 3 0 3 ${r1(11 + r() * 9)}z`;
    return d;
  }, []);
  const tufts = useMemo(() => {
    const r = scatter(77);
    return range(64).map(() => { const x = r() * 1600; const y = near(x) + 12 + r() * 36; return `M${r1(x)} ${r1(y)}q-1-6-4-9m4 9q0-7 1-11m-1 11q2-5 5-8`; }).join('');
  }, []);
  const blooms = useMemo(() => {
    const r = scatter(31);
    return range(46).map((i) => { const x = r() * 1600; return { x: r1(x), y: r1(near(x) + 10 + r() * 40), c: ['#fff', '#ffe27a', '#f6a5b8'][i % 3] }; });
  }, []);
  return (
    <>
      {hour === 'night' &&
        [0, 1, 2].map((k) => (
          <svg key={k} {...PICTURE} className={k ? 'sc-view wi-blink' : 'sc-view'} style={k ? { animationDelay: `${-k * 2.7}s` } : undefined}>
            {STARS.filter((s) => s.at === k).map((s) => <circle key={s.i} cx={s.x} cy={s.y} r={s.r} fill="#fff" opacity="0.85" />)}
          </svg>
        ))}
      <svg {...PICTURE}>
        <defs>
          <radialGradient id="wi-sun">
            <stop offset="0" className="wi-sun-0" />
            <stop offset="0.24" className="wi-sun-1" />
            <stop offset="1" className="wi-sun-2" />
          </radialGradient>
          <linearGradient id="wi-haze" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity="0" />
            <stop offset="1" stopColor="#fff" />
          </linearGradient>
          {['far', 'mid', 'near'].map((k) => (
            <linearGradient key={k} id={`wi-${k}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" className={`wi-${k}-0`} />
              <stop offset="0.36" className={`wi-${k}-1`} />
            </linearGradient>
          ))}
        </defs>
        <g transform={`translate(${r1(at.x)} ${r1(at.y)})`}>
          {hour === 'night' ? (
            <>
              <circle r="150" fill="url(#wi-sun)" opacity="0.32" />
              <circle r="33" fill="#fff" opacity="0.07" />
              <path d={moonPath(33, sky.moon)} fill="#fdf6dc" />
              <path d="M-11-9a5 5 0 109 2 6 6 0 01-9-2zM7 6a4 4 0 107 3 5 5 0 01-7-3zM-6 15a3 3 0 105 2 4 4 0 01-5-2z" fill="#d9cda3" opacity="0.5" />
            </>
          ) : (
            <>
              <circle r="215" fill="url(#wi-sun)" />
              <circle r="38" className="wi-disc" />
            </>
          )}
        </g>
        <g className="wi-peak is-back">
          <path d={BACK.d} />
          <path d={BACK.shade} className="wi-peak-shade" />
          <path d={BACK.caps} className="wi-peak-cap" />
        </g>
        <g className="wi-peak">
          <path d={FRONT.d} />
          <path d={FRONT.shade} className="wi-peak-shade" />
        </g>
        <path d="M0 380H1600V620H0z" fill="url(#wi-haze)" className="wi-haze" />
      </svg>
      {CLOUDS.map(([x, y, s, sec]) => (
        <svg key={x} className="sc-cloud" viewBox="-94 -40 188 56" style={{ ...placed(x, y, 188 * s, 56 * s), animationDuration: `${sec}s` }}>
          <path d={CLOUD} />
          <path d="M-89 0c7 7 18 7 26 3 6 6 20 7 28 1 11 5 26 4 35-2 10 5 22 4 29-2 9 4 20 2 28-1 2 8-5 15-15 15H-70c-11 0-17-6-19-14z" fill="#3c5c93" opacity="0.12" />
        </svg>
      ))}
      {!evening && (
        <div ref={balloon}>
          <svg className="wi-balloon" data-sec="38" data-late="9" viewBox="-40 -52 80 118" style={placed(1208, 330, 62, 91)}>
            <path d="M-9 34L-5 52M9 34L5 52" stroke="#6b4c43" strokeWidth="1.400" />
            <path d="M0-50c22 0 36 16 36 36 0 22-20 36-27 50H-9C-16 22-36 8-36-14-36-34-22-50 0-50z" fill="#d9534a" />
            <path d="M0-50c10 0 17 16 17 36 0 22-9 36-12 50H-5C-8 22-17 8-17-14-17-34-10-50 0-50z" fill="#f6e9d8" />
            <path d="M0-50c4 0 6 16 6 36 0 22-3 36-4 50h-4c-1-14-4-28-4-50 0-20 2-36 6-36z" fill="#4f86bd" />
            <path d="M22-42c10 7 14 17 14 28 0 22-20 36-27 50H4C14 20 30 6 28-20z" fill="#14235a" opacity="0.13" />
            <path d="M-6 52H6l-1 10h-10z" fill="#a9764a" />
          </svg>
        </div>
      )}
      <svg {...PICTURE}>
        <path d={land(far)} fill="url(#wi-far)" className="wi-hill" />
        <path d={firs} className="wi-firs" />
        <g className="wi-dim">
          <path d={`M0 ${RAIL}H1600v3H0z`} fill="#8a7f78" opacity="0.75" />
          <path d={`M548 ${RAIL + 1}h504v11h-504z`} fill="#d8c7ae" />
          <path d={`M548 ${RAIL + 1}h504v3h-504z`} fill="#f3e6cf" />
          {range(9).map((i) => (
            <g key={i}>
              <path d={`M${556 + i * 56} ${RAIL + 12}h12v70h-12z`} fill="#d8c7ae" />
              <path d={`M${564 + i * 56} ${RAIL + 12}h4v70h-4z`} fill="#1b2440" opacity="0.14" />
              {i < 8 && <path d={`M${568 + i * 56} ${RAIL + 34}v-22h44v22a22 22 0 00-44 0z`} fill="#d8c7ae" />}
            </g>
          ))}
        </g>
      </svg>
      <Train />
      <svg {...PICTURE}>
        <path d={land(mid)} fill="url(#wi-mid)" className="wi-hill" />
        <g className="wi-field">
          {range(6).map((i) => <path key={i} d={trace((x) => mid(x) + 13 + i * 9, 32 + i * 18, 432 - i * 10, 20)} />)}
          {range(6).map((i) => <path key={`b${i}`} d={trace((x) => mid(x) + 16 + i * 10, 1080 - i * 14, 1580, 20)} />)}
        </g>
        <path d="M806 590C826 601 868 606 862 617 855 630 772 628 764 645 756 664 852 668 846 688 841 706 790 712 770 730H900C930 706 944 686 926 670 904 651 826 652 836 641 846 630 906 628 900 612 895 600 846 598 826 590z" className="wi-river-bank" />
        <path d="M808 590C830 602 874 606 868 617 860 631 780 629 772 645 765 662 860 667 854 688 848 706 800 712 782 730H888C916 706 930 686 912 671 890 653 816 653 826 641 836 628 898 627 892 613 887 602 840 598 822 590z" className="wi-river" />
        <path d="M846 610q14 1 18 5M800 640q-14 4-10 9M838 662q30 6 40 14M866 690q16-2 26-8M826 716h34M852 703h24" fill="none" stroke="#fff" strokeOpacity="0.55" strokeWidth="1.700" strokeLinecap="round" />
        <g className="wi-dim">
          {HOUSES.map((h) => <HouseArt key={h.x} h={h} winter={season === 'winter'} />)}
        </g>
        {WINDOWS.map((w, i) => (
          <g key={i} className={i < burning ? 'wi-win is-lit' : 'wi-win'}>
            <rect x={w.x} y={w.y} width="9" height="11" />
            <path d={`M${w.x + 4.500} ${w.y}v11M${w.x} ${w.y + 5}h9M${w.x - 0.700} ${w.y - 0.700}h10.400v12.400h-10.400z`} />
          </g>
        ))}
        <Tower now={now} />
        {LAMPS.map((x) => (
          <g key={x} transform={`translate(${x} ${r1(mid(x) + 24)})`} className={evening ? 'wi-lamp is-on' : 'wi-lamp'}>
            {evening && <circle cy="-36" r="26" fill="url(#wi-sun)" opacity="0.55" />}
            <path d="M0 0V-32M-3 0h6" stroke="#39455c" strokeWidth="2" strokeLinecap="round" />
            <path d="M-4-32h8l-1.500-9h-5z" className="wi-lamp-glass" />
            <path d="M-5.500-41h11L0-45z" fill="#39455c" />
          </g>
        ))}
        <path d={land(near)} fill="url(#wi-near)" className="wi-hill" />
        <path d="M1212 664C1130 684 1086 690 1090 706 1094 720 1130 726 1150 760H1236C1190 726 1150 714 1160 702 1170 690 1210 686 1252 668z" className="wi-path" />
        <path d={tufts} className="wi-tuft" />
        {season === 'spring' && blooms.map((b, i) => <circle key={i} cx={b.x} cy={b.y} r="2.600" fill={b.c} className="wi-dim" />)}
        <g className="wi-fence wi-dim">
          {range(10).map((i) => { const x = 216 + i * 20; const y = near(x) + 14; return <path key={i} d={`M${x} ${r1(y)}v-17M${x} ${r1(y - 13)}L${x + 20} ${r1(near(x + 20) + 1)}M${x} ${r1(y - 6)}L${x + 20} ${r1(near(x + 20) + 8)}`} />; })}
        </g>
        {TREES.map(([x, s]) => <Tree key={x} x={x} s={s} season={season} />)}
        <Guests season={season} />
      </svg>
      {(season === 'winter' || season === 'autumn') && <Smoke />}
      {sky.falling && <Fall kind={sky.falling} />}
      <div className="wi-frame" />
    </>
  );
});

/* ---------- on the sill ---------- */
/** How the plant has grown: a leaf pair for every few days in a row, then flowers. */
function Plant() {
  const streak = useStreak();
  const pairs = streak < 2 ? 1 : streak < 4 ? 2 : streak < 7 ? 3 : 4;
  const top = -58 - pairs * 21;
  const flowers = streak >= 30 ? 3 : streak >= 14 ? 2 : streak >= 7 ? 1 : 0;
  const leaf = 'M0 0C6-14 24-20 38-14 32 1 15 8 0 0z';
  const stem = `M0-50Q${pairs % 2 ? 4 : -4} ${(top - 50) / 2} 0 ${top}`;
  return (
    <div className="rv-days wi-plant" data-prop role="img" aria-label={streak > 1 ? `连续 ${streak} 天` : '刚种下'} title={streakSays(streak)}>
      <svg className="wi-sway" viewBox="-50 -172 100 174">
        <path d={stem} fill="none" stroke="#3a4150" strokeWidth="6" strokeLinecap="round" />
        <path d={stem} fill="none" stroke="#5c9e62" strokeWidth="2.600" strokeLinecap="round" />
        {range(pairs).map((i) => {
          const y = -66 - i * 21;
          const s = 1 - i * 0.13;
          return (
            <g key={i} fill={i % 2 ? '#7dbb72' : '#64a866'} stroke="#3a4150" strokeWidth="2.200" strokeLinejoin="round">
              {[`translate(0 ${y}) scale(${s})`, `translate(0 ${y - 6}) scale(${-s} ${s})`].map((t) => (
                <g key={t} transform={t}>
                  <path d={leaf} />
                  <path d="M3-1Q18-7 32-12" fill="none" stroke="#fff" strokeOpacity="0.5" strokeWidth="1.600" />
                </g>
              ))}
            </g>
          );
        })}
        {range(flowers).map((i) => (
          <g key={i} transform={`translate(${[0, 27, -26][i]} ${top - 4 + [0, 26, 38][i]}) scale(${[1, 0.72, 0.72][i]})`} stroke="#3a4150" strokeWidth="2.200">
            {[0, 72, 144, 216, 288].map((a) => <ellipse key={a} cx="0" cy="-10" rx="7" ry="9.500" transform={`rotate(${a})`} fill="#f7b7c3" />)}
            <circle r="5.500" fill="#f4cf5a" />
          </g>
        ))}
        {!flowers && <path d={leaf} transform={`translate(0 ${top + 2}) rotate(-52) scale(.62)`} fill="#8cc97c" stroke="#3a4150" strokeWidth="3" strokeLinejoin="round" />}
      </svg>
      <svg viewBox="-50 -172 100 174">
        <path d="M-27-46h54l-6 44a4 4 0 01-4 3h-34a4 4 0 01-4-3z" fill="#e9eef4" stroke="#3a4150" strokeWidth="2.500" strokeLinejoin="round" />
        <path d="M14-44h12l-6 42a4 4 0 01-4 3H9z" fill="#3a4a6b" opacity="0.14" />
        <path d="M-31-56h62v12h-62z" fill="#fdfcf9" stroke="#3a4150" strokeWidth="2.500" strokeLinejoin="round" />
        <path d="M-24-26q6-6 12 0t12 0 12 0 12 0M-22-16q5.500-5 11 0t11 0 11 0 11 0" fill="none" stroke="#6b93c4" strokeWidth="2.600" strokeLinecap="round" />
      </svg>
    </div>
  );
}

const SPINES = ['#3f6ea8', '#c4553f', '#d9a02c', '#2f7d6b', '#7a5a8c', '#51606f'];
/** The documents the cards are from, in a pile; the one of the card on top has its bookmark out. */
function Books() {
  const docs = useDocs();
  return (
    <div className="rv-docs wi-books" data-prop aria-hidden="true">
      {docs.map((d, i) => (
        <span key={d.title} className={d.here ? 'is-here' : ''} style={{ ['--c' as string]: SPINES[d.dye], ['--w' as string]: 172 + ((d.dye * 17 + i * 11) % 38), ['--x' as string]: (d.dye * 5 + i * 7) % 17 }}>
          <b>{d.title}</b>
        </span>
      ))}
    </div>
  );
}

/** The card box: one compartment for each of the next seven days, one for later. */
function Box() {
  const week = useWeek();
  return (
    <div className="rv-week wi-box" data-prop role="group" aria-label="接下来七天">
      <span className="wi-box-back" aria-hidden="true" />
      {week.map((s, i) => (
        <div key={i} className="wi-slot" data-slot={i + 1}>
          <span className="wi-slot-cards" data-land aria-hidden="true">
            {range(Math.min(9, s.n)).map((k) => (
              <i key={`${k}:${k === Math.min(9, s.n) - 1 ? s.more : 0}`} style={{ ['--k' as string]: k }} className={s.more && k === Math.min(9, s.n) - 1 ? 'is-new' : ''} />
            ))}
          </span>
          <span className="wi-slot-label">
            <small>{s.name}</small>
            <b>{s.n || ''}</b>
          </span>
        </div>
      ))}
    </div>
  );
}

function Desk() {
  return (
    <>
      <div className="wi-sill rv-floor" />
      <div className="rv-props">
        <Books />
        <Plant />
        <Box />
      </div>
    </>
  );
}

/* ---------- the line, the clip and the birds ---------- */
const LOOKS = [
  { back: '#8b7766', front: '#e9663f', cap: '#8b7766' }, // robin
  { back: '#5b8fcb', front: '#f3d257', cap: '#3f74b5' }, // blue tit
  { back: '#a9805a', front: '#eadfce', cap: '#8a5f3e' }, // sparrow
  { back: '#8b7766', front: '#e9663f', cap: '#8b7766' },
  { back: '#7da565', front: '#e4e39a', cap: '#5f8b4d' }, // greenfinch
];
const RISE = 60; // how much higher the line hangs at the edges of the window
const KNOT = -15; // where it passes through the clip, above the card
interface Perch {
  x: number;
  y: number;
}
/** Height of the line at a distance from the middle. */
function lineAt(x: number, wide: number): number {
  const t = 1 - Math.min(1, Math.abs(x) / (wide / 2));
  const [a, b] = [KNOT - RISE, KNOT];
  return (1 - t) ** 2 * a + 2 * t * (1 - t) * ((a + b) / 2 + 9) + t * t * b;
}
/** Places to sit: beside the cards, taking turns left and right; then above the card's left half
 *  (the pet has the right one). */
function perches(wide: number, half: number): Perch[] {
  const out: Perch[] = [];
  const put = (x: number) => out.push({ x, y: lineAt(x, wide) });
  for (let d = half + 40, i = 0; d < wide / 2 - 34; d += 39, i += 1) {
    put(-d - ((i * 7) % 5));
    put(d + ((i * 11) % 6));
  }
  for (let x = -half + 34; x < -56; x += 41) put(x);
  return out;
}

function Bird({ i, at, fresh, party }: { i: number; at: Perch; fresh: boolean; party: boolean }) {
  const look = LOOKS[(i * 3 + (i >> 2)) % LOOKS.length];
  const [away, setAway] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const toLeft = at.x > 0 !== (i % 5 === 3); // most of them look at the cards
  return (
    <span
      className={`rv-mark rv-bird${fresh ? ' is-fresh' : ''}${away ? ' is-away' : ''}${party ? ' is-party' : ''}`}
      style={{ left: `calc(50% + ${at.x.toFixed(1)}px)`, top: at.y, ['--late' as string]: `${(i * 137) % 9}s`, ['--turn' as string]: `${i * 45}ms`, ['--from' as string]: at.x > 0 ? '1' : '-1' }}
      onClick={() => {
        if (away) return;
        setAway(true);
        timer.current = window.setTimeout(() => setAway(false), 2600);
      }}
    >
      <svg viewBox="0 0 40 36" width="36" height="32.400" style={toLeft ? undefined : { scale: '-1 1' }}>
        <g stroke="#3a4150" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
          <path d="M17 29v6M23 29v6" fill="none" />
          <path d="M29 20l10-3-3 7-8 3z" fill={look.cap} />
          <path d="M5 15C5 7 11 3 17 4c6 .6 9 5 12 9 4 5 3 12-3 15-6 3.500-15 3-18.500-2C5 23 5 19 5 15z" fill={look.back} />
          <path d="M5.500 15.500C6 11 9 10 12 12c5 3 9 8 7 17-5 1-9.500 0-11.500-3-1.800-3-2.200-7-2-10.500z" fill={look.front} stroke="none" />
          <path d="M5 15C5 7 11 3 17 4c6 .6 9 5 12 9 4 5 3 12-3 15-6 3.500-15 3-18.500-2C5 23 5 19 5 15z" fill="none" />
          <path d="M5.200 12.500L.8 14.200l4.400 2z" fill="#f0b429" />
          <circle cx="11" cy="10.500" r="1.500" fill="#3a4150" stroke="none" className="rv-bird-eye" />
          <path d="M9 11q2 1.600 4 0" fill="none" strokeWidth="1.600" className="rv-bird-asleep" />
          <path d="M18 15c6-2 11 1 12 5-3 4-9 5-13 1z" fill={look.cap} className="rv-bird-wing" />
          <path d="M20 18q4-1 7 1" fill="none" stroke="#fff" strokeOpacity="0.5" strokeWidth="1.300" className="rv-bird-wing" />
        </g>
      </svg>
    </span>
  );
}

/** The line the cards hang on, by one clip, and the birds on it. */
function Hold() {
  const { done, party } = usePlay();
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(() => window.innerWidth);
  const [half, setHalf] = useState(310); // half a card
  useEffect(() => {
    const stage = box.current?.closest<HTMLElement>('.rv-stage');
    if (!stage) return;
    const ro = new ResizeObserver(() => {
      setWide(stage.clientWidth);
      setHalf(Math.round((box.current?.parentElement?.offsetWidth ?? 620) / 2));
    });
    ro.observe(stage);
    return () => ro.disconnect();
  }, []);
  const places = useMemo(() => perches(wide, half), [wide, half]);
  const n = Math.min(done, places.length);
  const from = useFresh(n);
  const [a, b] = [KNOT - RISE, KNOT];
  const c = (a + b) / 2 + 9;
  const line = `M${-wide / 2} ${a}Q${-wide / 4} ${c} 0 ${b}Q${wide / 4} ${c} ${wide / 2} ${a}`;
  return (
    <div className="rv-wire" ref={box} style={{ width: wide }} aria-hidden="true">
      <svg className="rv-string" width={wide} height={RISE + 40} viewBox={`${-wide / 2} ${a - 10} ${wide} ${RISE + 40}`}>
        <path d={line} />
        <path d={line} className="rv-string-twist" />
        {[-1, 1].map((s) => (
          <g key={s} transform={`translate(${s * (wide / 2 - 12)} ${a + 1})`}>
            <circle r="6.500" fill="#b98a3e" stroke="#3a4150" strokeWidth="2" />
            <circle r="2" cx="-1" cy="-1.500" fill="#fff" opacity="0.6" />
          </g>
        ))}
      </svg>
      {places.slice(0, n).map((p, i) => (
        <Bird key={i} i={i} at={p} fresh={!party && i >= from} party={party} />
      ))}
      <svg className="rv-clip" viewBox="0 0 52 44" width="52" height="44">
        <g stroke="#3a4150" strokeWidth="2.400" strokeLinejoin="round" strokeLinecap="round">
          <path d="M17 24C12 12 15 4 26 4s14 8 9 20" fill="none" strokeWidth="5.500" />
          <path d="M17 24C12 12 15 4 26 4s14 8 9 20" fill="none" stroke="#c9d1dc" strokeWidth="1.900" />
          <path d="M9 23h34l4 17H5z" fill="#4a5568" />
          <path d="M12 28h28" stroke="#8c97a8" strokeWidth="2" />
        </g>
      </svg>
    </div>
  );
}

export const WINDOW: World = {
  id: 'window',
  hours: true,
  Back,
  Hold,
  Desk,
  flight: {
    ms: 640,
    path: (dx, dy) => [
      { transform: 'none' },
      { transform: `translate(${dx * 0.42}px, ${dy * 0.12 - 26}px) rotate(7deg)`, offset: 0.4 },
      { transform: `translate(${dx}px, ${dy - 74}px) rotate(-4deg)`, offset: 0.8 },
      { transform: `translate(${dx}px, ${dy}px)` },
    ],
    sheet: (small) => [{ transform: 'none' }, { transform: 'scale(0.5)', offset: 0.4 }, { transform: `scale(${small * 1.25})`, offset: 0.8 }, { transform: `scale(${small})` }],
  },
};
