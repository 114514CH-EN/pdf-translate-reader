/**
 * 工程蓝图: a circuit drawing. The wires are there from the beginning, with gaps in dashed
 * outline; every card that is done puts a part into one of them, and with the last one the
 * current runs. The week is a row of piles sunk into the ground, the days a tower that gets a
 * storey a day, the documents are drawings rolled up.
 */
import { memo, type CSSProperties } from 'react';
import { PICTURE, placed, r1, range, useDocs, useFresh, useLoop, usePlay, useStreak, useWeek, type World } from './kit';
import './circuit.css';

/* The mesh: three columns, six rows, once at the left and once, turned over, at the right.
   A part sits in the middle of a stretch between two nodes. */
const X = [96, 232, 368];
const Y = [168, 268, 368, 468, 568, 668];
type Kind = 'R' | 'C' | 'L' | 'D' | 'LED' | 'V' | 'I' | 'S' | 'LA' | 'Z' | 'F' | 'M';
const KINDS: [Kind, Kind][] = [
  ['V', 'M'], ['R', 'C'], ['LA', 'R'], ['C', 'LED'], ['L', 'I'], ['D', 'R'], ['R', 'L'], ['LED', 'LA'],
  ['S', 'Z'], ['R', 'S'], ['C', 'R'], ['I', 'D'], ['R', 'C'], ['LED', 'V'], ['F', 'LED'], ['L', 'R'], ['Z', 'C'], ['LA', 'L'],
];
/** column, row, across or down, in the order they are put in */
const SEATS: [number, number, 0 | 1][] = [
  [0, 2, 1], [0, 0, 0], [1, 1, 0], [2, 1, 1], [0, 3, 0], [1, 4, 0], [1, 2, 1], [2, 3, 1], [1, 0, 0],
  [0, 5, 0], [0, 0, 1], [1, 3, 1], [1, 5, 0], [2, 0, 1], [0, 4, 1], [1, 0, 1], [2, 4, 1], [0, 2, 0],
];
const SPOTS = SEATS.flatMap(([c, r, down], i) => [0, 1].map((side) => {
  const x = down ? X[c] : (X[c] + X[c + 1]) / 2;
  const y = down ? (Y[r] + Y[r + 1]) / 2 : Y[r];
  return { x: side ? 1600 - x : x, y, down: down === 1, kind: KINDS[i][side] };
}));
/** R1, R2, C1 … as they are put in. */
const NAMES = (() => {
  const n: Record<string, number> = {};
  return SPOTS.map(({ kind }) => {
    const k = kind === 'LED' || kind === 'Z' ? 'D' : kind === 'LA' ? 'LA' : kind;
    n[k] = (n[k] ?? 0) + 1;
    return `${k}${n[k]}`;
  });
})();

/** The signs of the parts, lying down, 60 long; the wires come in at -30 and 30. */
const SIGN: Record<Kind, string> = {
  R: 'M-30 0H-20L-16.700-8-10 8-3.300-8 3.300 8 10-8 16.700 8 20 0H30',
  C: 'M-30 0H-4M-4-12V12M4-12V12M4 0H30',
  L: 'M-30 0H-20a5 6 0 0110 0 5 6 0 0110 0 5 6 0 0110 0 5 6 0 0110 0H30',
  D: 'M-30 0H-9M-9-10V10L9 0zM9-10V10M9 0H30',
  LED: 'M-30 0H-9M-9-10V10L9 0zM9-10V10M9 0H30M1-14l6-8M7-22l-5 1.500M7-22l-1 5M9-11l6-8M15-19l-5 1.500M15-19l-1 5',
  Z: 'M-30 0H-9M-9-10V10L9 0zM5-13l4 3V10l4 3M9 0H30',
  V: 'M-30 0H-14M14 0H30M-14 0a14 14 0 1128 0 14 14 0 11-28 0M-9 0h7M-5.500-3.500v7M3 0h6',
  I: 'M-30 0H-14M14 0H30M-14 0a14 14 0 1128 0 14 14 0 11-28 0M-8 0H8M8 0l-5-4M8 0l-5 4',
  LA: 'M-30 0H-14M14 0H30M-14 0a14 14 0 1128 0 14 14 0 11-28 0M-10-10L10 10M10-10L-10 10',
  M: 'M-30 0H-14M14 0H30M-14 0a14 14 0 1128 0 14 14 0 11-28 0M-6 6V-6L0 2 6-6V6',
  S: 'M-30 0H-14M-12 0a2.200 2.200 0 104.400 0 2.200 2.200 0 10-4.400 0M-8-1.500L11-13M7.600 0a2.200 2.200 0 104.400 0 2.200 2.200 0 10-4.400 0M12 0H30',
  F: 'M-30 0H-16M-16-7H16V7H-16zM-16 0H16M16 0H30',
};

