/**
 * 有机自然: a garden, and the ground under it. A card that is remembered becomes a seed and goes
 * into the earth, the deeper the later it comes back; every card that is done lets something grow
 * on the meadow. The documents are the layers of the ground, the stump has a ring for every day
 * in a row.
 */
import { memo, useMemo, type CSSProperties, type ReactNode } from 'react';
import { land, moonPath, PICTURE, placed, r1, range, scatter, trace, useDocs, useFresh, useLoop, usePlay, useStreak, useWeek, type View, type World } from './kit';
import { Fall } from './window';
import './garden.css';

const back = (x: number) => 548 - 46 * Math.sin((x + 40) / 250) - 14 * Math.sin(x / 83);
const middle = (x: number) => 612 - 34 * Math.sin((x - 340) / 230) - 11 * Math.sin(x / 71 + 2);
const front = (x: number) => 676 - 20 * Math.sin((x + 520) / 270) - 6 * Math.sin(x / 57);
const TURF = 728;
const turf = (x: number) => TURF - 5 * Math.sin(x / 97) - 3 * Math.sin(x / 31);

/* ---------- what grows ---------- */
const stem = (h: number, bend: number) => `M0 0Q${bend} ${-h * 0.5} 0 ${-h}`;
const leafy = 'M0 0C4-9 16-14 27-10 22 1 10 5 0 0z';
/** Seven plants; each stands on (0, 0). `c`: its colour. */
const PLANTS: ((h: number, c: string) => ReactNode)[] = [
  // daisy
  (h, c) => (
    <>
      <path d={stem(h, 7)} className="ga-stem" />
      <path d={leafy} transform={`translate(2 ${-h * 0.3}) rotate(-14)`} className="ga-green" />
      <path d={leafy} transform={`translate(1 ${-h * 0.18}) scale(-1 1) rotate(-22)`} className="ga-green is-dark" />
      <g transform={`translate(0 ${-h})`}>
        {range(13).map((i) => <ellipse key={i} cy="-12" rx="3.600" ry="9.500" transform={`rotate(${r1((i * 360) / 13)})`} fill={c} />)}
        <circle r="6.500" fill="#d99a35" />
        <path d="M-4-2a5 5 0 016-3" fill="none" stroke="#f3cf7f" strokeWidth="2" strokeLinecap="round" />
      </g>
    </>
  ),
  // lavender
  (h, c) => (
    <>
      {[-1, 0, 1].map((k) => (
        <g key={k} transform={`rotate(${k * 13}) scale(${k ? 0.86 : 1})`}>
          <path d={stem(h, 3)} className="ga-stem" />
          {range(7).map((i) => <path key={i} d={`M0 ${-h * 0.56 - i * h * 0.066}q-7-3-7-9 5 0 7 5 2-5 7-5 0 6-7 9z`} fill={c} opacity={1 - (i % 2) * 0.22} transform={i > 4 ? `translate(0 ${-h * 0.56 - i * h * 0.066}) scale(.8) translate(0 ${h * 0.56 + i * h * 0.066})` : undefined} />)}
        </g>
      ))}
      <path d="M0 0q-10-14-16-26 10 6 16 18 4-14 14-20-4 16-14 28z" className="ga-green" />
    </>
  ),
  // poppy
  (h, c) => (
    <>
      <path d={stem(h, -10)} className="ga-stem" />
      <path d="M0 0q-6-12-20-16 4 4 5 8-6-1-11 0 8 8 26 8z" className="ga-green is-dark" />
      <path d="M0 0q8-14 21-20-3 5-3 9 5-2 10-1-9 11-28 12z" className="ga-green" />
      <g transform={`translate(0 ${-h})`}>
        <path d="M0 5C-20 6-24-10-14-20-8-14-4-16 0-20 4-16 8-14 14-20 24-10 20 6 0 5z" fill={c} />
        <path d="M0 5C-12 4-14-8-6-14 0-8 8-8 8-14 14-6 12 5 0 5z" fill="#3b2a24" opacity="0.26" />
        <path d="M-14-14q-3 7 1 12" fill="none" stroke="#fff" strokeOpacity="0.45" strokeWidth="2.400" strokeLinecap="round" />
      </g>
    </>
  ),
  // fern
  (h) => (
    <>
      {[-1, 1, 0].map((k) => (
        <g key={k} transform={`rotate(${k * 30}) scale(${k ? 0.8 : 1})`} className={k ? 'ga-green is-dark' : 'ga-green'}>
          <path d={`M0 0Q${k * 6} ${-h * 0.5} 0 ${-h}`} fill="none" stroke="currentColor" strokeWidth="2" />
          {range(9).map((i) => { const y = -h * (0.16 + i * 0.09); const w = (1 - i * 0.095) * 21; return <path key={i} d={`M0 ${r1(y)}q${r1(w * 0.5)}-8 ${r1(w)}-7-${r1(w * 0.4)} 7-${r1(w)} 7zM0 ${r1(y)}q-${r1(w * 0.5)}-8-${r1(w)}-7 ${r1(w * 0.4)} 7 ${r1(w)} 7z`} />; })}
        </g>
      ))}
    </>
  ),
  // tulip
  (h, c) => (
    <>
      <path d={stem(h, 5)} className="ga-stem" strokeWidth="3.400" />
      <path d="M0 0C-16-14-18-36-13-52-4-38 0-20 0 0z" className="ga-green" />
      <path d="M0 0C14-12 18-28 15-42 5-32 1-16 0 0z" className="ga-green is-dark" />
      <g transform={`translate(0 ${-h})`}>
        <path d="M0 6C-15 6-16-10-13-25-8-20-5-17-3-14-2-20-1-24 0-28 1-24 2-20 3-14 5-17 8-20 13-25 16-10 15 6 0 6z" fill={c} />
        <path d="M0 6C-7 4-7-14 0-28 7-14 7 4 0 6z" fill="#fff" opacity="0.24" />
      </g>
    </>
  ),
  // toadstools
  (h, c) => (
    <>
      {([[0, 1], [-17, 0.62], [15, 0.72]] as const).map(([x, s]) => (
        <g key={x} transform={`translate(${x} 0) scale(${r1((s * h) / 88 * 100) / 100})`}>
          <path d="M-6 0q3-16 1-34h10q-2 18 1 34z" fill="#f0e4cd" />
          <path d="M2 0q1-16 1-34h2q-2 18 1 34z" fill="#8a7355" opacity="0.3" />
          <path d="M-22-32C-22-52-10-60 0-60S22-52 22-32Q0-24-22-32z" fill={c} />
          <path d="M-22-32Q0-24 22-32 18-28 0-27T-22-32z" fill="#6f5a43" opacity="0.4" />
          <path d="M-14-46q4-8 11-9" fill="none" stroke="#fff" strokeOpacity="0.5" strokeWidth="2.600" strokeLinecap="round" />
        </g>
      ))}
    </>
  ),
  // corn-flower
  (h, c) => (
    <>
      <path d={`${stem(h, -6)}M-2 ${r1(-h * 0.44)}Q12 ${r1(-h * 0.6)} 15 ${r1(-h * 0.74)}`} className="ga-stem" />
      <path d="M0 0q-9-16-10-34 9 14 10 34zM0-6q9-10 11-26-10 8-11 26z" className="ga-green" />
      {([[0, -h, 1], [15, -h * 0.76, 0.62]] as const).map(([x, y, s]) => (
        <g key={x} transform={`translate(${x} ${r1(y)}) scale(${s})`}>
          <path d="M-5 6Q0 12 5 6L4-3H-4z" className="ga-green is-dark" />
          {range(9).map((i) => <path key={i} d="M0 0L-5-17 0-14 5-17z" transform={`rotate(${-84 + i * 21})`} fill={c} opacity={i % 2 ? 0.86 : 1} />)}
          <circle cy="-3" r="4" fill="#4d4474" />
        </g>
      ))}
    </>
  ),
];
const DYES = ['#f7f1e3', '#8f86b8', '#c8553d', '#d98f5c', '#e0a35a', '#b8674c', '#5f7fa8', '#c97f8f'];
const PLACES = (() => {
  const r = scatter(43);
  const at = [236, 1310, 356, 1200, 470, 1420, 120, 1090, 580, 1500, 296, 1254, 690, 990, 410, 1140, 176, 1366, 524, 1040, 640, 900, 70, 1550, 750, 830, 330, 1460, 442, 1180, 610, 960, 206, 1280];
  // (not in front of the stump)
  const free = (x: number) => (x > 222 && x < 376 ? (x < 300 ? x - 84 : x + 74) : x);
  return at.map((x, i) => ({ x: r1(free(x) + r() * 26 - 13), h: r1(62 + r() * 58), k: (i * 3 + (i >> 2)) % PLANTS.length, c: DYES[(i * 5 + (i >> 1)) % DYES.length], s: r1((0.92 + r() * 0.42) * 100) / 100, sec: r1(5 + r() * 5), late: r1(r() * 9), drop: r1(r() * 22) }));
})();

