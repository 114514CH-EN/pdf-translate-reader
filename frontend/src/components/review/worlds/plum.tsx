/**
 * 水墨宣纸: a plum branch over misty hills, and an old way of counting the winter — the blossoms
 * are drawn in outline first, and one of them is painted red for everything that is done. The
 * card is a hanging scroll, the week is written on bamboo slips, the documents are thread-bound
 * books, and a bamboo grows by one joint a day.
 */
import { memo, type CSSProperties } from 'react';
import { land, PICTURE, placed, r1, range, scatter, streakSays, trace, useDocs, useFresh, useLoop, usePlay, useStreak, useWeek, type World } from './kit';
import './plum.css';

type P = [number, number];
/** The limbs: where they go, how thick they are at the root and at the tip. */
const LIMBS: { at: P[]; from: number; to: number }[] = [
  { at: [[1640, 40], [1530, 118], [1436, 104], [1348, 188], [1262, 204], [1196, 296], [1160, 392]], from: 40, to: 4 },
  { at: [[1436, 104], [1412, 214], [1444, 306], [1386, 404], [1408, 486], [1352, 578]], from: 19, to: 3 },
  { at: [[1348, 188], [1296, 122], [1214, 126], [1146, 84]], from: 12, to: 3 },
  { at: [[1530, 118], [1552, 238], [1508, 338], [1546, 440], [1506, 540]], from: 17, to: 3 },
  { at: [[-40, 700], [62, 612], [92, 520], [176, 468], [198, 384], [286, 346], [318, 262], [402, 238], [452, 172]], from: 38, to: 4 },
  { at: [[176, 468], [266, 500], [340, 466], [436, 494]], from: 15, to: 3 },
  { at: [[92, 520], [48, 428], [66, 360]], from: 14, to: 3 },
  { at: [[198, 384], [172, 318], [214, 262]], from: 9, to: 2.5 },
  { at: [[62, 612], [168, 622], [246, 588], [318, 604]], from: 12, to: 3 },
];

const along = (at: P[], t: number): { x: number; y: number; a: number } => {
  const l = at.slice(1).map(([x, y], i) => Math.hypot(x - at[i][0], y - at[i][1]));
  let d = t * l.reduce((n, v) => n + v, 0);
  let i = 0;
  while (i < l.length - 1 && d > l[i]) d -= l[i++];
  const [[ax, ay], [bx, by]] = [at[i], at[i + 1]];
  const k = d / l[i];
  return { x: ax + (bx - ax) * k, y: ay + (by - ay) * k, a: Math.atan2(by - ay, bx - ax) };
};

/** One limb as the brush leaves it: thick and thin, a knot where it turns, dry on one side. */
const WOOD = (() => {
  const r = scatter(19);
  return LIMBS.map(({ at, from, to }) => {
    const n = 34;
    const left: P[] = [];
    const right: P[] = [];
    const dry: string[] = [];
    for (let i = 0; i <= n; i += 1) {
      const t = i / n;
      const { x, y, a } = along(at, t);
      const w = (from + (to - from) * t ** 0.72) * (0.8 + r() * 0.44);
      const [nx, ny] = [-Math.sin(a), Math.cos(a)];
      left.push([r1(x + (nx * w) / 2 + r() * 2 - 1), r1(y + (ny * w) / 2 + r() * 2 - 1)]);
      right.unshift([r1(x - (nx * w) / 2 + r() * 2 - 1), r1(y - (ny * w) / 2 + r() * 2 - 1)]);
      // (where the brush ran dry the paper shows through, along the lit side and in streaks)
      for (let k = 0; w > 8 && k < w / 5; k += 1) {
        const off = (r() * 0.62 - 0.5) * w * 0.86;
        const len = 5 + r() * 15;
        if (r() < 0.62) dry.push(`M${r1(x + nx * off)} ${r1(y + ny * off)}l${r1(Math.cos(a) * len)} ${r1(Math.sin(a) * len)}`);
      }
    }
    return { body: `M${[...left, ...right].map((p) => p.join(' ')).join('L')}z`, dry: dry.join('') };
  });
})();

