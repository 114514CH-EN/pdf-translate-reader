/**
 * 护眼豆沙绿: a pond from above. Every card that is done opens a lotus (at night: lights a
 * floating lantern), and one that is remembered is folded into a paper boat and sails to the leaf
 * of its day. The big flower at the left has as many petals as there are days in a row; the
 * documents are the poles of a raft.
 */
import { memo, useMemo, type CSSProperties } from 'react';
import type { Season } from '../../../lib/sky';
import { PICTURE, placed, r1, range, scatter, useDocs, useFresh, useLoop, usePlay, useStreak, useWeek, type View, type World } from './kit';
import './pond.css';

/** A lily pad: round, with a cut, its veins and a bright rim. */
function Pad({ x, y, r, a, tone = 0 }: { x: number; y: number; r: number; a: number; tone?: number }) {
  const veins = range(11).map((i) => {
    const t = ((i * 30 + 30) * Math.PI) / 180;
    const [c, s] = [Math.cos(t), Math.sin(t)];
    const k = r * 0.86;
    return `M0 0Q${r1(c * k * 0.5 - s * r * 0.06)} ${r1(s * k * 0.5 + c * r * 0.06)} ${r1(c * k)} ${r1(s * k)}M${r1(c * k * 0.56)} ${r1(s * k * 0.56)}L${r1(Math.cos(t + 0.24) * k)} ${r1(Math.sin(t + 0.24) * k)}`;
  }).join('');
  const cut = (k: number) => `M${r1(r * 0.1)} 0L${r1(Math.cos(0.2) * k)} ${r1(Math.sin(0.2) * k)}A${r1(k)} ${r1(k)} 0 1 1 ${r1(Math.cos(-0.2) * k)} ${r1(-Math.sin(0.2) * k)}z`;
  return (
    <g transform={`translate(${r1(x)} ${r1(y)})`}>
      <path d={cut(r)} transform={`translate(${r1(r * 0.09)} ${r1(r * 0.13)}) rotate(${a})`} className="po-pad-shade" />
      <g transform={`rotate(${a})`}>
        <path d={cut(r)} className={`po-pad is-${tone}`} />
        <path d={cut(r * 0.93)} className={`po-pad-in is-${tone}`} />
        <path d={veins} className="po-veins" />
      </g>
      <path d={`M${r1(-r * 0.72)} ${r1(-r * 0.34)}A${r1(r * 0.8)} ${r1(r * 0.8)} 0 0 1 ${r1(-r * 0.12)} ${r1(-r * 0.79)}`} className="po-gleam" strokeWidth={r1(r * 0.05)} />
    </g>
  );
}

const PETAL = 'M0 3C-11-6-12.500-26 0-42 12.500-26 11-6 0 3z';
/** An open lotus: rings of petals around the pod. */
export function Lotus({ rings }: { rings: number[] }) {
  return (
    <>
      <g className="po-petals-shade">{range(rings[0]).map((i) => <path key={i} d={PETAL} transform={`translate(2 4) rotate(${(i * 360) / rings[0]})`} />)}</g>
      {rings.map((n, k) => (
        <g key={k} className={`po-petals is-${Math.min(2, k)}`}>
          {range(n).map((i) => (
            <g key={i} transform={`rotate(${r1((i * 360) / n + k * 23)}) scale(${r1((1 - k * 0.2) * 100) / 100})`}>
              <path d={PETAL} />
              <path d="M0-4V-32M-4-8q-2-10 1-19M4-8q2-10-1-19" className="po-petal-line" />
            </g>
          ))}
        </g>
      ))}
      <circle r="8.500" className="po-pod" />
      {range(7).map((i) => <circle key={i} cx={i ? r1(Math.cos((i * Math.PI) / 3) * 5) : 0} cy={i ? r1(Math.sin((i * Math.PI) / 3) * 5) : 0} r="1.300" fill="#a87b24" />)}
      {range(16).map((i) => <path key={i} d="M0-9V-13.500" transform={`rotate(${i * 22.5})`} stroke="#f2c14e" strokeWidth="1.500" strokeLinecap="round" />)}
    </>
  );
}