const SWAY: Keyframe[] = [{ transform: 'rotate(-1.8deg)' }, { transform: 'rotate(2deg)', offset: 0.5 }, { transform: 'rotate(-1.8deg)' }];

const Meadow = memo(function Meadow({ done, total, party }: { done: number; total: number; party: boolean }) {
  const n = Math.min(done, PLACES.length);
  const fresh = useFresh(n);
  const box = useLoop('.ga-sway', SWAY, n);
  return (
    <div ref={box}>
      {PLACES.slice(0, Math.max(n, Math.min(total, PLACES.length))).map((p, i) => (
        <div key={i} className="ga-spot" style={{ ...placed(p.x, turf(p.x) + 8 + p.drop - 85, 120, 170), zIndex: Math.round(p.drop) }}>
          {i < n ? (
            <div className={`rv-mark ga-plant${i >= fresh ? ' is-fresh' : ''}${party ? ' is-party' : ''}`} style={{ ['--turn' as string]: `${(i * 90) % 1100}ms` } as CSSProperties}>
              <svg viewBox="-60 -165 120 170" className="ga-sway" data-sec={p.sec} data-late={p.late}>
                <g transform={`scale(${p.s})`}>{PLANTS[p.k](p.h, p.c)}</g>
              </svg>
            </div>
          ) : (
            <svg viewBox="-60 -165 120 170">
              <path d="M0 0V-9M0-8C-9-8-12-14-11-18-4-18 0-14 0-8zM0-8C8-7 12-11 12-16 5-17 1-14 0-8z" className="ga-seedling" />
            </svg>
          )}
        </div>
      ))}
    </div>
  );
});