/** Thin wood of last year, with buds that wait. */
const TWIGS = (() => {
  const r = scatter(31);
  let wood = '';
  const buds: { x: number; y: number; s: number; a: number }[] = [];
  LIMBS.forEach(({ at, from }, k) => {
    const n = from > 30 ? 15 : from > 13 ? 8 : 5;
    range(n).forEach((i) => {
      const { x, y, a } = along(at, 0.1 + ((i + 0.3 + r() * 0.4) / n) * 0.88);
      const side = (i + k) % 2 ? 1 : -1;
      const b = a + side * (0.55 + r() * 0.75);
      const len = 26 + r() * (from > 30 ? 74 : 46);
      const c = b - side * (0.2 + r() * 0.5);
      const mid: P = [x + Math.cos(b) * len * 0.5, y + Math.sin(b) * len * 0.5];
      const end: P = [mid[0] + Math.cos(c) * len * 0.5, mid[1] + Math.sin(c) * len * 0.5];
      const [nx, ny] = [-Math.sin(b), Math.cos(b)];
      wood += `M${r1(x + nx * 2.6)} ${r1(y + ny * 2.6)}L${r1(mid[0] + nx * 1.2)} ${r1(mid[1] + ny * 1.2)}L${end.map(r1).join(' ')}L${r1(mid[0] - nx * 1.2)} ${r1(mid[1] - ny * 1.2)}L${r1(x - nx * 2.6)} ${r1(y - ny * 2.6)}z`;
      buds.push({ x: r1(end[0]), y: r1(end[1]), s: 0.7 + r() * 0.5, a: (c * 180) / Math.PI });
      if (len > 52) buds.push({ x: r1(mid[0] + nx * 5), y: r1(mid[1] + ny * 5), s: 0.6 + r() * 0.4, a: (b * 180) / Math.PI + 60 });
    });
  });
  return { wood, buds: buds.filter((b) => b.x < 480 || b.x > 1124) };
})();

/** Where the blossoms sit: beside the limbs, never where the cards are. */
const SPOTS = (() => {
  const r = scatter(7);
  const all = LIMBS.flatMap(({ at }, k) => {
    const long = at.slice(1).reduce((n, [x, y], i) => n + Math.hypot(x - at[i][0], y - at[i][1]), 0);
    const n = Math.floor(long / 58);
    return range(n).map((i) => {
      const { x, y, a } = along(at, 0.2 + ((i + 0.5) / n) * 0.82 > 1 ? 1 : 0.2 + ((i + 0.5) / n) * 0.82);
      const side = (i + k) % 2 ? 1 : -1;
      const far = i === n - 1 ? 3 : 17 + r() * 16;
      return { x: r1(x - Math.sin(a) * far * side), y: r1(y + Math.cos(a) * far * side), root: [r1(x), r1(y)] as P, s: r1((0.82 + r() * 0.5) * 100) / 100, turn: Math.round(r() * 72), side: x > 800 ? 1 : 0 };
    });
  }).filter((s) => (s.x < 474 || s.x > 1132) && s.y > 74 && s.x > 26 && s.x < 1574);
  const kept: typeof all = [];
  for (const s of all) if (!kept.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < 33)) kept.push(s);
  // one here, one there, in no order that shows
  const [a, b] = [0, 1].map((side) => kept.filter((s) => s.side === side).sort((p, q) => ((p.x * 7 + p.y * 13) % 101) - ((q.x * 7 + q.y * 13) % 101)));
  return range(Math.max(a.length, b.length)).flatMap((i) => [b[i], a[i]].filter(Boolean));
})();

const PETAL = 'M0-1.500C-7.500-4-9.500-12-4.500-16.500-2-18.500 2.500-18.500 5-16.200 9.500-11.500 7-4 0-1.500z';
const Outline = memo(function Outline({ n }: { n: number }) {
  return (
    <g className="pm-outline">
      {SPOTS.slice(0, n).map((s, i) => (
        <g key={i} transform={`translate(${s.x} ${s.y}) rotate(${s.turn}) scale(${s.s})`}>
          {range(5).map((k) => <path key={k} d={PETAL} transform={`rotate(${k * 72})`} />)}
          <circle r="2.200" />
        </g>
      ))}
    </g>
  );
});