/** Those with a letter or a plus and a minus do not simply lie down on their side. */
const UPRIGHT: Partial<Record<Kind, string>> = {
  V: 'M0-30V-14M0 14V30M-14 0a14 14 0 1128 0 14 14 0 11-28 0M-3.500-6h7M0-9.500v7M-3.500 6h7',
  M: 'M0-30V-14M0 14V30M-14 0a14 14 0 1128 0 14 14 0 11-28 0M-6 6V-6L0 2 6-6V6',
};
const sign = (kind: Kind, down: boolean) => ({ d: (down && UPRIGHT[kind]) || SIGN[kind], transform: down && !UPRIGHT[kind] ? 'rotate(90)' : undefined });

const WIRES = (() => {
  const taken = new Set(SEATS.map((s) => s.join()));
  let d = '';
  const dots: [number, number][] = [];
  const put = (x1: number, y1: number, x2: number, y2: number, gap: boolean) => {
    const [mx, my] = [(x1 + x2) / 2, (y1 + y2) / 2];
    d += !gap ? `M${x1} ${y1}L${x2} ${y2}` : x1 === x2 ? `M${x1} ${y1}V${my - 30}M${x1} ${my + 30}V${y2}` : `M${x1} ${y1}H${mx - 30}M${mx + 30} ${y1}H${x2}`;
  };
  // the stretches without a part: some are wire, some are left out, or it would be a fence
  const open = new Set(['0,1,0', '1,2,0', '1,3,0', '2,2,1', '1,4,1', '0,4,0']);
  range(3).forEach((c) => range(6).forEach((r) => {
    dots.push([X[c], Y[r]]);
    if (c < 2 && !open.has(`${c},${r},0`)) put(X[c], Y[r], X[c + 1], Y[r], taken.has(`${c},${r},0`));
    if (r < 5 && !open.has(`${c},${r},1`)) put(X[c], Y[r], X[c], Y[r + 1], taken.has(`${c},${r},1`));
  }));
  // out to the other half, behind the card
  d += `M368 168H800M368 668H800M368 368H440V318H480`;
  return { d, dots };
})();

/** Charges on their way round one loop of the mesh. */
const loop = (c: number, r1_: number, r2: number): Keyframe[] => {
  const [w, h] = [X[2] - X[c], Y[r2] - Y[r1_]];
  const all = 2 * (w + h);
  const at = (x: number, y: number) => `translate(calc(var(--u) * ${x}), calc(var(--u) * ${y}))`;
  return [
    { transform: at(0, 0), offset: 0 },
    { transform: at(w, 0), offset: w / all },
    { transform: at(w, h), offset: (w + h) / all },
    { transform: at(0, h), offset: (2 * w + h) / all },
    { transform: at(0, 0), offset: 1 },
  ];
};
const ROUND = loop(0, 0, 5);

/** The sheet: a frame with zones, so that one can say “look in C 4”. */
const Sheet = memo(function Sheet() {
  const cols = range(12);
  const rows = 'ABCDEFG'.split('');
  return (
    <g className="cc-sheet">
      <path d="M26 64H1574V716M26 64V716M46 84H1554V716M46 84V716" />
      <path d={cols.slice(1).map((i) => `M${26 + i * 129} 64v20`).join('') + rows.slice(1).map((_, i) => `M26 ${64 + (i + 1) * 96}h20M1554 ${64 + (i + 1) * 96}h20`).join('')} />
      {cols.map((i) => <text key={i} x={r1(26 + i * 129 + 64)} y="78">{i + 1}</text>)}
      {rows.map((t, i) => [36, 1564].map((x) => <text key={`${t}${x}`} x={x} y={64 + i * 96 + 53}>{t}</text>))}
      {/* set out with the compass before anything was drawn */}
      <g className="cc-thin">
        <circle cx="800" cy="470" r="300" />
        <circle cx="800" cy="470" r="236" strokeDasharray="12 5 2 5" />
        <path d="M800 104V716M440 470H1160M588 258L1012 682M1012 258L588 682" strokeDasharray="22 5 3 5" />
        <path d="M534 610a300 300 0 0072 88M1066 610a300 300 0 01-72 88" strokeWidth="1.600" />
      </g>
    </g>
  );
});