/** Rows of little strokes on a hill, as printed on cloth. */
function weave(f: (x: number) => number, seed: number, rows: number, gap: number, kind: number): string {
  const r = scatter(seed);
  let d = '';
  for (let k = 0; k < rows; k += 1)
    for (let x = (k % 2) * gap * 0.5 - 10; x < 1610; x += gap) {
      const y = f(x) + 20 + k * 21 + r() * 5;
      d += kind === 0 ? `M${r1(x)} ${r1(y)}q5-9 10 0` : kind === 1 ? `M${r1(x)} ${r1(y)}l4-9 4 9` : `M${r1(x)} ${r1(y)}v-7m-4 1l4 6 4-6`;
    }
  return d;
}

const Back = memo(function Back({ sky }: View) {
  const { done, total, party } = usePlay();
  const { hour } = sky;
  const at = { x: 160 + sky.way * 1280, y: 440 - Math.sin(Math.PI * sky.way) * 280 };
  const cloth = useMemo(() => [weave(back, 3, 3, 34, 0), weave(middle, 5, 4, 42, 2), weave(front, 8, 3, 50, 1)], []);
  const trees = useMemo(() => {
    const r = scatter(15);
    return range(15).map((i) => { const x = i * 112 + r() * 60 - 20; return { x: r1(x), y: r1(back(x) + 10), s: r1((0.62 + r() * 0.6) * 100) / 100, k: i % 3 }; });
  }, []);
  return (
    <>
      <svg {...PICTURE}>
        <g transform={`translate(${r1(at.x)} ${r1(at.y)})`}>
          {hour === 'night' ? (
            <>
              <circle r="58" className="ga-moon-dark" />
              <path d={moonPath(58, sky.moon)} className="ga-moon" />
            </>
          ) : (
            <>
              {[176, 138, 104].map((r, i) => <circle key={r} r={r} className="ga-ring" opacity={0.2 + i * 0.12} />)}
              <circle r="72" className="ga-sun" />
            </>
          )}
        </g>
        <g className="ga-clouds">
          <path d="M150 236q-30 0-30-20t30-20q4-26 34-26 24 0 32 18 10-10 26-6 20 6 18 24 26 0 26 16t-26 14z" />
          <path d="M1236 178q-24 0-24-16t24-16q4-20 28-20 20 0 26 14 10-8 22-4 16 5 14 19 22 0 22 12t-22 11z" />
          <path d="M700 130q-20 0-20-13t20-13q3-17 22-17 16 0 22 12 8-6 18-3 13 4 11 15 18 0 18 10t-18 9z" opacity="0.7" />
        </g>
        <path d={land(back)} className="ga-hill is-back" />
        <path d={cloth[0]} className="ga-cloth" />
        <g>
          {trees.map((t, i) => (
            <g key={i} transform={`translate(${t.x} ${t.y}) scale(${t.s})`}>
              <path d="M-2.500 0V-34h5V0z" className="ga-bark" />
              {t.k === 0 && <path d="M0-104C20-84 24-52 18-34 10-22-10-22-18-34-24-52-20-84 0-104z" className="ga-crown" />}
              {t.k === 1 && <path d="M0-88a30 30 0 0124 46 22 22 0 01-48 0A30 30 0 010-88z" className="ga-crown is-2" />}
              {t.k === 2 && <path d="M0-92Q32-56 27-32 14-22 0-26-14-22-27-32-32-56 0-92z" className="ga-crown is-3" />}
              <path d="M0-26V-74M0-42l10-11M0-52l-9-10M0-62l7-8" className="ga-rib" />
            </g>
          ))}
        </g>
        <path d={land(middle)} className="ga-hill is-middle" />
        <path d={cloth[1]} className="ga-cloth" />
        <path d={land(front)} className="ga-hill is-front" />
        <path d={cloth[2]} className="ga-cloth" />
      </svg>
      {sky.falling && <Fall kind={sky.falling} many={0.8} />}
      <Meadow done={done} total={total} party={party} />
    </>
  );
});

