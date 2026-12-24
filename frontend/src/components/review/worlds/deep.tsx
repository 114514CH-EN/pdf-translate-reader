/**
 * OLED: the deep sea. The screen stays dark; everything that is there makes its own light. Every
 * card that is done is a jellyfish, the week is a row of shells with pearls in them, the coral
 * grows with the days in a row, and the documents are messages in bottles.
 */
import { memo, useMemo, type CSSProperties } from 'react';
import { PICTURE, placed, r1, range, scatter, useDocs, useFresh, useLoop, usePlay, useStreak, useWeek, type View, type World } from './kit';
import './deep.css';

const bed = (x: number) => 752 - 16 * Math.sin((x + 150) / 210) - 7 * Math.sin(x / 58);

const DRIFT: Keyframe[] = [
  { transform: 'translate(0, 0)' },
  { transform: 'translate(calc(SWAY * 1px), 46vh)' },
  { transform: 'translate(calc(SWAY * -0.6px), 92vh)' },
];
const PASS: Keyframe[] = [
  { transform: 'translate(0, 0) rotate(3deg)', offset: 0 },
  { transform: 'translate(calc(var(--u) * -1150), calc(var(--u) * -70)) rotate(-2deg)', offset: 0.32 },
  { transform: 'translate(calc(var(--u) * -2400), calc(var(--u) * 20)) rotate(4deg)', offset: 0.62 },
  { transform: 'translate(calc(var(--u) * -2400), calc(var(--u) * 20)) rotate(4deg)', offset: 1 },
];
const FLOAT: Keyframe[] = [
  { transform: 'translate(0, 0) rotate(-2.5deg)' },
  { transform: 'translate(calc(SWAY * 0.5px), calc(var(--u) * -17)) rotate(1.5deg)', offset: 0.3 },
  { transform: 'translate(calc(SWAY * 1px), calc(var(--u) * -6)) rotate(3deg)', offset: 0.6 },
  { transform: 'translate(0, 0) rotate(-2.5deg)' },
];
const PULSE: Keyframe[] = [
  { transform: 'none' },
  { transform: 'scale(1.09, 0.9)', offset: 0.18 },
  { transform: 'scale(0.93, 1.08)', offset: 0.42 },
  { transform: 'none' },
];
const RISE: Keyframe[] = [
  { transform: 'translate(0, 0) scale(0.6)', opacity: 0 },
  { transform: 'translate(calc(SWAY * 0.4px), -12vh)', opacity: 0.8, offset: 0.2 },
  { transform: 'translate(calc(SWAY * -0.4px), -62vh) scale(1.2)', opacity: 0 },
];

const HUES = ['#6fe0b2', '#74d3f2', '#b59cff', '#ff9ecb', '#9af0d0'];
/** Where they float: beside the cards, near and far. */
const SPOTS = (() => {
  const r = scatter(83);
  const cells: [number, number][] = [
    [330, 250], [1270, 300], [190, 420], [1410, 190], [390, 520], [1220, 520], [150, 200], [1450, 440], [270, 610], [1340, 630],
    [430, 150], [1160, 140], [80, 560], [1530, 580], [500, 640], [1080, 650], [240, 320], [1330, 410], [60, 330], [1540, 290],
    [660, 600], [930, 610], [120, 680], [1470, 700], [350, 380], [1190, 400], [780, 660], [560, 540], [1020, 540], [860, 560],
  ];
  return cells.map(([x, y], i) => ({ x: r1(x + r() * 40 - 20), y: r1(y + r() * 40 - 20), s: r1((0.62 + r() * 0.72) * 10) / 10, c: HUES[(i * 2 + (i >> 2)) % HUES.length], sway: Math.round(r() * 26 - 13), sec: r1(9 + r() * 7), late: r1(r() * 12), kind: i % 4 === 3 ? 1 : i % 7 === 5 ? 2 : 0 }));
})();