function Measure() {
  const { done, total } = usePlay();
  const all = Math.max(done, total, 1);
  const x = r1(96 + (1408 * Math.min(done, all)) / all);
  return (
    <g className="cc-measure">
      <path d="M96 104v30M1504 104v30M96 119H1504" />
      <path d="M96 119l13-4.500v9zM1504 119l-13-4.500v9z" className="is-full" />
      <path d={`M96 119H${x}`} className="cc-got" />
      <path d={`M${x} 109v20`} className="cc-got" />
      <g transform="translate(232 119)">
        <rect x="-92" y="-11" width="184" height="22" className="cc-blank" />
        <text y="5">{total ? `装上 ${done} 个，共 ${all} 个` : `装上 ${done} 个`}</text>
      </g>
    </g>
  );
}

const Parts = memo(function Parts({ done, total, party }: { done: number; total: number; party: boolean }) {
  const n = Math.min(done, SPOTS.length);
  const fresh = useFresh(n);
  const seats = Math.min(SPOTS.length, Math.max(done, total, 1));
  return (
    <>
      <svg {...PICTURE}>
        <g className="cc-wires">
          <path d={WIRES.d} />
          <path d={WIRES.d} transform="matrix(-1 0 0 1 1600 0)" />
          {[0, 1].map((side) => WIRES.dots.map(([x, y], i) => <circle key={`${side}${i}`} cx={side ? 1600 - x : x} cy={y} r="3.600" />))}
        </g>
        {/* what is not in this round has been there for some time */}
        <g className="cc-old">
          {SPOTS.slice(seats).map((s, i) => <g key={i} transform={`translate(${s.x} ${s.y})`}><path {...sign(s.kind, s.down)} /></g>)}
        </g>
        <g className="cc-seats">
          {SPOTS.slice(n, seats).map((s, i) => <rect key={i} x={s.x - (s.down ? 15 : 30)} y={s.y - (s.down ? 30 : 15)} width={s.down ? 30 : 60} height={s.down ? 60 : 30} />)}
        </g>
      </svg>
      {SPOTS.slice(0, n).map((s, i) => {
        const lamp = s.kind === 'LA' || s.kind === 'LED';
        return (
          <div key={i} className={`rv-mark cc-part${s.down ? ' is-down' : ''}${lamp ? ' is-lamp' : ''}${i >= fresh ? ' is-fresh' : ''}${party ? ' is-party' : ''}`} style={{ ...placed(s.x, s.y, 80, 80), ['--turn' as string]: `${(i % 9) * 80}ms` } as CSSProperties}>
            <svg viewBox="-40 -40 80 80">
              {lamp && <circle r="13" className="cc-glow" />}
              <path {...sign(s.kind, s.down)} pathLength="100" />
              <text x={s.down ? (s.x > 800 ? -21 : 21) : 0} y={s.down ? 5 : 32} textAnchor={s.down ? (s.x > 800 ? 'end' : 'start') : 'middle'}>{NAMES[i]}</text>
            </svg>
          </div>
        );
      })}
    </>
  );
});

const Back = memo(function Back() {
  const { done, total, party } = usePlay();
  const n = done ? (party ? 9 : Math.min(3, 1 + Math.floor(done / 4))) : 0;
  const run = useLoop('i', ROUND, n);
  return (
    <>
      <svg {...PICTURE}>
        <Sheet />
        <Measure />
      </svg>
      <Parts done={done} total={total} party={party} />
      <div className={`cc-run${party ? ' is-party' : ''}`} ref={run}>
        {[0, 1].map((side) => (
          <div key={side} className={side ? 'is-over' : ''}>
            {range(n).map((i) => <i key={i} data-sec={party ? 6 : 15} data-late={r1((i * (party ? 6 : 15)) / n)} style={placed(96, 168, 9, 9)} />)}
          </div>
        ))}
      </div>
    </>
  );
});