const SPOTS = (() => {
  const r = scatter(37);
  const cells: [number, number][] = [
    [268, 262], [1328, 236], [364, 402], [1232, 388], [176, 414], [1432, 382], [300, 560], [1290, 556], [130, 570], [1462, 566],
    [420, 236], [1176, 210], [446, 588], [1140, 604], [212, 672], [1400, 668], [560, 640], [1034, 660], [1520, 250], [84, 300],
    [672, 604], [920, 598], [370, 690], [1240, 690],
  ];
  return cells.map(([x, y], i) => ({ x: x + r() * 24 - 12, y: y + r() * 24 - 12, r: 47 + r() * 20, a: r1(r() * 360), s: r1((0.78 + r() * 0.34) * 100) / 100, tone: i % 3, sec: r1(8 + r() * 6), late: r1(r() * 9) }));
})();
const LEAVES = (() => {
  const r = scatter(71);
  const at: [number, number, number][] = [
    [40, 150, 62], [120, 96, 40], [1560, 130, 66], [1480, 84, 38], [30, 470, 54], [1580, 470, 58], [500, 470, 30], [1090, 480, 34], [640, 720, 40], [986, 726, 36], [60, 700, 58], [1560, 690, 62], [800, 640, 28], [340, 150, 30], [1246, 120, 26],
  ];
  return at.map(([x, y, s]) => ({ x, y, r: s, a: r1(r() * 360), tone: Math.floor(r() * 3) }));
})();

const BOB: Keyframe[] = [
  { transform: 'translate(0, 0) rotate(0deg)' },
  { transform: 'translate(2px, -2.500px) rotate(1.6deg)', offset: 0.35 },
  { transform: 'translate(-2px, 1.500px) rotate(-1.4deg)', offset: 0.7 },
  { transform: 'translate(0, 0) rotate(0deg)' },
];
const RING: Keyframe[] = [
  { transform: 'scale(0.1)', opacity: 0 },
  { transform: 'scale(0.3)', opacity: 0.8, offset: 0.08 },
  { transform: 'scale(1)', opacity: 0, offset: 0.5 },
  { transform: 'scale(1)', opacity: 0 },
];

/** A way round the pond as keyframes: they keep looking where they swim. */
function lap(cx: number, cy: number, rx: number, ry: number, wobble: number, back = false): Keyframe[] {
  const n = 28;
  const p = range(n + 1).map((i) => {
    const t = ((back ? -i : i) / n) * 2 * Math.PI;
    return [cx + Math.cos(t) * rx + Math.sin(t * 3) * wobble, cy + Math.sin(t) * ry + Math.cos(t * 2) * wobble];
  });
  let last = 0;
  return p.map(([x, y], i) => {
    const [x2, y2] = p[(i + 1) % n || (i === n ? 1 : 0)] ?? p[1];
    const [x1, y1] = i === n ? p[n] : [x, y];
    let a = (Math.atan2((i === n ? p[1][1] : y2) - y1, (i === n ? p[1][0] : x2) - x1) * 180) / Math.PI;
    while (a - last > 180) a -= 360;
    while (a - last < -180) a += 360;
    last = a;
    return { transform: `translate(calc(var(--u) * ${r1(x)}), calc(var(--u) * ${r1(y)})) rotate(${r1(a)}deg)` };
  });
}
const KOI = [
  { way: lap(800, 530, 610, 120, 34), sec: 74, late: 12, body: '#f7f3ea', spot: '#e4573d', s: 1 },
  { way: lap(760, 420, 560, 210, 46, true), sec: 96, late: 41, body: '#f0803c', spot: '#fbe9d3', s: 0.86 },
  { way: lap(860, 560, 520, 96, 28), sec: 83, late: 60, body: '#f7f3ea', spot: '#3d4a55', s: 0.74 },
];
const TAIL: Keyframe[] = [{ transform: 'skewY(-13deg)' }, { transform: 'skewY(13deg)', offset: 0.5 }, { transform: 'skewY(-13deg)' }];

function Koi({ k }: { k: (typeof KOI)[number] }) {
  const swim = useLoop('.po-koi', k.way);
  const tail = useLoop('.po-tail', TAIL);
  return (
    <div ref={swim} className="po-swim">
      <div className="po-koi" data-sec={k.sec} data-late={k.late}>
        <div ref={tail} style={{ scale: String(k.s) }}>
          <svg viewBox="-62 -26 104 52" className="po-koi-shade"><path d="M34 0C28-12 4-13-18-6L-54-15q9 15 0 30l36-9C4 13 28 12 34 0z" /></svg>
          <svg viewBox="-62 -26 104 52" className="po-tail" data-sec="1.5"><path d="M-14 0C-30-4-46-13-60-17-50-6-50 6-60 17-46 13-30 4-14 0z" fill={k.body} opacity="0.9" /><path d="M-24-2l-28-9M-24 2l-28 9M-24 0h-22" stroke={k.spot} strokeOpacity="0.4" strokeWidth="1.200" /></svg>
          <svg viewBox="-62 -26 104 52">
            <path d="M14-9q-4-11-15-13 1 10 5 14zM14 9q-4 11-15 13 1-10 5-14z" fill={k.body} opacity="0.75" />
            <path d="M36 0C30-12 6-13-16-5q-5 5 0 10C6 13 30 12 36 0z" fill={k.body} />
            <path d="M27-7q-9-5-19-3-2 8 5 10 11 2 14-7zM-1-8q-13 0-16 6 6 9 14 6 7-5 2-12z" fill={k.spot} />
            <path d="M-12-1q14 3 36 0" fill="none" stroke="#2d3a35" strokeOpacity="0.16" strokeWidth="1.600" />
            <circle cx="28" cy="-4.500" r="1.400" fill="#24302c" />
            <circle cx="28" cy="4.500" r="1.400" fill="#24302c" />
          </svg>
        </div>
      </div>
    </div>
  );
}