function Jelly({ c, id, kind, sec }: { c: string; id: string; kind: number; sec: number }) {
  if (kind === 2)
    return (
      <svg viewBox="-34 -28 68 104" className="de-body" data-sec={sec} data-late={sec * 0.7}>
        <ellipse cy="4" rx="21" ry="27" fill={`url(#${id})`} stroke={c} strokeWidth="1.300" />
        {[-14, -5, 5, 14].map((x) => <path key={x} d={`M${x * 0.5} -22Q${x * 1.5} 4 ${x * 0.6} 29`} fill="none" stroke={c} strokeWidth="1.700" strokeDasharray="2.200 2.600" strokeLinecap="round" />)}
        <path d="M-7 30q-9 16 0 28t-2 20M7 30q9 14 1 26t4 20" fill="none" stroke={c} strokeOpacity="0.6" strokeWidth="1.200" strokeLinecap="round" />
      </svg>
    );
  const wide = kind === 1;
  return (
    <svg viewBox="-34 -28 68 104" className="de-body" data-sec={sec} data-late={sec * 0.7}>
      <g fill="none" stroke={c} strokeLinecap="round">
        <path d="M-22 10q-6 14 1 26t-4 30M22 10q6 14-1 26t4 30M-12 12q-5 16 1 30t-3 28M12 12q5 16-1 30t3 28" strokeOpacity="0.55" strokeWidth="1.100" />
        <path d="M-5 10q-7 10 0 19t-1 17 3 14M5 10q7 10 0 19t1 17-3 14" strokeOpacity="0.9" strokeWidth={wide ? 4 : 2.600} strokeDasharray={wide ? '0.500 4.600' : undefined} />
      </g>
      <g className="de-bell">
        <path d={wide ? 'M-31 9C-31-15-14-22 0-22S31-15 31 9q-5 5-10 1-5 5-10.500 0-5 5-10.500 0-5.500 5-10.500 0-5.500 5-10.500 0-5 4-10-1z' : 'M-26 10C-27-18-12-27 0-27S27-18 26 10q-4 5-8.600 1-4.400 5-8.700 0-4.300 5-8.700 0-4.300 5-8.700 0-4.300 5-8.700 0-4.400 4-8.600-1z'} fill={`url(#${id})`} stroke={c} strokeWidth="1.500" />
        <path d="M-9-4a5 6 0 018 0 5 6 0 018 0M-6 3a4 4 0 016 0 4 4 0 016 0" fill="none" stroke={c} strokeWidth="1.700" strokeOpacity="0.9" />
        <path d="M-17-8q3-10 11-13" fill="none" stroke="#fff" strokeOpacity="0.75" strokeWidth="1.800" strokeLinecap="round" />
      </g>
    </svg>
  );
}