function Bloom() {
  return (
    <svg viewBox="-20 -20 40 40">
      {range(5).map((k) => <path key={k} d={PETAL} transform={`rotate(${k * 72})`} fill={`url(#pm-red${k % 3})`} />)}
      <path d={range(9).map((k) => { const a = k * 0.7; const l = 7.5 + (k % 3) * 1.8; return `M0 0L${r1(Math.cos(a) * l)} ${r1(Math.sin(a) * l)}`; }).join('')} stroke="#2a1512" strokeWidth=".8" />
      {range(9).map((k) => { const a = k * 0.7; const l = 8 + (k % 3) * 1.8; return <circle key={k} cx={r1(Math.cos(a) * l)} cy={r1(Math.sin(a) * l)} r="1.150" fill="#2a1512" />; })}
      <circle r="1.900" fill="#f2d9a0" />
    </svg>
  );
}

const Blooms = memo(function Blooms({ done, party }: { done: number; party: boolean }) {
  const n = Math.min(done, SPOTS.length);
  const fresh = useFresh(n);
  return (
    <>
      <svg width="0" height="0" className="pm-defs">
        <defs>
          {[['#d8452c', '#a92414'], ['#c93a24', '#96200f'], ['#e05a3e', '#b52d19']].map(([a, b], i) => (
            <radialGradient key={i} id={`pm-red${i}`} gradientUnits="userSpaceOnUse" cx="0" cy="-10" r="11">
              <stop offset="0" stopColor={a} stopOpacity=".78" />
              <stop offset=".72" stopColor={a} />
              <stop offset="1" stopColor={b} />
            </radialGradient>
          ))}
        </defs>
      </svg>
      {SPOTS.slice(0, n).map((s, i) => (
        <div key={i} className={`rv-mark pm-bloom${i >= fresh ? ' is-fresh' : ''}${party ? ' is-party' : ''}`} style={{ ...placed(s.x, s.y, 40 * s.s, 40 * s.s), rotate: `${s.turn}deg`, ['--turn' as string]: `${(i % 12) * 90}ms` } as CSSProperties}>
          <Bloom />
        </div>
      ))}
    </>
  );
});

/* ---------- hills in the mist ---------- */
const ridge = (seed: number, base: number, high: number, humps: [number, number, number][]) => {
  const r = scatter(seed);
  const ph = range(4).map(() => r() * 9);
  return (x: number) => {
    let h = 0;
    for (const [m, w, k] of humps) h += (k * high * Math.exp(-(((x - m) / w) ** 2))) ** 3;
    return base - Math.cbrt(h) - 7 * Math.sin(x / 47 + ph[0]) - 4 * Math.sin(x / 19 + ph[1]) - 2 * Math.sin(x / 8 + ph[2]);
  };
};
const HILLS = [
  { f: ridge(3, 560, 250, [[620, 150, 0.8], [860, 130, 1], [1090, 160, 0.66], [260, 190, 0.52], [1420, 210, 0.6]]), o: 0.2, h: 0.42 },
  { f: ridge(5, 630, 210, [[420, 140, 0.8], [1010, 120, 0.72], [1270, 130, 0.94], [80, 160, 0.7], [1560, 120, 0.6]]), o: 0.34, h: 0.5 },
  { f: ridge(9, 706, 170, [[180, 170, 0.92], [560, 130, 0.36], [1140, 110, 0.4], [1470, 190, 1]]), o: 0.52, h: 0.62 },
];
const FLY: Keyframe[] = [{ transform: 'translate(0, 0)' }, { transform: 'translate(calc(var(--u) * 1250), calc(var(--u) * -90))' }];
const ROW: Keyframe[] = [{ transform: 'translate(0, 0)' }, { transform: 'translate(calc(var(--u) * -70), calc(var(--u) * 2))' }, { transform: 'translate(0, 0)' }];
const FALL: Keyframe[] = [
  { transform: 'translate(0, 0) rotate(0deg)', opacity: 0 },
  { transform: 'translate(calc(SWAY * 1px), 12vh) rotate(120deg)', opacity: 1, offset: 0.12 },
  { transform: 'translate(calc(SWAY * -1.500px), 50vh) rotate(420deg)', opacity: 1, offset: 0.6 },
  { transform: 'translate(calc(SWAY * 1.200px), 88vh) rotate(760deg)', opacity: 0 },
];