/** Branches that hang into the picture from above. */
function Willow({ side }: { side: 1 | -1 }) {
  const art = useMemo(() => {
    const r = scatter(side > 0 ? 7 : 17);
    return range(9).map((i) => {
      const x = i * 21 + r() * 12;
      const h = 210 - i * 17 + r() * 60;
      const lean = 10 + r() * 16;
      const at = (t: number) => [x + Math.sin(t * 2.2) * lean, t * h];
      const leaves = range(Math.floor(h / 11)).map((k) => {
        const [px, py] = at((k + 0.8) / (h / 11));
        const w = k % 2 ? 1 : -1;
        return `M${r1(px)} ${r1(py)}q${r1(w * 3)} 4 ${r1(w * 6.5)} 14 ${r1(w * -5)}-3 ${r1(w * -6.5)}-14z`;
      }).join('');
      const p = range(9).map((k) => at(k / 8));
      return { d: `M${p.map((q) => `${r1(q[0])} ${r1(q[1])}`).join('L')}`, leaves, tone: i % 3 };
    });
  }, [side]);
  return (
    <svg className={`po-willow is-${side > 0 ? 'left' : 'right'}`} viewBox="0 0 210 290">
      <g className="po-willow-shade" transform="translate(16 22)">{art.map((a, i) => <path key={i} d={a.leaves} />)}</g>
      {art.map((a, i) => (
        <g key={i} className={`po-withe is-${a.tone}`}>
          <path d={a.d} fill="none" strokeWidth="1.800" />
          <path d={a.leaves} stroke="none" />
        </g>
      ))}
    </svg>
  );
}

const Flowers = memo(function Flowers({ done, total, party }: { done: number; total: number; party: boolean }) {
  const n = Math.min(done, SPOTS.length);
  const fresh = useFresh(n);
  const bob = useLoop('.po-bob', BOB, Math.min(total, SPOTS.length));
  return (
    <div ref={bob}>
      {SPOTS.slice(0, Math.max(6, Math.min(total, SPOTS.length))).map((s, i) => (
        <div key={i} style={placed(s.x, s.y, 170, 170)}>
          <div className="po-bob" data-sec={s.sec} data-late={s.late}>
            <svg viewBox="-85 -85 170 170">
              <Pad x={0} y={0} r={s.r} a={s.a} tone={s.tone} />
              {i < n ? (
                <g className={`rv-mark po-bloom${i >= fresh ? ' is-fresh' : ''}${party ? ' is-party' : ''}`} style={{ ['--turn' as string]: `${i * 70}ms` } as CSSProperties}>
                  <circle r="64" className="po-light" />
                  <g transform={`rotate(${s.a}) scale(${s.s})`}>
                    <Lotus rings={i % 4 === 3 ? [10, 8] : [9, 8, 6]} />
                  </g>
                </g>
              ) : i < total ? (
                <g transform={`rotate(${s.a}) scale(${r1(s.s * 60) / 100})`} className="po-bud">
                  <ellipse cx="3" cy="5" rx="13" ry="21" className="po-pad-shade" />
                  <path d="M0 22C-16 12-15-10 0-27 15-10 16 12 0 22z" className="po-bud-out" />
                  <path d="M0 22C-7 10-6-10 0-27 6-10 7 10 0 22z" className="po-bud-in" />
                </g>
              ) : null}
            </svg>
          </div>
        </div>
      ))}
    </div>
  );
});