/* ---------- under the ground ---------- */
const BLADES = (() => {
  const r = scatter(97);
  let d = '';
  for (let x = -4; x < 1606; x += 6 + r() * 6) d += `M${r1(x)} ${r1(turf(x) + 7)}q${r1(r() * 4 - 2)}-${r1(8 + r() * 8)} ${r1(r() * 12 - 6)}-${r1(13 + r() * 15)} 3 ${r1(10 + r() * 6)} 3 ${r1(14 + r() * 13)}z`;
  return d;
})();
const STONES = (() => {
  const r = scatter(63);
  return range(34).map(() => ({ x: r1(r() * 1600), y: r1(TURF + 34 + r() * 130), a: r1(3 + r() * 9), b: r1(2.4 + r() * 5), t: r1(r() * 180), o: r1((0.12 + r() * 0.22) * 100) / 100 }));
})();

function Stump() {
  const streak = useStreak();
  const n = Math.max(1, Math.min(22, streak));
  return (
    <div className="rv-days ga-stump" data-prop role="img" aria-label={streak > 1 ? `连续 ${streak} 天` : '第一圈年轮'} title={streak > 1 ? `连续复习一天就多一圈年轮，已经有 ${streak} 圈了` : '每天复习，树桩就多一圈年轮'}>
      <svg viewBox="-62 -92 124 150">
        <path d="M-42-60C-42-26-46-8-58 6-44 4-38 2-32-2-34 14-40 30-52 44-36 34-24 18-20 2-14 6-8 8-2 6 0 24-4 40-10 54 6 40 12 22 12 4 18 6 24 4 28 0 32 16 40 30 54 40 44 24 38 10 38-4 46 0 52 2 60 2 48-10 42-28 42-60z" className="ga-stump-bark" />
        <path d="M-32-46q2 22-4 38M-18-40q0 20-2 34M-4-38q2 18 0 34M12-38q0 20 4 34M28-44q0 20 6 34" fill="none" stroke="#3f2c20" strokeOpacity="0.4" strokeWidth="2.200" strokeLinecap="round" />
        <path d="M-52-58C-54-48-46-40-36-44M44-54q12 2 14 12" fill="none" className="ga-moss" strokeWidth="7" strokeLinecap="round" />
        <ellipse cy="-61" rx="42" ry="20" fill="#e6cba2" />
        <ellipse cy="-61" rx="42" ry="20" fill="none" stroke="#6e4f38" strokeWidth="4" />
        {range(n).map((i) => { const k = ((i + 1) / (n + 1)) * 38; return <ellipse key={i} cx={r1(-3 + i * 0.12)} cy={r1(-62 + i * 0.05)} rx={r1(k)} ry={r1(k * 0.47)} fill="none" stroke={i === n - 1 ? '#c8553d' : '#a87b50'} strokeWidth={n > 14 ? 0.9 : 1.300} />; })}
        <path d="M14-62L39-54M-6-66L-26-75" stroke="#a87b50" strokeWidth="1" strokeOpacity="0.7" />
      </svg>
    </div>
  );
}