function Said() {
  const { done, total } = usePlay();
  return (
    <div className="pm-said">
      <p>
        <b>消寒图</b>
        <span>{total ? `共 ${Math.max(total, done)} 朵，染红了 ${done} 朵` : `染红了 ${done} 朵`}</span>
      </p>
      <i>梅</i>
    </div>
  );
}

const Back = memo(function Back() {
  const { done, total, party } = usePlay();
  const geese = useLoop('.pm-geese', FLY);
  const boat = useLoop('.pm-boat', ROW);
  const petals = useLoop('i', FALL, party ? 24 : 4);
  const n = Math.min(SPOTS.length, Math.max(done, total, 1));
  return (
    <>
      <svg {...PICTURE}>
        <defs>
          {HILLS.map((h, i) => (
            <linearGradient key={i} id={`pm-h${i}`} x1="0" y1="0" x2="0" y2={h.h}>
              <stop offset="0" stopColor="#39464c" stopOpacity={h.o} />
              <stop offset=".45" stopColor="#4b585c" stopOpacity={h.o * 0.42} />
              <stop offset="1" stopColor="#5b666a" stopOpacity="0" />
            </linearGradient>
          ))}
          <radialGradient id="pm-sun">
            <stop offset="0" stopColor="#c94a30" stopOpacity=".82" />
            <stop offset=".86" stopColor="#c23f27" stopOpacity=".9" />
            <stop offset="1" stopColor="#b93820" stopOpacity=".7" />
          </radialGradient>
          <filter id="pm-wet" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="5" /></filter>
          <filter id="pm-soft" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="24" /></filter>
        </defs>
        <ellipse cx="1500" cy="70" rx="330" ry="120" fill="#56646a" opacity=".22" filter="url(#pm-soft)" />
        <ellipse cx="60" cy="640" rx="260" ry="90" fill="#56646a" opacity=".2" filter="url(#pm-soft)" />
        <circle cx="352" cy="214" r="62" fill="url(#pm-sun)" />
        {HILLS.map((h, i) => (
          <g key={i}>
            <path d={land(h.f, 8)} fill={`url(#pm-h${i})`} filter="url(#pm-wet)" />
            <path d={trace(h.f, 0, 1600, 8)} fill="none" stroke="#2f3a3f" strokeOpacity={0.16 + i * 0.14} strokeWidth={1.4 + i * 0.7} strokeLinejoin="round" />
          </g>
        ))}
        {/* pines on the near ridge, a dot of the brush for each layer */}
        {[[150, 0.9], [178, 1.1], [214, 0.8], [1428, 1], [1458, 1.24], [1492, 0.9], [1384, 0.72]].map(([x, s], i) => (
          <g key={i} transform={`translate(${x} ${r1(HILLS[2].f(x) + 4)}) scale(${s})`} fill="#1f282c" fillOpacity=".78">
            <path d="M-1.200 2L-.6-40h1.400L1.600 2z" />
            {range(5).map((k) => <ellipse key={k} cx={k % 2 ? 2 : -2} cy={-10 - k * 8} rx={13 - k * 2.2} ry="2.900" transform={`rotate(${k % 2 ? 4 : -5})`} />)}
          </g>
        ))}
        {/* water: a few strokes, the rest is paper */}
        <path d="M430 700q60-5 130 0t150-2M900 712q70 6 150 0t120 2M620 724q40 4 90 0M1210 720q50-5 120 0t96-3M60 722q60 5 130 1" fill="none" stroke="#39464c" strokeOpacity=".4" strokeWidth="1.600" strokeLinecap="round" />
        {WOOD.map((w, i) => <path key={i} d={w.body} fill="#1b2024" fillOpacity={i % 4 ? 0.88 : 0.93} />)}
        <path d={TWIGS.wood} fill="#1b2024" fillOpacity=".9" />
        {WOOD.map((w, i) => <path key={i} d={w.dry} stroke="#f1ebdd" strokeOpacity=".34" strokeWidth="1.100" strokeLinecap="round" fill="none" />)}
        {TWIGS.buds.map((b, i) => (
          <g key={i} transform={`translate(${b.x} ${b.y}) rotate(${Math.round(b.a)}) scale(${r1(b.s * 10) / 10})`}>
            <path d="M-2 0Q2-6 9-3.500 13 0 9 3.500 2 6-2 0z" fill="#b23a26" fillOpacity=".86" />
            <path d="M-4 0Q0-5 4-3.500 1-1 5 .5 0 4-4 0z" fill="#1b2024" />
          </g>
        ))}
        <path d={SPOTS.slice(0, n).map((s) => `M${s.root.join(' ')}L${s.x} ${s.y}`).join('')} stroke="#1b2024" strokeWidth="2.200" strokeLinecap="round" />
        <Outline n={n} />
      </svg>
      <div ref={geese}>
        <svg className="pm-geese" data-sec="150" data-late="58" viewBox="0 0 150 60" style={placed(330, 330, 150, 60)}>
          <path d="M8 40q6-6 11-1 5-6 11 0M32 31q6-6 11-1 5-6 11 0M57 23q6-6 11-1 5-6 11 0M81 14q6-6 11-1 5-6 11 0M96 30q6-6 11-1 5-6 11 0M112 44q6-6 11-1 5-6 11 0" fill="none" stroke="#262e32" strokeWidth="1.800" strokeLinecap="round" />
        </svg>
      </div>
      <div ref={boat}>
        <svg className="pm-boat" data-sec="90" viewBox="0 0 120 60" style={placed(1236, 690, 120, 60)}>
          <path d="M12 38q46 12 98-4-8 14-24 16-36 4-58-1-12-4-16-11z" fill="#1f282c" fillOpacity=".9" />
          <path d="M40 38q4-17 22-17t21 13" fill="none" stroke="#1f282c" strokeWidth="2.400" />
          <path d="M44 34q7-9 18-9t17 6" fill="none" stroke="#1f282c" strokeWidth="1" strokeOpacity=".7" />
          <path d="M96 34q0-9 4-11 5 3 4 10" fill="#1f282c" />
          <path d="M92 23q8-8 17 0z" fill="#1f282c" />
          <path d="M106 28L118 6M118 6v40" fill="none" stroke="#1f282c" strokeWidth=".8" />
          <path d="M6 54q30 4 62 1t48 1" fill="none" stroke="#39464c" strokeOpacity=".5" strokeWidth="1.300" />
        </svg>
      </div>
      <Blooms done={done} party={party} />
      <div className="sc-fall pm-fall" ref={petals}>
        {range(party ? 24 : 4).map((i) => <i key={i} data-sec={14 + ((i * 7) % 9)} data-late={(i * 3.7) % 14} data-sway={((i * 43) % 90) - 45} style={{ left: `${(i * 37 + 62) % 100}%`, ['--s' as string]: 0.8 + ((i * 3) % 5) / 8 }} />)}
      </div>
      <Said />
    </>
  );
});