/* ---------- the lower edge of the sheet ---------- */
/** A tower in elevation: one storey a day, measured at the side. */
function Tower() {
  const streak = useStreak();
  const n = Math.min(10, Math.max(1, streak));
  const h = n > 7 ? 9.4 : 11;
  const top = -6 - n * h;
  return (
    <div className="rv-days cc-tower" data-prop role="img" aria-label={streak > 1 ? `连续 ${streak} 天` : '刚打好地基'} title={streak > 1 ? `你连续复习了 ${streak} 天，它盖到了这么高` : '每天复习，它就会加高一层'}>
      <svg viewBox="-50 -132 100 140">
        <path d="M-50 0H50M-46 0l-4 6M-36 0l-6 8M-26 0l-6 8M-16 0l-6 8M-6 0l-6 8M4 0l-6 8M14 0l-6 8M24 0l-6 8M34 0l-6 8M44 0l-6 8" className="cc-thinner" />
        <path d="M-27 0v-6H27V0" />
        {range(n).map((i) => {
          const y = -6 - i * h;
          const w = 22 - i * 0.7;
          return (
            <g key={i}>
              <path d={`M${-w} ${r1(y)}V${r1(y - h)}H${w}V${r1(y)}`} />
              <path d={`M${-w + 5} ${r1(y - 2)}v${-r1(h - 4.5)}M${-w + 11} ${r1(y - 2)}v${-r1(h - 4.5)}M0 ${r1(y - 2)}v${-r1(h - 4.5)}M${w - 11} ${r1(y - 2)}v${-r1(h - 4.5)}M${w - 5} ${r1(y - 2)}v${-r1(h - 4.5)}`} className="cc-thinner" />
            </g>
          );
        })}
        <path d={`M-9 ${r1(top)}v-6H9v6M0 ${r1(top - 6)}v-13`} />
        <circle cy={r1(top - 20)} r="1.800" className="cc-red" />
        <path d={`M30 0h10M30 ${r1(top)}h10M36 0V${r1(top)}`} className="cc-thinner" />
        <path d={`M36 0l-2-6h4zM36 ${r1(top)}l-2 6h4z`} className="cc-tip" />
        <text x="44" y={r1(top / 2 + 4)} textAnchor="start">{Math.max(1, streak)}</text>
      </svg>
    </div>
  );
}

function Rolls() {
  const docs = useDocs();
  return (
    <div className="rv-docs cc-rolls" data-prop aria-hidden="true">
      {docs.map((d, i) => (
        <span key={d.title} className={d.here ? 'is-here' : ''} style={{ ['--x' as string]: (d.dye * 7 + i * 5) % 21 }}>
          <svg viewBox="0 0 26 26"><path d="M13 1a12 12 0 11-12 12 9 9 0 0118 0 6 6 0 01-12 0 3.500 3.500 0 017 0" /></svg>
          <b>{d.title}</b>
        </span>
      ))}
    </div>
  );
}

function Piles() {
  const week = useWeek();
  const most = Math.max(8, ...week.map((s) => s.n));
  return (
    <div className="rv-week cc-piles" data-prop role="group" aria-label="接下来七天">
      {week.map((s, i) => (
        <div key={i} data-slot={i + 1} className={`${s.n ? 'is-some' : ''}${s.more ? ' is-new' : ''}`}>
          <b>{s.n || ''}</b>
          <i data-land style={{ height: `${s.n ? Math.round(10 + (s.n / most) * 90) : 0}%` }} key={s.more} />
          <small>{s.name}</small>
        </div>
      ))}
    </div>
  );
}

function Desk() {
  return (
    <>
      <div className="rv-floor cc-edge" />
      <div className="rv-props">
        <Rolls />
        <Tower />
        <Piles />
      </div>
    </>
  );
}

/** Two strips of drafting tape. */
function Hold() {
  return (
    <>
      <span className="cc-tape" aria-hidden="true" />
      <span className="cc-tape is-right" aria-hidden="true" />
    </>
  );
}

export const CIRCUIT: World = {
  id: 'circuit',
  hours: false,
  Back,
  Hold,
  Desk,
  flight: {
    ms: 980,
    thing: '<svg width="60" height="44" viewBox="-30 -22 60 44" fill="#11355f" stroke="#edf5fd" stroke-width="1.800" stroke-linejoin="round"><path d="M28-4L-26-20-10 0-22 16z"/><path d="M28-4L-10 0-12 14-3 5" fill="#17406f"/><path d="M-10 0L28-4"/></svg>',
    // a dart: level at first, then its nose goes down
    path: (dx, dy) => [
      { transform: 'none' },
      { transform: `translate(${dx * 0.1}px, ${dy * -0.06}px) rotate(-10deg)`, offset: 0.34 },
      { transform: `translate(${dx * 0.62}px, ${dy * 0.12}px) rotate(12deg)`, offset: 0.68 },
      { transform: `translate(${dx * 0.92}px, ${dy * 0.62}px) rotate(52deg)`, offset: 0.88 },
      { transform: `translate(${dx}px, ${dy}px) rotate(76deg)` },
    ],
  },
};