const EARTH = ['#8d6a4a', '#75553b', '#9a7350', '#684a34', '#86603f', '#7b5b45'];
function Layers() {
  const docs = useDocs();
  return (
    <div className="rv-docs ga-layers" data-prop aria-hidden="true">
      {docs.map((d, i) => (
        <span key={d.title} className={d.here ? 'is-here' : ''} style={{ ['--c' as string]: EARTH[(d.dye + i) % 6] }}>
          {d.here && (
            <svg viewBox="-14 -14 28 28">
              <path d="M11 1A11 11 0 11-1-10 8.500 8.500 0 016.500-1 6.500 6.500 0 01-1 5 4.600 4.600 0 01-5-1 3 3 0 01-1-3.500" fill="none" stroke="#fff3d6" strokeWidth="3" strokeLinecap="round" />
              <path d="M8 7l3 3M1 10v4M-6 8l-3 4M-10 2l-4 1" stroke="#fff3d6" strokeWidth="1.600" strokeLinecap="round" />
            </svg>
          )}
          <b>{d.title}</b>
        </span>
      ))}
    </div>
  );
}

const SEED = '<path d="M0-9C6-5 8 1 5 7 2 10-2 10-5 7-8 1-6-5 0-9z" fill="#e9c98d"/><path d="M0-9C6-5 8 1 5 7 3 9 1 9.500 0 9.500 4 2 3-4 0-9z" fill="#b98a4c"/>';
const HEAP = [[0, 4], [-9, 5], [9, 5], [-5, -4], [5, -4], [13, -2], [-13, -2]];
function Burrows() {
  const week = useWeek();
  return (
    <div className="rv-week ga-week" data-prop role="group" aria-label="接下来七天">
      {week.map((s, i) => (
        <div key={i} data-slot={i + 1} className={s.n ? 'is-some' : ''} style={{ ['--d' as string]: i }}>
          <small>{s.name}</small>
          <span className="ga-shaft" />
          <svg viewBox="-22 -17 44 34" data-land key={s.more} className={s.more ? 'is-new' : ''}>
            <path d="M-20 0C-20-11-10-15 1-15S21-9 20 2 10 15-1 15-20 10-20 0z" className="ga-hole" />
            {HEAP.slice(0, Math.min(7, s.n)).map(([x, y], k) => <g key={k} transform={`translate(${x} ${y}) rotate(${(k * 67) % 90 - 45}) scale(.72)`} dangerouslySetInnerHTML={{ __html: SEED }} />)}
          </svg>
          <b>{s.n || ''}</b>
        </div>
      ))}
    </div>
  );
}

function Desk() {
  return (
    <>
      <svg {...PICTURE} className="sc-view" aria-hidden="true">
        <path d={`${trace(turf, 0, 1600, 10)}V910H0z`} className="ga-soil is-0" />
        <path d={`${trace((x) => TURF + 46 + 7 * Math.sin(x / 120) + 3 * Math.sin(x / 37), 0, 1600, 10)}V910H0z`} className="ga-soil is-1" />
        <path d={`${trace((x) => TURF + 104 + 9 * Math.sin(x / 150 + 2) + 3 * Math.sin(x / 43), 0, 1600, 10)}V910H0z`} className="ga-soil is-2" />
        {STONES.map((s, i) => <ellipse key={i} cx={s.x} cy={s.y} rx={s.a} ry={s.b} transform={`rotate(${s.t} ${s.x} ${s.y})`} fill="#f3e3c4" opacity={s.o} />)}
        <g className="ga-roots">
          {[470, 610, 1010, 1130].map((x, i) => <path key={x} d={`M${x} ${TURF + 4}q${i % 2 ? 9 : -9} 18-2 34t-8 26M${x} ${TURF + 12}q14 10 16 26M${x} ${TURF + 16}q-14 8-18 22`} />)}
        </g>
        <path d="M1000 868q9-10 18 0t18 0 18 0" className="ga-worm" />
        <path d="M1000 868q9-10 18 0t18 0 18 0" className="ga-worm is-light" />
        <path d={BLADES} className="ga-grass" />
      </svg>
      <div className="rv-props">
        <Layers />
        <Stump />
        <Burrows />
      </div>
    </>
  );
}