/* ---------- what lies on the brocade ---------- */
/** Bamboo: a joint a day, a second stem after nine, a third after eighteen. */
function Bamboo() {
  const streak = useStreak();
  const joints = Math.max(1, streak);
  const stems = [joints, joints - 9, joints - 18].map((n) => Math.min(9, n)).filter((n) => n > 0);
  return (
    <div className="rv-days pm-bamboo" data-prop role="img" aria-label={streak > 1 ? `连续 ${streak} 天` : '刚发芽'} title={streakSays(streak)}>
      <svg viewBox="-50 -132 100 140">
        {stems.map((n, s) => {
          const x = [-2, 15, -20][s];
          const lean = [1.2, 2.6, -2.4][s];
          const h = [11.6, 10.4, 9.6][s];
          const top = -20 - n * h;
          return (
            <g key={s} opacity={[1, 0.72, 0.6][s]} transform={`rotate(${lean} ${x} -20)`}>
              {range(n).map((i) => <path key={i} d={`M${x - 2.9} ${r1(-20 - i * h)}q-.6 ${r1(-h / 2)} 0 ${r1(-h + 1.6)}h5.800q-.6 ${r1(h / 2)} 0 ${r1(h - 1.6)}z`} fill="#dfe7dc" />)}
              {range(n).filter((i) => i % 2 || i === n - 1).map((i) => {
                const y = r1(-20 - (i + 1) * h);
                const w = i % 4 === 1 ? 1 : -1;
                return <path key={i} d={`M${x} ${y}q${w * 9} -5 ${w * 21} 1 ${w * -11} 4 ${w * -21}-1zM${x} ${y}q${w * 7}-11 ${w * 17}-13 ${w * -4} 10 ${w * -17} 13z`} fill="#dfe7dc" />;
              })}
              <path d={`M${x} ${top}q-6-8-2-16 5 8 2 16zM${x} ${top}q7-5 13-3-4 6-13 3z`} fill="#dfe7dc" />
            </g>
          );
        })}
        <path d="M-32-22h64l-5 22q-27 8-54 0z" fill="#8d3b26" />
        <path d="M-35-27h70v7h-70z" fill="#a24a31" />
        <path d="M-22-10h44" stroke="#e8c9a0" strokeOpacity=".5" strokeDasharray="7 4" />
      </svg>
    </div>
  );
}

