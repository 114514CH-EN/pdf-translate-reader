/**
 * 电子墨水: a plate in an old book. Ink on paper and nothing that moves. The hills are cut in
 * lines, the sun tells the time, every card that is done is one stroke of 正, and what stands on
 * the desk elsewhere is a figure with a caption here.
 */
import { memo } from 'react';
import { hands, PICTURE, r1, range, useDocs, usePlay, useStreak, useWeek, type View, type World } from './kit';
import './plate.css';

/** Hills cut in lines, the nearer ones in front: every line follows the slope, and is heavier on
 *  the side away from the light. */
function engraving() {
  const humps: [number, number, number, number][] = [
    // middle, width, height, how far back (0 … 1)
    [190, 120, 116, 0.12], [420, 170, 74, 0.3], [40, 150, 60, 0.55], [700, 150, 40, 0.2], [980, 170, 66, 0.14], [1210, 120, 128, 0.18], [1330, 80, 70, 0.32],
    [1470, 170, 92, 0.42], [1120, 210, 44, 0.62], [300, 200, 38, 0.78], [820, 260, 26, 0.7], [1560, 140, 40, 0.8],
  ];
  const n = 50;
  return range(n).map((k) => {
    const deep = k / (n - 1);
    const base = 566 + deep ** 1.25 * 150;
    const f = (x: number) => {
      let h = 0;
      for (const [m, w, high, at] of humps) h += high * Math.exp(-(((x - m) / w) ** 2)) * Math.exp(-(((deep - at) / 0.13) ** 2));
      return base - h - 1.6 * Math.sin(x / 41 + k * 1.7) - 1.1 * Math.sin(x / 17 + k * 2.3);
    };
    let line = '';
    let heavy = '';
    let steep = '';
    let on = false;
    let very = false;
    for (let x = -10; x <= 1610; x += 9) {
      const y = f(x);
      line += `${line ? 'L' : 'M'}${x} ${r1(y)}`;
      const slope = f(x + 9) - y;
      if (slope > 0.75) heavy += `${on ? 'L' : 'M'}${x} ${r1(y)}`;
      if (slope > 1.9) steep += `${very ? 'L' : 'M'}${x} ${r1(y)}`;
      on = slope > 0.75;
      very = slope > 1.9;
    }
    return { line, heavy, steep, w: r1((0.5 + deep * 0.42) * 10) / 10 };
  });
}
const HILLS = engraving();

/** A tree drawn with the pen. */
function Fir({ x, y, s }: { x: number; y: number; s: number }) {
  const twigs = range(11).map((i) => {
    const w = 3 + i * 1.9;
    const t = -60 + i * 5.2;
    return `M${r1(-w)} ${r1(t + 3 + (i % 2))}Q${r1(-w * 0.4)} ${r1(t + 1)} 0 ${r1(t - 3)}Q${r1(w * 0.4)} ${r1(t + 1)} ${r1(w)} ${r1(t + 4 - (i % 2))}`;
  }).join('');
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M0-68L-23 0H23z" className="pl-paper" />
      <path d={`M0-68V6${twigs}`} className="pl-line" />
    </g>
  );
}

