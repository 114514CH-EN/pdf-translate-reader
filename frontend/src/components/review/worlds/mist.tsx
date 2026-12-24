/**
 * 液态玻璃（晨雾）: a lake behind glass. At the beginning of a round there is only mist; with every
 * card that is done it lifts a little and a drop gathers on the pane, and at the end the mountains
 * stand clear. The week is a row of glass tubes, a card is a drop in one of them; there is a
 * marble in the jar for every day in a row.
 */
import { memo, useMemo, type CSSProperties } from 'react';
import { fir, moonPath, PICTURE, placed, r1, range, scatter, trace, useDocs, useFresh, useLoop, usePlay, useStreak, useWeek, type View, type World } from './kit';
import { Fall } from './window';
import './mist.css';

/** Mountains as sums of waves; `sharp` pulls the tops together. */
const range5 = (() => {
  const make = (seed: number, base: number, high: number, wave: number, sharp: number) => {
    const r = scatter(seed);
    const w = range(5).map((i) => ({ a: high / (i + 1) ** 1.15, k: (i + 1) / wave, p: r() * 7 }));
    const top = w.reduce((n, x) => n + x.a, 0);
    return (x: number) => {
      const v = w.reduce((n, q) => n + q.a * Math.sin(x * q.k + q.p), 0) / top;
      return base - high * ((v + 1) / 2) ** sharp * 1.6;
    };
  };
  return [make(4, 520, 170, 150, 2.1), make(9, 548, 150, 118, 1.9), make(15, 580, 118, 104, 1.7), make(27, 606, 84, 92, 1.5), make(33, 622, 44, 74, 1.3)];
})();
const SHORE = 628;
const under = (f: (x: number) => number) => `${trace(f, 0, 1600, 10)}V${SHORE}H0z`;

const PASS: Keyframe[] = [{ transform: 'translateX(0)' }, { transform: 'translateX(calc(SWAY * 1px))', offset: 0.5 }, { transform: 'translateX(0)' }];
const FLY: Keyframe[] = [
  { transform: 'translate(0, 0) scale(1)' },
  { transform: 'translate(calc(var(--u) * 900), calc(var(--u) * -130)) scale(0.8)', offset: 0.5 },
  { transform: 'translate(calc(var(--u) * 1900), calc(var(--u) * -60)) scale(0.6)', offset: 0.9 },
  { transform: 'translate(calc(var(--u) * 1900), calc(var(--u) * -60)) scale(0.6)' },
];

const BANKS = [
  { x: 300, y: 470, w: 1100, h: 210, sway: 130, sec: 64 },
  { x: 1240, y: 420, w: 1000, h: 230, sway: -150, sec: 78 },
  { x: 760, y: 590, w: 1500, h: 170, sway: 90, sec: 58 },
  { x: 180, y: 620, w: 900, h: 150, sway: -90, sec: 71 },
  { x: 1480, y: 600, w: 900, h: 170, sway: 110, sec: 83 },
];

const DROPS = (() => {
  const r = scatter(53);
  const cells: [number, number][] = [
    [300, 250], [1300, 290], [190, 380], [1420, 210], [390, 430], [1200, 470], [150, 210], [1470, 400], [270, 540], [1340, 560],
    [420, 180], [1170, 180], [100, 480], [1520, 520], [450, 580], [1110, 600], [230, 300], [1370, 420], [340, 640], [1260, 660],
    [80, 330], [1530, 300], [640, 560], [930, 590], [510, 500], [1070, 520], [170, 620], [1440, 650], [760, 640], [850, 540],
  ];
  return cells.map(([x, y], i) => ({ x: r1(x + r() * 44 - 22), y: r1(y + r() * 44 - 22), s: r1((0.62 + r() * 0.78) * 10) / 10, run: i % 3 === 0 ? r1(60 + r() * 110) : i % 5 === 1 ? r1(30 + r() * 40) : 0, k: r1((0.9 + r() * 0.24) * 100) / 100 }));
})();