/** A branch; the card hangs from it by two loops of string. */
function Hold() {
  const { leaves, bark } = useMemo(() => {
    const r = scatter(25);
    const y = (x: number) => 40 + 9 * Math.sin(x / 150) + 5 * Math.sin(x / 61);
    const up = trace(y, -40, 1240, 20);
    const down = range(65).map((i) => 1240 - i * 20).map((x) => `L${x} ${r1(y(x) + 9 + 4 * Math.sin(x / 97) - Math.abs(x - 600) / 190)}`).join('');
    return {
      bark: `${up}${down}z`,
      leaves: range(46).map((i) => {
        const x = -20 + i * 27.5 + r() * 14;
        const side = i % 2 ? 1 : -1;
        return { x: r1(x), y: r1(y(x) + (side > 0 ? 7 : 2)), a: r1((side > 0 ? 62 : -118) + r() * 56 - 28 + (x < 600 ? 0 : 0)), s: r1((0.74 + r() * 0.62) * 100) / 100, k: i % 3, near: Math.abs(x - 600) < 330 && side > 0 };
      }).filter((l) => !l.near),
    };
  }, []);
  return (
    <div className="ga-branch" aria-hidden="true">
      <svg viewBox="0 0 1200 90" width="1200" height="90">
        {leaves.map((l, i) => (
          <g key={i} transform={`translate(${l.x} ${l.y}) rotate(${l.a}) scale(${l.s})`} className={`ga-leaf is-${l.k}`}>
            <path d="M0 0C6-13 24-16 40-2 26 12 8 11 0 0z" />
            <path d="M2-.5Q20-4 36-2M12-2l5-6M20-3l5-6M13-1l7 5M22-2l6 4" className="ga-vein" />
          </g>
        ))}
        <path d={bark} className="ga-wood" />
        <path d="M20 47q60 5 120-3M260 38q80-8 150 6M640 50q90 3 170-10M960 34q80-6 160 4" fill="none" stroke="#fff" strokeOpacity="0.2" strokeWidth="1.600" strokeLinecap="round" />
      </svg>
      {[-1, 1].map((k) => (
        <svg key={k} className={`ga-loop is-${k < 0 ? 'left' : 'right'}`} viewBox="-20 -62 40 78" width="40" height="78">
          <path d="M-5 6C-9-12-8-34-5-52M5 6C9-12 8-34 5-52" fill="none" stroke="#7d5f3c" strokeWidth="4.200" />
          <path d="M-5 6C-9-12-8-34-5-52M5 6C9-12 8-34 5-52" fill="none" stroke="#dcb887" strokeWidth="2.600" strokeDasharray="3.400 1.600" />
          <path d="M-9-40H9M-9-45H9M-9-50H9" stroke="#7d5f3c" strokeWidth="5" strokeLinecap="round" />
          <path d="M-9-40H9M-9-45H9M-9-50H9" stroke="#dcb887" strokeWidth="3" strokeLinecap="round" />
          <circle cy="8" r="6" fill="#6b5540" />
          <path d="M-4.500 5q4.500 5 9 0" fill="none" stroke="#dcb887" strokeWidth="3" />
        </svg>
      ))}
    </div>
  );
}

export const GARDEN: World = {
  id: 'garden',
  hours: true,
  Back,
  Hold,
  Desk,
  flight: {
    ms: 980,
    easing: 'cubic-bezier(0.45, 0, 0.55, 1)',
    // a winged seed, turning as it comes down
    thing: '<svg width="56" height="56" viewBox="-28 -28 56 56"><path d="M2 2C8-16 20-26 27-24 28-12 18 2 4 6z" fill="#d9a45c"/><path d="M4 4Q14-8 24-21M6 4Q16-2 23-12" fill="none" stroke="#a87038" stroke-width="1.200"/><path d="M-2-2C-8 16-20 26-27 24-28 12-18-2-4-6z" fill="#c98f45"/><path d="M-4-4Q-14 8-24 21" fill="none" stroke="#8d5c2b" stroke-width="1.200"/><circle r="6.500" fill="#7a4f2a"/></svg>',
    path: (dx, dy) => [
      { transform: 'none' },
      { transform: `translate(${dx * 0.3}px, ${-10}px) rotate(200deg)`, offset: 0.36 },
      { transform: `translate(${dx * 0.92}px, ${dy * 0.44}px) rotate(620deg)`, offset: 0.7 },
      { transform: `translate(${dx}px, ${dy}px) rotate(1080deg)` },
    ],
  },
};