const Jellies = memo(function Jellies({ done, party }: { done: number; party: boolean }) {
  const n = Math.min(done, SPOTS.length);
  const fresh = useFresh(n);
  const box = useLoop('.de-float', FLOAT, n);
  const bells = useLoop('.de-body', PULSE, n);
  return (
    <div ref={box}>
      <svg width="0" height="0" className="de-defs">
        <defs>
          {HUES.map((c, i) => (
            <radialGradient key={c} id={`de-j${i}`} cx="0.5" cy="0.2" r="0.85">
              <stop offset="0" stopColor={c} stopOpacity="0.62" />
              <stop offset="0.6" stopColor={c} stopOpacity="0.2" />
              <stop offset="1" stopColor={c} stopOpacity="0.05" />
            </radialGradient>
          ))}
        </defs>
      </svg>
      <div ref={bells}>
        {SPOTS.slice(0, n).map((s, i) => (
          <div key={i} className={`rv-mark de-mark${i >= fresh ? ' is-fresh' : ''}${party ? ' is-party' : ''}`} style={{ ...placed(s.x, s.y, 68 * s.s, 104 * s.s), ['--c' as string]: s.c, ['--turn' as string]: `${i * 60}ms` } as CSSProperties}>
            <div className="de-float" data-sec={s.sec} data-late={s.late} data-sway={s.sway}>
              <Jelly c={s.c} id={`de-j${HUES.indexOf(s.c)}`} kind={s.kind} sec={r1(s.sec * 0.32)} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
});

/** A whale, drawn by the small lights along it. */
function Whale() {
  const box = useLoop('.de-whale', PASS);
  return (
    <div ref={box}>
      <svg className="de-whale" data-sec="190" data-late="26" viewBox="0 0 560 210" style={placed(1880, 470, 640, 240)}>
        <g fill="none" stroke="#5f9fd8" strokeWidth="2.100" strokeLinecap="round" strokeDasharray="0.100 5.600">
          <path d="M18 108C40 62 128 36 238 40 338 44 408 80 462 96 484 92 500 70 536 62 532 90 520 104 500 112 518 124 528 142 530 166 502 154 484 134 462 122 400 142 330 158 246 160 142 162 44 150 18 108z" />
          <path d="M22 112C70 126 130 130 184 116 196 112 204 104 206 98M40 124Q100 144 176 140M60 134Q120 154 196 150M90 144Q140 158 210 156" />
          <path d="M196 146C204 176 232 196 270 200 256 182 248 164 246 156M330 56Q352 38 372 40 366 54 372 68" />
          <path d="M150 74Q240 60 330 76M250 108Q340 112 420 104" strokeOpacity="0.55" />
        </g>
        <circle cx="168" cy="98" r="3.600" fill="#cfe9ff" />
        <circle cx="168" cy="98" r="9" fill="none" stroke="#5f9fd8" strokeOpacity="0.5" />
      </svg>
    </div>
  );
}

const ROCKS = 'M-20 910V744L40 716 96 724 128 690 176 700 206 742 262 752 300 792V910zM1290 910V790L1336 748 1392 752 1424 706 1470 690 1512 712 1560 700 1620 730V910z';

const Back = memo(function Back(_: View) {
  const { done, party } = usePlay();
  const snow = useMemo(() => {
    const r = scatter(29);
    return range(34).map(() => ({ left: `${r1(r() * 100)}%`, s: r1(1 + r() * 2.4), o: r1(0.2 + r() * 0.5), sway: Math.round(r() * 80 - 40), sec: r1(34 + r() * 30), late: r1(r() * 60) }));
  }, []);
  const drift = useLoop('i', DRIFT);
  const weeds = useMemo(() => {
    const r = scatter(47);
    return range(26).map(() => {
      const x = r() < 0.5 ? r() * 470 : 1130 + r() * 470;
      const y = bed(x) + 8;
      const h = 34 + r() * 92;
      const s = (r() < 0.5 ? -1 : 1) * (9 + r() * 12);
      return `M${r1(x)} ${r1(y)}q${r1(s)}-${r1(h * 0.25)} 0-${r1(h * 0.5)}t${r1(s * 0.4)}-${r1(h * 0.5)}`;
    });
  }, []);
  return (
    <>
      <div className="de-snow" ref={drift}>
        {snow.map((s, i) => <i key={i} data-sec={s.sec} data-late={s.late} data-sway={s.sway} style={{ left: s.left, width: s.s, height: s.s, opacity: s.o }} />)}
      </div>
      <Whale />
      <svg {...PICTURE}>
        <path d={ROCKS} fill="#04090c" stroke="#1d4a52" strokeWidth="1.500" />
        <path d="M128 690l12 52-28 40M206 742l-34 26M1424 706l-16 54 26 38M1512 712l14 46M40 716l20 60" fill="none" stroke="#1d4a52" strokeOpacity="0.6" strokeWidth="1.200" />
        {weeds.map((d, i) => <path key={i} d={d} fill="none" stroke={['#1f7d68', '#2a9c86', '#2b6f93'][i % 3]} strokeWidth={i % 2 ? 2.4 : 1.600} strokeLinecap="round" strokeOpacity="0.75" />)}
        {weeds.filter((_, i) => i % 3 === 0).map((d, i) => { const m = /M([\d.]+) ([\d.]+)q\S+-([\d.]+) 0-([\d.]+)/.exec(d); return m && <circle key={i} cx={m[1]} cy={Number(m[2]) - Number(m[4]) * 2} r="3" fill="#8ff5d2" opacity="0.85" className="de-tip" />; })}
      </svg>
      <Jellies done={done} party={party} />
    </>
  );
});

/* ---------- the sea bed ---------- */
/** Branches that fork, one generation more every few days. */
function coral(depth: number, seed: number) {
  const r = scatter(seed);
  const lines: { d: string; w: number }[] = [];
  const tips: [number, number][] = [];
  const grow = (x: number, y: number, a: number, len: number, k: number) => {
    const [x2, y2] = [x + Math.cos(a) * len, y + Math.sin(a) * len];
    const bend = (r() - 0.5) * len * 0.5;
    lines.push({ d: `M${r1(x)} ${r1(y)}Q${r1((x + x2) / 2 + bend)} ${r1((y + y2) / 2)} ${r1(x2)} ${r1(y2)}`, w: 1.5 + k * 1.15 });
    if (!k) {
      tips.push([r1(x2), r1(y2)]);
      return;
    }
    const n = r() < 0.34 ? 3 : 2;
    for (let i = 0; i < n; i += 1) grow(x2, y2, a + (i - (n - 1) / 2) * (0.62 + r() * 0.3) + (r() - 0.5) * 0.2, len * (0.72 + r() * 0.16), k - 1);
  };
  for (const [x, a] of [[-6, -1.95], [2, -1.5], [9, -1.05]]) grow(x, 0, a, 15 + depth * 4.6, depth);
  return { lines, tips };
}
function Coral() {
  const streak = useStreak();
  const depth = streak < 2 ? 0 : streak < 4 ? 1 : streak < 7 ? 2 : streak < 21 ? 3 : 4;
  const { lines, tips } = useMemo(() => coral(depth, 12), [depth]);
  return (
    <div className="rv-days de-coral" data-prop role="img" aria-label={streak > 1 ? `连续 ${streak} 天` : '刚长出来'} title={streak > 1 ? `你连续复习了 ${streak} 天，珊瑚长成了这样` : '每天复习，珊瑚就会长大'}>
      <svg viewBox="-50 -124 100 130">
        <ellipse cx="0" cy="2" rx="30" ry="7" fill="#0b1a1c" stroke="#2a4b50" strokeWidth="1.400" />
        <g fill="none" stroke="#ff7f8e" strokeLinecap="round">
          {lines.map((l, i) => <path key={i} d={l.d} strokeWidth={r1(l.w)} />)}
        </g>
        <g fill="none" stroke="#ffd0c4" strokeOpacity="0.55" strokeLinecap="round">
          {lines.filter((l) => l.w > 2.4).map((l, i) => <path key={i} d={l.d} strokeWidth="1" transform="translate(-.8 -.5)" />)}
        </g>
        {tips.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="2.200" fill="#ffe7d6" />)}
      </svg>
    </div>
  );
}

function Bottles() {
  const docs = useDocs();
  return (
    <div className="rv-docs de-bottles" data-prop aria-hidden="true">
      {docs.map((d, i) => (
        <span key={d.title} className={d.here ? 'is-here' : ''} style={{ ['--x' as string]: (d.dye * 5 + i * 9) % 19 }}>
          <svg viewBox="0 0 210 30" preserveAspectRatio="none">
            <path d="M8 1.500H158q11 0 17 6 4 4 11 4h9v7h-9q-7 0-11 4-6 6-17 6H8q-6.500 0-6.500-7V8.500q0-7 6.500-7z" className="de-glass" />
            <path d="M14 6H150" stroke="#fff" strokeOpacity="0.32" strokeWidth="1.500" strokeLinecap="round" />
            <path d="M195 10.500h12v9h-12z" className="de-cork" />
          </svg>
          <b>{d.title}</b>
        </span>
      ))}
    </div>
  );
}

function Shells() {
  const week = useWeek();
  return (
    <div className="rv-week de-shells" data-prop role="group" aria-label="接下来七天">
      {week.map((s, i) => {
        const open = s.n ? Math.min(1, 0.36 + s.n * 0.07) : 0.06;
        return (
          <div key={i} data-slot={i + 1} className={s.n ? 'is-some' : ''}>
            <b>{s.n || ''}</b>
            <svg viewBox="-22 -34 44 46" data-land key={s.more} className={s.more ? 'is-new' : ''}>
              <g transform={`translate(0 -2) scale(1 ${r1(open * 10) / 10})`}>
                <path d="M-17 0C-21-16-14-28 0-30 14-28 21-16 17 0z" className="de-lid" vectorEffect="non-scaling-stroke" />
                <path d="M0 0V-29M0 0L-8-27M0 0L8-27M0 0L-14-20M0 0L14-20" className="de-ribs" vectorEffect="non-scaling-stroke" />
              </g>
              {range(Math.min(5, Math.ceil(s.n / 2))).map((k) => <circle key={k} cx={[0, -6.5, 6.5, -3.2, 3.2][k]} cy={[-3.6, -3, -3, -8.6, -8.6][k]} r="3.500" className="de-pearl" />)}
              <path d="M-19 0H19C17 8 9 11.500 0 11.500S-17 8-19 0z" className="de-lid is-low" />
              <path d="M-9 1l3 9M0 1v10M9 1l-3 9" className="de-ribs" />
            </svg>
            <small>{s.name}</small>
          </div>
        );
      })}
    </div>
  );
}

function Desk() {
  return (
    <>
      <svg {...PICTURE} className="sc-view" aria-hidden="true">
        <defs>
          <linearGradient id="de-sand" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#0a1a1d" />
            <stop offset="0.7" stopColor="#020506" />
          </linearGradient>
        </defs>
        <path d={`M0 ${r1(bed(0))}${range(101).map((i) => `L${i * 16} ${r1(bed(i * 16))}`).join('')}V910H0z`} fill="url(#de-sand)" stroke="#256a66" strokeWidth="1.600" />
        {range(5).map((k) => <path key={k} d={range(101).map((i) => `${i ? 'L' : 'M'}${i * 16} ${r1(bed(i * 16 + k * 70) + 24 + k * 26)}`).join('')} fill="none" stroke="#1a4a4a" strokeOpacity={0.55 - k * 0.09} strokeDasharray="60 34 8 40" strokeWidth="1.200" />)}
      </svg>
      <div className="rv-props">
        <Bottles />
        <Coral />
        <Shells />
      </div>
    </>
  );
}

/** A cable from the boat, a lamp on it. */
function Hold() {
  const bubbles = useLoop('i', RISE);
  return (
    <>
      <div className="de-beam" aria-hidden="true" />
      <div className="de-lamp" aria-hidden="true">
        <svg viewBox="-60 -170 120 180">
          <path d="M0-900V-30" stroke="#2f7f74" strokeWidth="2.400" />
          <path d="M0-900V-30" stroke="#6fe0b2" strokeWidth="1" strokeDasharray="4 5" />
          <path d="M-9-30a9 9 0 1118 0" fill="none" stroke="#6fe0b2" strokeWidth="2" />
          <path d="M-13-30h26l6 14h-38z" fill="#06100e" stroke="#6fe0b2" strokeWidth="1.800" strokeLinejoin="round" />
          <path d="M-16-15q16 12 32 0z" fill="#d6fff0" />
        </svg>
      </div>
      <div className="de-bubbles" ref={bubbles} aria-hidden="true">
        {range(9).map((i) => <i key={i} data-sec={8 + ((i * 5) % 7)} data-late={(i * 1.7).toFixed(1)} data-sway={((i * 47) % 70) - 35} style={{ left: `${(i * 37 + 4) % 100}%`, width: 5 + ((i * 3) % 8), height: 5 + ((i * 3) % 8) }} />)}
      </div>
    </>
  );
}

export const DEEP: World = {
  id: 'deep',
  hours: false,
  Back,
  Hold,
  Desk,
  flight: {
    ms: 900,
    thing: '<svg width="44" height="44" viewBox="-22 -22 44 44"><circle r="21" fill="#6fe0b2" opacity=".2"/><circle r="13" fill="#6fe0b2" opacity=".35"/><circle r="8" fill="#eafff7"/><circle cx="-2.500" cy="-3" r="2.500" fill="#fff"/></svg>',
    // it sinks, swaying from side to side
    path: (dx, dy) => [
      { transform: 'none' },
      { transform: `translate(${dx * 0.3}px, ${dy * 0.05}px)`, offset: 0.4 },
      { transform: `translate(${dx * 0.86}px, ${dy * 0.42}px)`, offset: 0.62 },
      { transform: `translate(${dx * 1.03}px, ${dy * 0.74}px)`, offset: 0.82 },
      { transform: `translate(${dx}px, ${dy}px)` },
    ],
  },
};