const Back = memo(function Back({ sky }: View) {
  const { done, total, party } = usePlay();
  const drops = useMemo(() => {
    const r = scatter(5);
    return range(sky.season === 'winter' ? 5 : 11).map(() => ({ x: r() * 1600, y: 90 + r() * 640, s: 60 + r() * 90, sec: r1(7 + r() * 7), late: r1(r() * 12) }));
  }, [sky.season]);
  const rings = useLoop('i', RING);
  return (
    <>
      <svg {...PICTURE}>
        <defs>
          <radialGradient id="po-deep" cx="0.5" cy="0.42" r="0.72">
            <stop offset="0" className="po-w0" />
            <stop offset="0.55" className="po-w1" />
            <stop offset="1" className="po-w2" />
          </radialGradient>
          <radialGradient id="po-lantern">
            <stop offset="0" stopColor="#ffd792" stopOpacity="0.8" />
            <stop offset="1" stopColor="#ffb35c" stopOpacity="0" />
          </radialGradient>
          <filter id="po-caustic" x="0" y="0" width="1" height="1">
            <feTurbulence type="turbulence" baseFrequency=".0065 .0095" numOctaves="2" seed="8" />
            <feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  -9 0 0 0 1.250" />
          </filter>
        </defs>
        <path d="M0 0H1600V910H0z" fill="url(#po-deep)" />
        <rect width="1600" height="910" filter="url(#po-caustic)" className="po-caustic" />
        {sky.hour === 'night' && (
          <g className="po-moon">
            <circle cx="850" cy="560" r="78" fill="#fff6d6" opacity="0.07" />
            {range(12).map((i) => { const y = -31 + i * 5.6; const w = Math.sqrt(Math.max(30, 34 * 34 - y * y)) * (0.72 + ((i * 7) % 5) * 0.09); const x = 850 + (((i * 13) % 7) - 3) * 1.6; return <path key={i} d={`M${r1(x - w)} ${r1(560 + y)}q${r1(w * 0.5)}-2.400 ${r1(w)} 0t${r1(w)} 0`} fill="none" stroke="#fff3cd" strokeOpacity={0.5 - Math.abs(y) * 0.008} strokeWidth="3.200" strokeLinecap="round" />; })}
          </g>
        )}
      </svg>
      {KOI.map((k) => <Koi key={k.sec} k={k} />)}
      <div ref={rings}>
        {drops.map((d, i) => <i key={i} className="po-ring" data-sec={d.sec} data-late={d.late} style={placed(d.x, d.y, d.s, d.s)} />)}
      </div>
      <svg {...PICTURE}>{LEAVES.map((l, i) => <Pad key={i} {...l} />)}</svg>
      <Flowers done={done} total={total} party={party} />
      <Drifting season={sky.season} />
      <Willow side={1} />
      <Willow side={-1} />
      <div className="po-dusk" />
    </>
  );
});

const FLOATING: Keyframe[] = [
  { transform: 'translate(0, 0) rotate(0deg)' },
  { transform: 'translate(calc(var(--u) * 210), calc(SWAY * 1px)) rotate(130deg)', offset: 0.5 },
  { transform: 'translate(calc(var(--u) * 420), 0) rotate(250deg)' },
];
/** Petals in spring, leaves in autumn: they lie on the water and drift. */
function Drifting({ season }: { season: Season }) {
  const box = useLoop('i', FLOATING);
  const bits = useMemo(() => {
    const r = scatter(61);
    return range(16).map(() => ({ x: r() * 1500 - 60, y: 110 + r() * 620, sec: r1(80 + r() * 60), late: r1(r() * 120), sway: Math.round(r() * 60 - 30) }));
  }, []);
  if (season !== 'spring' && season !== 'autumn') return null;
  return (
    <div ref={box} className={`po-drift is-${season}`}>
      {bits.map((b, i) => <i key={i} data-sec={b.sec} data-late={b.late} data-sway={b.sway} style={placed(b.x, b.y, 14, 10)} />)}
    </div>
  );
}

/* ---------- at the edge of the pond ---------- */
/** As many petals as days in a row. */
function Days() {
  const streak = useStreak();
  const n = Math.max(1, Math.min(30, streak));
  const rings = n <= 10 ? [n] : n <= 18 ? [10, n - 10] : [12, 10, n - 22].map((x) => Math.max(0, x)).filter(Boolean);
  if (n > 18 && n <= 22) rings.splice(0, rings.length, 12, n - 12);
  return (
    <div className="rv-days po-days" data-prop role="img" aria-label={streak > 1 ? `连续 ${streak} 天` : '第一片花瓣'} title={streak > 1 ? `连续复习一天就多一片花瓣，已经有 ${streak} 片了` : '每天复习，花就多一片花瓣'}>
      <svg viewBox="-70 -70 140 140">
        <Pad x={0} y={0} r={63} a={200} tone={1} />
        <g transform="scale(1.120)">
          <Lotus rings={rings} />
        </g>
      </svg>
    </div>
  );
}