const Drops = memo(function Drops({ done, party }: { done: number; party: boolean }) {
  const n = Math.min(done, DROPS.length);
  const fresh = useFresh(n);
  return (
    <>
      {DROPS.slice(0, n).map((d, i) => (
        <div key={i} className={`rv-mark mi-drop${i >= fresh ? ' is-fresh' : ''}${party ? ' is-party' : ''}`} style={{ ...placed(d.x, d.y, 46 * d.s, 52 * d.s), ['--run' as string]: `calc(var(--u) * ${d.run})`, ['--turn' as string]: `${i * 55}ms` } as CSSProperties}>
          {d.run > 0 && <i />}
          <svg viewBox="-23 -26 46 52">
            <g transform={`scale(${d.k} ${r1((2 - d.k) * 100) / 100})`}>
              <path d="M0-23C13-23 20-11 20 2S11 23 0 23-20 14-20 2-13-23 0-23z" fill="url(#mi-drop)" />
              <path d="M-13 13C-7 20 7 20 13 13 10 18 5 21 0 21S-10 18-13 13z" fill="#fff" opacity="0.92" />
              <path d="M-13-6C-12-14-7-18-2-19-6-14-9-10-10-3-11-1-13-3-13-6z" fill="#fff" opacity="0.95" />
              <path d="M0-23C13-23 20-11 20 2S11 23 0 23-20 14-20 2-13-23 0-23z" fill="none" stroke="#fff" strokeOpacity="0.55" />
            </g>
          </svg>
        </div>
      ))}
    </>
  );
});