const Back = memo(function Back({ now }: View) {
  const { h, m } = hands(now);
  const sun = { x: 262, y: 300 };
  const rays = range(48).map((i) => {
    const a = (i * Math.PI) / 24;
    const [p, q] = [66, i % 4 === 0 ? 116 : i % 2 ? 84 : 98];
    return `M${r1(Math.cos(a) * p)} ${r1(Math.sin(a) * p)}L${r1(Math.cos(a) * q)} ${r1(Math.sin(a) * q)}`;
  }).join('');
  return (
    <>
      <svg {...PICTURE}>
        <g transform={`translate(${sun.x} ${sun.y})`}>
          <path d={rays} className="pl-line" />
          <circle r="57" className="pl-line pl-paper" />
          <circle r="52" className="pl-line" />
          {range(60).map((i) => <path key={i} d={`M0-${i % 5 ? 49 : 45}V-52`} transform={`rotate(${i * 6})`} className={i % 5 ? 'pl-line' : 'pl-line is-heavy'} />)}
          {['XII', 'III', 'VI', 'IX'].map((t, i) => <text key={t} x={[0, 33, 0, -33][i]} y={[-29, 5, 39, 5][i]} className="pl-roman">{t}</text>)}
          <g className="sc-clock">
            <path d="M-2 6L0-25 2 6z" transform={`rotate(${h})`} className="pl-ink" />
            <path d="M-1.300 8L0-41 1.300 8z" transform={`rotate(${m})`} className="pl-ink" />
            <circle r="3" className="pl-ink" />
          </g>
          <text y="150" className="pl-caption"><tspan fontWeight="600">图一</tspan>{`　${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`}</text>
        </g>
        <path d="M1120 214q20-9 44-3 14-16 38-10 16-14 34 0 22-6 34 8 24-6 38 7M1140 222q30-8 60-2t62-2 58 3M466 176q14-7 28-2 12-10 26-3 14-6 22 6M480 183q22-5 50 0" className="pl-line" />
        <path d="M1130 300q6-7 12 0 6-7 12 0M1166 284q5-6 10 0 5-6 10 0M1158 314q4-5 8 0 4-5 8 0" className="pl-line" />
        {HILLS.slice(0, 22).map((l, i) => (
          <g key={i}>
            <path d={`${l.line}V910H-10z`} className="pl-paper" />
            <path d={l.line} className="pl-line" style={{ strokeWidth: l.w }} />
            <path d={l.heavy} className="pl-line" style={{ strokeWidth: l.w * 1.8 }} />
            <path d={l.steep} className="pl-line" style={{ strokeWidth: l.w * 3.3 }} />
          </g>
        ))}
        <Fir x={332} y={624} s={0.62} />
        <Fir x={352} y={628} s={0.8} />
        <Fir x={1078} y={626} s={0.7} />
        <Fir x={1104} y={630} s={0.9} />
        {HILLS.slice(22).map((l, i) => (
          <g key={i}>
            <path d={`${l.line}V910H-10z`} className="pl-paper" />
            <path d={l.line} className="pl-line" style={{ strokeWidth: l.w }} />
            <path d={l.heavy} className="pl-line" style={{ strokeWidth: l.w * 1.8 }} />
            <path d={l.steep} className="pl-line" style={{ strokeWidth: l.w * 3.3 }} />
          </g>
        ))}
        <Fir x={120} y={706} s={1.15} />
        <Fir x={154} y={712} s={0.86} />
        <Fir x={1444} y={704} s={1.2} />
        <Fir x={1482} y={712} s={0.92} />
        <g transform="translate(790 676)">
          <path d="M-46 6Q0 22 46 6L38 24Q0 34-38 24z" className="pl-paper pl-line is-heavy" />
          <path d="M0 8V-74M0-70Q36-46 34-6 14-2 0 2zM0-62Q-26-40-28-6-12-4 0 0z" className="pl-paper pl-line" />
          <path d="M8-58l0 56M16-50V-4M24-38V-6M-8-50V-4M-16-38V-6M-32 14Q0 25 32 14M-64 36q14-4 28 0t28 0 28 0 28 0 26-2M-40 44q14-4 28 0t28 0 30-1" className="pl-line" />
        </g>
      </svg>
      <Tally />
      <div className="pl-frame" />
    </>
  );
});

/** 正 has five strokes: horizontal, down, the short one, the left one, the long one at the bottom. */
const STROKES = [
  'M9 14C24 10.500 52 9 71 10.500L73.500 15C54 13 28 14.500 12 18.500z',
  'M38 13L43.500 15C42.500 32 42.500 52 43.500 71L37 72C38.500 52 39 32 38 13z',
  'M43 38C51 36.500 60 36 67 36.500L69.500 41C61 40.500 52 41 43 42.500z',
  'M19 37L25 39.500C23.500 50 23.500 61 24.500 71.500L17.500 72.500C19.500 60 20 48 19 37z',
  'M3 70C26 65.500 58 65 78 67.500L81 73C58 70 28 71 6 75.500z',
];
function Tally() {
  const { done, total } = usePlay();
  const cells = Math.max(1, Math.min(12, Math.ceil(Math.max(done, total) / 5)));
  return (
    <div className="pl-tally" style={{ ['--cols' as string]: cells > 6 ? 4 : cells > 2 ? 3 : cells }}>
      <div>
        {range(cells).map((c) => (
          <svg key={c} viewBox="0 0 84 84">
            {STROKES.map((d, i) => (c * 5 + i < done ? <path key={i} d={d} className="rv-mark pl-ink" /> : c * 5 + i < total ? <path key={i} d={d} className="pl-ghost" /> : null))}
          </svg>
        ))}
      </div>
      <p>
        <i>图二</i>
        <span>{`这一轮做完的 ${done} 张`}</span>
      </p>
    </div>
  );
}