function Raft() {
  const docs = useDocs();
  return (
    <div className="rv-docs po-raft" data-prop aria-hidden="true">
      {docs.map((d, i) => (
        <span key={d.title} className={d.here ? 'is-here' : ''} style={{ ['--x' as string]: (d.dye * 5 + i * 7) % 13, ['--n' as string]: 20 + d.dye * 5 }}>
          <b>{d.title}</b>
        </span>
      ))}
      <i />
      <i />
    </div>
  );
}

const BOAT = '<path d="M-20 1H20L12 13H-12z" fill="#fff"/><path d="M-20 1H20L12 13H4L0 1z" fill="#dfe9e4"/><path d="M0-18L12 1H-12z" fill="#f7fbf8"/><path d="M0-18L12 1H0z" fill="#d3e0da"/><path d="M-20 1H20L12 13H-12zM0-18L12 1H-12z" fill="none" stroke="#4b7a68" stroke-width="1.400" stroke-linejoin="round"/>';
function Harbour() {
  const week = useWeek();
  return (
    <div className="rv-week po-week" data-prop role="group" aria-label="接下来七天">
      {week.map((s, i) => (
        <div key={i} data-slot={i + 1} className={s.n ? 'is-some' : ''}>
          <svg viewBox="-30 -34 60 62" data-land key={s.more} className={s.more ? 'is-new' : ''}>
            <Pad x={0} y={6} r={25} a={(i * 77) % 360} tone={i % 3} />
            {range(Math.min(3, Math.ceil(s.n / 3))).reverse().map((k) => <g key={k} transform={`translate(${[0, -10, 11][k]} ${[7, -3, -5][k]}) scale(${[0.86, 0.66, 0.66][k]})`} dangerouslySetInnerHTML={{ __html: BOAT }} />)}
          </svg>
          <span>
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
      <div className="rv-floor po-edge" />
      <div className="rv-props">
        <Raft />
        <Days />
        <Harbour />
      </div>
    </>
  );
}

/** The card floats; a dragonfly has settled on its corner. */
function Hold() {
  return (
    <>
      <div className="po-ripples" aria-hidden="true">
        <i />
        <i />
      </div>
      <svg className="po-fly" viewBox="-46 -30 92 64" aria-hidden="true">
        <g className="po-wings">
          <path d="M0-4C-14-20-34-24-42-18-40-10-20-4 0-2zM0 0C-16-4-36 4-38 12-28 16-10 8 0 2z" />
          <path d="M0-4C14-20 34-24 42-18 40-10 20-4 0-2zM0 0C16-4 36 4 38 12 28 16 10 8 0 2z" />
        </g>
        <path d="M0-6V30" stroke="#2b7a78" strokeWidth="3.400" strokeLinecap="round" />
        <path d="M0 6V30" stroke="#8fe0d0" strokeWidth="1.200" strokeDasharray="2 4" />
        <ellipse cy="-4" rx="4" ry="7" fill="#2b7a78" />
        <circle cx="-3" cy="-12" r="3.600" fill="#e4573d" />
        <circle cx="3" cy="-12" r="3.600" fill="#e4573d" />
        <circle cx="-4" cy="-13" r="1.100" fill="#fff" />
        <circle cx="2" cy="-13" r="1.100" fill="#fff" />
      </svg>
    </>
  );
}

export const POND: World = {
  id: 'pond',
  hours: true,
  Back,
  Hold,
  Desk,
  flight: {
    ms: 1050,
    easing: 'cubic-bezier(0.4, 0, 0.3, 1)',
    thing: `<svg width="58" height="58" viewBox="-29 -29 58 58"><ellipse cx="2" cy="15" rx="22" ry="4" fill="#1d4a3c" opacity=".2"/>${BOAT}</svg>`,
    path: (dx, dy) => [
      { transform: 'none' },
      { transform: `translate(${dx * 0.06}px, ${dy * 0.3}px) rotate(-4deg)`, offset: 0.36 },
      { transform: `translate(${dx * 0.4}px, ${dy * 0.56}px) rotate(6deg)`, offset: 0.62 },
      { transform: `translate(${dx * 0.8}px, ${dy * 0.86}px) rotate(-5deg)`, offset: 0.84 },
      { transform: `translate(${dx}px, ${dy}px) rotate(0deg)` },
    ],
  },
};