function Books() {
  const docs = useDocs();
  return (
    <div className="rv-docs pm-books" data-prop aria-hidden="true">
      {docs.map((d, i) => (
        <span key={d.title} className={d.here ? 'is-here' : ''} style={{ ['--c' as string]: ['#33506a', '#6b5a3a', '#3f5d52', '#59475e', '#7a4434', '#4a5257'][d.dye], ['--x' as string]: (d.dye * 5 + i * 7) % 17 }}>
          <b>{d.title}</b>
        </span>
      ))}
    </div>
  );
}

function Slips() {
  const week = useWeek();
  return (
    <div className="rv-week pm-slips" data-prop role="group" aria-label="接下来七天">
      {week.map((s, i) => (
        <div key={i} data-slot={i + 1} className={`${s.n ? 'is-some' : ''}${s.more ? ' is-new' : ''}`} style={{ ['--t' as string]: `${[-0.8, 0.5, -0.3, 0.9, -0.6, 0.4, -0.9, 0.6][i]}deg`, ['--y' as string]: [2, 0, 3, 1, 0, 3, 1, 2][i] }}>
          <small>{s.name}</small>
          <b data-land key={s.more}>{s.n || ''}</b>
        </div>
      ))}
      <i className="pm-cord" />
      <i className="pm-cord is-low" />
    </div>
  );
}

function Desk() {
  return (
    <>
      <div className="rv-floor pm-silk" />
      <div className="rv-props">
        <Books />
        <Bamboo />
        <Slips />
      </div>
    </>
  );
}

/** The cord of a hanging scroll, and what it hangs from. */
function Hold() {
  return (
    <svg className="pm-cords" viewBox="-160 -92 320 92" width="320" height="92" aria-hidden="true">
      <path d="M-150 0Q-60-50 0-78 60-50 150 0" fill="none" stroke="#7a2a1a" strokeWidth="2.200" />
      <path d="M0-78q-10 16-3 30M0-78q9 18 2 34" fill="none" stroke="#7a2a1a" strokeWidth="1.800" />
      <circle cy="-80" r="5" fill="#1b2024" />
    </svg>
  );
}

export const PLUM: World = {
  id: 'plum',
  hours: false,
  Back,
  Hold,
  Desk,
  flight: {
    ms: 1100,
    thing: `<svg width="46" height="46" viewBox="-20 -20 40 40">${range(5).map((k) => `<path d="${PETAL}" transform="rotate(${k * 72})" fill="#c93a24"/>`).join('')}<circle r="3" fill="#f2d9a0"/></svg>`,
    // a blossom on the wind: up a little, then round and down
    path: (dx, dy) => [
      { transform: 'none' },
      { transform: `translate(${dx * 0.16}px, ${dy * -0.1}px) rotate(40deg)`, offset: 0.36 },
      { transform: `translate(${dx * 0.55}px, ${dy * 0.02}px) rotate(220deg)`, offset: 0.62 },
      { transform: `translate(${dx * 0.9}px, ${dy * 0.5}px) rotate(420deg)`, offset: 0.84 },
      { transform: `translate(${dx}px, ${dy}px) rotate(540deg)` },
    ],
  },
};