/* ---------- figures at the foot of the page ---------- */
/** A pressed plant, a pair of leaves longer every few days. */
function Herb() {
  const streak = useStreak();
  const pairs = streak < 2 ? 1 : streak < 4 ? 2 : streak < 7 ? 3 : streak < 14 ? 4 : 5;
  const top = -14 - pairs * 21;
  return (
    <div className="rv-days pl-herb" data-prop role="img" aria-label={streak > 1 ? `连续 ${streak} 天` : '刚发芽'} title={streak > 1 ? `你连续复习了 ${streak} 天，它长到了这么高` : '每天复习，它就会长高'}>
      <svg viewBox="-50 -138 100 146">
        <path d={`M0 0Q${pairs % 2 ? 5 : -5} ${top / 2} 0 ${top}`} className="pl-line is-heavy" />
        {range(pairs).map((i) => {
          const y = -12 - i * 21;
          const s = 1.06 - i * 0.12;
          return [1, -1].map((w) => (
            <g key={`${i}${w}`} transform={`translate(0 ${y - (w < 0 ? 7 : 0)}) scale(${r1(s * 10) / 10 * w} ${r1(s * 10) / 10})`}>
              <path d="M0 0C5-15 22-22 39-16 34 1 15 8 0 0z" className="pl-paper pl-line" />
              <path d="M0 0Q18-9 37-15M8-4l3-9M15-7l4-9M22-10l5-7M10-4l8 5M17-7l9 3M25-10l7 0" className="pl-line" />
            </g>
          ));
        })}
        {streak >= 7 ? (
          <g transform={`translate(0 ${top - 6})`}>
            {range(8).map((a) => <path key={a} d="M0 0C-6-7-5-17 0-20 5-17 6-7 0 0M0-6V-16" transform={`rotate(${a * 45})`} className="pl-paper pl-line" />)}
            <circle r="5" className="pl-ink" />
          </g>
        ) : (
          <path d={`M0 ${top}q-7-9 0-18 7 9 0 18m0-3v-10`} className="pl-paper pl-line" />
        )}
        <path d="M0 0q-8 3-14 1M0 0q3 5 0 8M0 0q9 2 15 0M-5 1q-3 4-8 5M6 1q2 4 7 5" className="pl-line" />
      </svg>
    </div>
  );
}

function Sources() {
  const docs = useDocs();
  return (
    <div className="rv-docs pl-docs" data-prop aria-hidden="true">
      <h4>参考书目</h4>
      {docs.map((d, i) => (
        <span key={d.title} className={d.here ? 'is-here' : ''}>
          <i>{i + 1}</i>
          <b>{d.title}</b>
        </span>
      ))}
    </div>
  );
}

function Table() {
  const week = useWeek();
  return (
    <div className="rv-week pl-week" data-prop role="group" aria-label="接下来七天">
      {week.map((s, i) => (
        <div key={i} data-slot={i + 1}>
          <small>{s.name}</small>
          <svg viewBox="0 0 40 46" aria-hidden="true">
            {range(Math.min(10, s.n)).map((k) => <path key={k} d={`M${6 + (k % 5) * 7} ${k < 5 ? 25 : 45}v-18`} className={k >= s.n - s.more ? 'pl-line is-new' : 'pl-line'} />)}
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
      <div className="rv-floor pl-foot" />
      <div className="rv-props">
        <Sources />
        <Herb />
        <Table />
      </div>
    </>
  );
}

/** A paper clip. */
function Hold() {
  return (
    <svg className="pl-clip" viewBox="0 0 34 78" width="34" height="78" aria-hidden="true">
      <path d="M24 30V62a7 7 0 01-14 0V18a10 10 0 0120 0V66" fill="none" stroke="var(--panel)" strokeWidth="6.500" strokeLinecap="round" transform="translate(-3)" />
      <path d="M24 30V62a7 7 0 01-14 0V18a10 10 0 0120 0V66" className="pl-line" style={{ strokeWidth: 2.6 }} transform="translate(-3)" />
    </svg>
  );
}

export const PLATE: World = {
  id: 'plate',
  hours: false,
  Back,
  Hold,
  Desk,
  // (nothing flies here: with this theme a card is simply where it goes)
  flight: { ms: 1, path: () => [{ transform: 'none' }, { transform: 'none' }] },
};