const Back = memo(function Back({ sky }: View) {
  const { done, total, party } = usePlay();
  const { hour } = sky;
  const at = { x: 180 + sky.way * 1240, y: 420 - Math.sin(Math.PI * sky.way) * 250 };
  const stars = useMemo(() => {
    const r = scatter(21);
    return range(90).map(() => ({ x: r1(r() * 1600), y: r1(r() ** 1.3 * 400), r: r1(0.5 + r() * 1.2) }));
  }, []);
  const banks = useLoop('.mi-bank', PASS);
  const geese = useLoop('.mi-geese', FLY);
  const hills = (
    <>
      {range5.map((f, i) => <path key={i} d={under(f)} fill={`url(#mi-m${i})`} />)}
    </>
  );
  return (
    <>
      <svg {...PICTURE}>
        <defs>
          {range(5).map((i) => (
            <linearGradient key={i} id={`mi-m${i}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" className={`mi-m${i}`} />
              <stop offset="0.5" className={`mi-m${i}`} stopOpacity="0.94" />
              <stop offset="1" className="mi-low" stopOpacity="0.5" />
            </linearGradient>
          ))}
          <radialGradient id="mi-sun">
            <stop offset="0" className="mi-glow" stopOpacity="1" />
            <stop offset="0.3" className="mi-glow" stopOpacity="0.4" />
            <stop offset="1" className="mi-glow" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="mi-lake" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="mi-l0" />
            <stop offset="1" className="mi-l1" />
          </linearGradient>
          <radialGradient id="mi-drop" cx="0.42" cy="0.24" r="0.86">
            <stop offset="0" stopColor="#4a5a9e" stopOpacity="0.5" />
            <stop offset="0.5" stopColor="#8b9ad6" stopOpacity="0.26" />
            <stop offset="1" stopColor="#fff" stopOpacity="0.72" />
          </radialGradient>
        </defs>
        {hour === 'night' && stars.map((s, i) => <circle key={i} cx={s.x} cy={s.y} r={s.r} fill="#fff" opacity="0.8" />)}
        <g transform={`translate(${r1(at.x)} ${r1(at.y)})`}>
          <circle r="260" fill="url(#mi-sun)" />
          {hour === 'night' ? <path d={moonPath(34, sky.moon)} fill="#fffbe8" /> : <circle r="40" className="mi-disc" />}
        </g>
        {hills}
        <path d={`M0 ${SHORE}H1600V910H0z`} fill="url(#mi-lake)" />
        <g transform={`translate(0 ${r1(SHORE * 1.62)}) scale(1 -.62)`} opacity="0.36" className="mi-mirror">{hills}</g>
        <g transform={`translate(${r1(at.x)} 0)`} className="mi-path">
          {range(9).map((i) => <path key={i} d={`M${-12 - ((i * 23) % 40)} ${SHORE + 10 + i * 11}h${28 + ((i * 31) % 60)}`} strokeWidth={r1(2 + i * 0.3)} />)}
        </g>
        <g className="mi-shine">
          {range(26).map((i) => <path key={i} d={`M${(i * 271) % 1560} ${SHORE + 8 + ((i * 37) % 92)}h${30 + ((i * 53) % 120)}`} />)}
        </g>
        <g className="mi-near">
          <path d={`M0 ${SHORE + 6}Q90 ${SHORE - 16} 210 ${SHORE + 2}T400 ${SHORE + 10}Q300 ${SHORE + 20} 0 ${SHORE + 18}z`} />
          {range(15).map((i) => { const [x, h] = [12 + i * 23, 20 + ((i * 47) % 44)]; return <path key={i} d={fir(x, SHORE + 7, h * 1.25)} />; })}
          {range(9).map((i) => { const [x, h] = [1330 + i * 32, 16 + ((i * 41) % 40)]; return <path key={i} d={fir(x, SHORE + 7, h * 1.25)} />; })}
          <path d={`M1290 ${SHORE + 10}Q1420 ${SHORE - 12} 1600 ${SHORE}V${SHORE + 18}Q1420 ${SHORE + 22} 1290 ${SHORE + 10}z`} />
        </g>
        <g transform="translate(980 668)" className="mi-boat">
          <path d="M-58 0Q0 15 58-2L44 14Q0 24-46 14z" />
          <path d="M10-2q-3-22 5-30 8 2 8 14l-1 17zM17-34a6 6 0 10.100 0M3-40l15-8 16 8zM24-20L52 26" stroke="currentColor" strokeWidth="1.600" />
          <path d="M-50 22Q0 32 50 22M-36 30Q0 38 40 30" fill="none" stroke="#fff" strokeOpacity="0.6" strokeWidth="1.600" />
        </g>
      </svg>
      <div ref={geese}>
        <svg className="mi-geese" data-sec="130" data-late="38" viewBox="-60 -30 120 60" style={placed(-90, 250, 120, 60)}>
          {([[0, 0], [-16, 8], [-32, 17], [-49, 24], [-15, -9], [-31, -17]] as const).map(([x, y], i) => <path key={i} d={`M${x} ${y}q-5-7-10-6 6 2 8 8 5-7 11-7-5-1-9 5z`} />)}
        </svg>
      </div>
      {sky.falling && <Fall kind={sky.falling} many={0.7} />}
      <div className="mi-mist" ref={banks} style={{ ['--fog' as string]: party ? 0 : total ? r1((1 - done / total) * 100) / 100 : 0.5 }}>
        <i className="mi-veil" />
        {BANKS.map((b) => <i key={b.x} className="mi-bank" data-sec={b.sec} data-sway={b.sway} data-late={b.sec / 3} style={placed(b.x, b.y, b.w, b.h)} />)}
      </div>
      <Drops done={done} party={party} />
    </>
  );
});

/* ---------- on the glass shelf ---------- */
const GLASS = ['#6f7ff0', '#ef86ae', '#4fb6c9', '#f2b25c', '#a57be8', '#5fa6f2'];

function Jar() {
  const streak = useStreak();
  const n = Math.max(1, Math.min(32, streak));
  const balls: [number, number][] = [];
  for (let row = 0; balls.length < n; row += 1) for (let k = 0; k < (row % 2 ? 4 : 5) && balls.length < n; k += 1) balls.push([(k - (row % 2 ? 1.5 : 2)) * 14.4, -10 - row * 12.4]);
  return (
    <div className="rv-days mi-jar" data-prop role="img" aria-label={streak > 1 ? `连续 ${streak} 天` : '第一颗'} title={streak > 1 ? `连续复习一天就多一颗玻璃珠，已经有 ${streak} 颗了` : '每天复习，罐子里就多一颗玻璃珠'}>
      <svg viewBox="-50 -140 100 146">
        <defs>
          {GLASS.map((c, i) => (
            <radialGradient key={c} id={`mi-b${i}`} cx="0.36" cy="0.3" r="0.8">
              <stop offset="0" stopColor="#fff" />
              <stop offset="0.3" stopColor={c} stopOpacity="0.72" />
              <stop offset="1" stopColor={c} />
            </radialGradient>
          ))}
        </defs>
        <path d="M-41-96Q-41-108-30-112V-122H30V-112Q41-108 41-96V-10Q41 0 31 0H-31Q-41 0-41-10z" fill="#fff" fillOpacity="0.28" />
        {balls.map(([x, y], i) => (
          <g key={i} transform={`translate(${r1(x)} ${r1(y)})`}>
            <circle r="7" fill={`url(#mi-b${(i * 5) % 6})`} />
            <path d="M-4 3q4-6 8-1" fill="none" stroke="#fff" strokeOpacity="0.7" strokeWidth="1.300" strokeLinecap="round" transform={`rotate(${(i * 67) % 360})`} />
          </g>
        ))}
        <path d="M-41-96Q-41-108-30-112V-122H30V-112Q41-108 41-96V-10Q41 0 31 0H-31Q-41 0-41-10z" fill="none" stroke="#fff" strokeWidth="2.600" />
        <path d="M-41-96Q-41-108-30-112V-122H30V-112Q41-108 41-96V-10Q41 0 31 0H-31Q-41 0-41-10z" fill="none" stroke="#5b68b8" strokeOpacity="0.35" strokeWidth="1" />
        <path d="M-33-92V-16M-27-100h0" stroke="#fff" strokeOpacity="0.85" strokeWidth="4.500" strokeLinecap="round" />
        <path d="M33-84V-40" stroke="#fff" strokeOpacity="0.5" strokeWidth="2.600" strokeLinecap="round" />
        <path d="M-27-136H27a3 3 0 013 3v11h-60v-11a3 3 0 013-3z" fill="#d9b48c" />
        <path d="M-30-126H30v4h-60z" fill="#a87e55" opacity="0.4" />
      </svg>
    </div>
  );
}

function Slabs() {
  const docs = useDocs();
  return (
    <div className="rv-docs mi-slabs" data-prop aria-hidden="true">
      {docs.map((d) => (
        <span key={d.title} className={d.here ? 'is-here' : ''} style={{ ['--c' as string]: GLASS[d.dye] }}>
          <b>{d.title}</b>
        </span>
      ))}
    </div>
  );
}

function Tubes() {
  const week = useWeek();
  const most = Math.max(10, ...week.map((s) => s.n));
  return (
    <div className="rv-week mi-tubes" data-prop role="group" aria-label="接下来七天">
      {week.map((s, i) => (
        <div key={i} data-slot={i + 1} style={{ ['--h' as string]: 226 + i * 15 }}>
          <span className="mi-tube" data-land>
            <i style={{ height: `${s.n ? 16 + (s.n / most) * 72 : 0}%` }} key={s.more} className={s.more ? 'is-new' : ''} />
            <b>{s.n || ''}</b>
          </span>
          <small>{s.name}</small>
        </div>
      ))}
    </div>
  );
}

function Desk() {
  return (
    <>
      <div className="rv-floor mi-shelf" />
      <div className="rv-props">
        <Slabs />
        <Jar />
        <Tubes />
      </div>
    </>
  );
}

/** Two steel wires and their clamps. */
function Hold() {
  return (
    <div className="mi-wires" aria-hidden="true">
      <i />
      <i />
    </div>
  );
}

export const MIST: World = {
  id: 'mist',
  hours: true,
  Back,
  Hold,
  Desk,
  flight: {
    ms: 900,
    easing: 'cubic-bezier(0.55, 0, 0.6, 1)',
    thing: '<svg width="36" height="44" viewBox="-18 -24 36 48"><path d="M0-22C4-10 14-2 14 8A14 14 0 01-14 8C-14-2-4-10 0-22z" fill="#8b9af5" fill-opacity=".85" stroke="#fff" stroke-width="1.500"/><path d="M-8 6q1-7 5-11" fill="none" stroke="#fff" stroke-width="2.600" stroke-linecap="round"/></svg>',
    path: (dx, dy) => [
      { transform: 'none' },
      { transform: `translate(${dx * 0.7}px, ${-20}px)`, offset: 0.46 },
      { transform: `translate(${dx}px, ${dy * 0.1}px)`, offset: 0.66 },
      { transform: `translate(${dx}px, ${dy}px)` },
    ],
  },
};
