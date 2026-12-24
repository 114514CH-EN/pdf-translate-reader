/**
 * 手帐拼贴: a page of a scrapbook, cut out of paper and taped down. Every card that is done is a
 * lucky star folded from a strip of paper that drops into one of two big glass jars; the week is
 * a row of small jars, the documents are strips of tape, and the day is torn off the calendar.
 */
import { memo, type CSSProperties } from 'react';
import { PICTURE, placed, r1, range, scatter, useDocs, useFresh, useLoop, usePlay, useStreak, useWeek, type View, type World } from './kit';
import './jars.css';

/** A star of folded paper: five plump arms, a crease to every tip, and the end of the strip. */
const STAR = (() => {
  const p = (a: number, r: number) => `${r1(Math.sin(a) * r)} ${r1(-Math.cos(a) * r)}`;
  const t = Math.PI / 5;
  // (nearly straight sides, a tip that is only just round)
  return `M${range(5).map((i) => `${p((i * 2 - 1) * t, 9.8)}L${p(i * 2 * t - 0.13, 18.6)}Q${p(i * 2 * t, 21.4)} ${p(i * 2 * t + 0.13, 18.6)}`).join('L')}z`;
})();
const FOLDS = (() => {
  const t = Math.PI / 5;
  const p = (a: number, r: number) => `${r1(Math.sin(a) * r)} ${r1(-Math.cos(a) * r)}`;
  return range(5).map((i) => `M${p((i * 2 + 1) * t, 10)}L${p((i * 2 + 1) * t + Math.PI * 0.8, 9.6)}`).join('');
})();
const PAPERS: [string, string, 'plain' | 'dots' | 'lines'][] = [['#f6a6b8', '#d97a92', 'dots'], ['#ffd97a', '#dfae3f', 'plain'], ['#9fd6c2', '#68a994', 'lines'], ['#a9c8f0', '#7398cb', 'plain'], ['#cdb6ee', '#9f84c9', 'dots'], ['#ffbd94', '#dd8c5c', 'plain']];

function Star({ k }: { k: number }) {
  const [c, d, what] = PAPERS[k % PAPERS.length];
  return (
    <svg viewBox="-22 -22 44 44">
      <path d={STAR} fill={c} stroke="#fffdf8" strokeWidth="4.400" strokeLinejoin="round" paintOrder="stroke" />
      <path d={STAR} fill={c} />
      {what === 'dots' && <path d="M-9-3h.1M-1-11h.1M8-4h.1M-5 7h.1M5 8h.1M0-2h.1" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeOpacity=".8" />}
      {what === 'lines' && <path d="M-12-6L6 12M-7-9L9 7M-1-12L13 1" stroke="#fff" strokeWidth="1.800" strokeOpacity=".6" />}
      <path d={FOLDS} stroke={d} strokeWidth="1.200" strokeOpacity=".85" fill="none" />
      <path d="M-6-14q-7 3-8 10" stroke="#fff" strokeWidth="2.200" strokeLinecap="round" strokeOpacity=".75" fill="none" />
    </svg>
  );
}

/* ---------- the jars ---------- */
const JARS = [{ x: 268, y: 690 }, { x: 1332, y: 690 }];
/** Where they come to lie, from the bottom up: rows of five and four, none quite in line. */
const SEATS = (() => {
  const r = scatter(57);
  const one = (jar: number) => {
    const out: { x: number; y: number; turn: number; s: number }[] = [];
    range(6).forEach((row) => {
      const n = row % 2 ? 4 : 5;
      const order = [2, 0, 4, 1, 3].filter((i) => i < n);
      order.forEach((i) => out.push({ x: r1(JARS[jar].x + (i - (n - 1) / 2) * 49 + r() * 9 - 4.5), y: r1(JARS[jar].y - 40 - row * 43 + r() * 8 - 4), turn: Math.round(r() * 72 - 36), s: r1((1.18 + r() * 0.22) * 100) / 100 }));
    });
    return out;
  };
  const [a, b] = [one(0), one(1)];
  return range(a.length).flatMap((i) => [a[i], b[i]]);
})();
const JAR = 'M-96-318V-300C-96-284-140-282-140-240V-34Q-140 0-106 0H106Q140 0 140-34V-240C140-282 96-284 96-300V-318z';

const Stars = memo(function Stars({ done, party }: { done: number; party: boolean }) {
  const n = Math.min(done, SEATS.length);
  const fresh = useFresh(n);
  return (
    <>
      {SEATS.slice(0, n).map((s, i) => (
        <div key={i} className={`rv-mark ja-star${i >= fresh ? ' is-fresh' : ''}${party ? ' is-party' : ''}`} style={{ ...placed(s.x, s.y, 44 * s.s, 44 * s.s), rotate: `${s.turn}deg`, ['--drop' as string]: r1(s.y - 330), ['--turn' as string]: `${(i % 9) * 70}ms` } as CSSProperties}>
          <Star k={i * 5 + (i >> 2)} />
        </div>
      ))}
    </>
  );
});

/* ---------- the page they stand on ---------- */
const SWAY: Keyframe[] = [{ transform: 'rotate(-3deg)', easing: 'ease-in-out' }, { transform: 'rotate(3deg)', offset: 0.5, easing: 'ease-in-out' }, { transform: 'rotate(-3deg)' }];
const DRIFT: Keyframe[] = [{ transform: 'translate(0, 0)', easing: 'ease-in-out' }, { transform: 'translate(calc(var(--u) * SWAY), calc(var(--u) * 5))', offset: 0.5, easing: 'ease-in-out' }, { transform: 'translate(0, 0)' }];
/** A strip of tape: where, how long, how it lies, which pattern. */
const Tape = ({ x, y, w, turn, k }: { x: number; y: number; w: number; turn: number; k: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${turn})`}>
    <path d={`M${-w / 2}-13l4 4-4 4 4 5-4 4 4 5-4 4H${w / 2}l-4-4 4-5-4-4 4-5-4-4 4-4z`} fill={['#f6a6b8', '#9fd6c2', '#ffd97a', '#a9c8f0'][k]} fillOpacity=".86" />
    <path d={k % 2 ? range(Math.floor(w / 14)).map((i) => `M${-w / 2 + 10 + i * 14}-5h.1M${-w / 2 + 17 + i * 14} 5h.1`).join('') : range(Math.floor(w / 13)).map((i) => `M${-w / 2 + 8 + i * 13} 11l8-23`).join('')} stroke="#fff" strokeOpacity=".62" strokeWidth={k % 2 ? 4 : 4.5} strokeLinecap={k % 2 ? 'round' : 'butt'} />
  </g>
);
const CLOUD = 'M-62 20q-20-2-18-20 2-16 20-15 4-22 28-22 18 0 25 15 10-10 24-4 11 6 10 18 18 1 17 15-1 13-18 13z';

const Back = memo(function Back({ now }: View) {
  const { done, total, party } = usePlay();
  const hang = useLoop('.ja-hang', SWAY);
  const clouds = useLoop('.ja-cloud', DRIFT);
  const want = Math.min(SEATS.length, Math.max(done, total, 1));
  const day = now.getHours() >= 6 && now.getHours() < 19;
  return (
    <>
      <svg {...PICTURE}>
        <defs>
          <pattern id="ja-grid" width="22" height="22" patternUnits="userSpaceOnUse"><path d="M22 0H0V22" fill="none" stroke="#a9c8f0" strokeOpacity=".5" /></pattern>
          <pattern id="ja-ging" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M0 0h14v28H0zM0 0h28v14H0z" fill="#9fd6c2" fillOpacity=".34" /></pattern>
          <filter id="ja-lift" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="1.500" dy="3.500" stdDeviation="2.600" floodColor="#784840" floodOpacity=".26" /></filter>
        </defs>
        {/* scraps of paper, taped down */}
        <g filter="url(#ja-lift)">
          <path d="M70 128L432 108 446 420 88 446z" fill="#fffdf8" />
          <path d="M1160 116L1534 138 1518 470 1148 442z" fill="#fdf3d6" />
          <path d="M452 560L1130 548 1138 760 446 760z" fill="#fff" />
        </g>
        <path d="M70 128L432 108 446 420 88 446z" fill="url(#ja-grid)" />
        <path d="M452 560L1130 548 1138 760 446 760z" fill="url(#ja-ging)" />
        <path d={range(9).map((i) => `M1164 ${r1(176 + i * 30)}L1522 ${r1(197 + i * 30)}`).join('')} stroke="#e3b36a" strokeOpacity=".5" />
        <path d="M1210 121L1196 440" stroke="#e98ba3" strokeOpacity=".7" strokeWidth="1.600" />
        <Tape x={96} y={128} w={112} turn={-41} k={0} />
        <Tape x={420} y={112} w={104} turn={38} k={3} />
        <Tape x={1512} y={138} w={118} turn={42} k={1} />
        <Tape x={1172} y={122} w={100} turn={-36} k={2} />
        {/* hills, cut out with scissors: a white edge is left all round */}
        <g filter="url(#ja-lift)" strokeLinejoin="round">
          <path d="M-20 760V640Q90 560 214 600 330 520 470 610 560 560 660 624 740 596 820 640L900 760z" fill="#c5e3d2" stroke="#fffdf8" strokeWidth="11" />
          <path d="M1640 760V620Q1520 548 1400 604 1290 540 1160 616 1060 570 960 636 880 600 800 654 740 690 700 760z" fill="#b7dcd3" stroke="#fffdf8" strokeWidth="11" />
          <path d="M-20 770V700Q180 644 380 690T800 684 1220 690 1640 690V770z" fill="#f9d3b4" stroke="#fffdf8" strokeWidth="11" />
        </g>
        <path d="M60 716q14-8 28 0t28 0M420 712q14-8 28 0t28 0M690 716q14-8 28 0t28 0M900 712q14-8 28 0t28 0M1130 718q14-8 28 0t28 0M1500 712q14-8 28 0t28 0" fill="none" stroke="#dd9a6a" strokeOpacity=".7" strokeWidth="2.400" strokeLinecap="round" />
        {/* drawn with the pen */}
        <g fill="none" stroke="#46353d" strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round">
          <path d="M112 296q44-10 74-44t2-50-34 20 28 46 106-22 66-62" strokeDasharray="1 9" />
          <path d="M346 178l46-32-14 52-13-10-8 12-2-17zM392 146l-37 37M392 146l-27 42" fill="#fff" />
          <path d="M1192 306l4 11 11 1-9 7 3 11-9-6-10 6 3-11-8-8 11-1z" fill="#ffd97a" />
          <path d="M1252 236q-9-13 2-18 8-2 9 7 3-9 11-6 9 7-6 20-7 6-9 9-1-4-7-12z" fill="#f6a6b8" />
          <path d="M486 588q14-10 30-2M1066 580q18-9 34 1" />
          <path d="M600 660v34M600 676q-12-2-12-12 12 0 12 12M600 670q12-3 12-14-12 1-12 14M600 658q-10-10 0-20 10 10 0 20M980 664v30M980 680q-11-2-11-11 11 0 11 11M980 674q11-3 11-13-11 1-11 13" fill="#9fd6c2" />
        </g>
        {/* the backs of the jars, and the places in them */}
        {JARS.map((j) => (
          <g key={j.x} transform={`translate(${j.x} ${j.y})`}>
            <ellipse cy="4" rx="150" ry="13" fill="#784840" opacity=".18" />
            <path d={JAR} fill="#ffffff" fillOpacity=".42" />
          </g>
        ))}
        <g className="ja-seats">
          {SEATS.slice(done, want).map((s, i) => <path key={i} d={STAR} transform={`translate(${s.x} ${s.y}) rotate(${s.turn}) scale(${s.s * 0.92})`} />)}
        </g>
      </svg>
      <div ref={clouds}>
        {[[560, 120, 150, 26, 34], [1050, 130, 128, -30, 43], [452, 262, 120, 22, 38]].map(([x, y, w, sway, sec], i) => (
          <svg key={i} className="ja-cloud" data-sec={sec} data-sway={sway} data-late={i * 9} viewBox="-92 -46 184 80" style={placed(x, y, w, w * 0.44)}>
            <path d={CLOUD} fill="#fff" stroke="#fffdf8" strokeWidth="9" strokeLinejoin="round" />
            <path d={CLOUD} fill={['#d9e8fa', '#f4dfee', '#d9e8fa'][i]} />
          </svg>
        ))}
      </div>
      <div ref={hang}>
        {/* the sun or the moon on a thread */}
        <svg className="ja-hang" data-sec="9" viewBox="-60 -240 120 300" style={{ ...placed(1420, 130, 120, 300), transformOrigin: '50% 0' }}>
          <path d="M0-240V-42" stroke="#b98a7c" strokeWidth="1.600" />
          {day ? (
            <>
              <path d={range(12).map((i) => { const a = (i * Math.PI) / 6; const p = (b: number, r: number) => `${r1(Math.cos(b) * r)} ${r1(Math.sin(b) * r)}`; return `M${p(a - 0.17, 33)}L${p(a, 50)}L${p(a + 0.17, 33)}z`; }).join('')} fill="#ffbd94" stroke="#fffdf8" strokeWidth="5" paintOrder="stroke" strokeLinejoin="round" />
              <circle r="32" fill="#ffd97a" stroke="#fffdf8" strokeWidth="5" />
              <path d="M-11-3q3-5 6 0M5-3q3-5 6 0M-7 8q7 7 14 0" fill="none" stroke="#46353d" strokeWidth="2.200" strokeLinecap="round" />
              <path d="M-19 5h.1M19 5h.1" stroke="#f6a6b8" strokeWidth="8" strokeLinecap="round" />
            </>
          ) : (
            <>
              <path d="M12-44A46 46 0 1012 44 60 60 0 0112-44z" fill="#ffd97a" stroke="#fffdf8" strokeWidth="6" strokeLinejoin="round" paintOrder="stroke" />
              <path d="M-34-5q4 5 8 0M-20-5q3 4 6 0M-29 11q6 6 11 1" fill="none" stroke="#46353d" strokeWidth="2.200" strokeLinecap="round" />
              <path d="M-36 6h.1" stroke="#f6a6b8" strokeWidth="7" strokeLinecap="round" />
            </>
          )}
        </svg>
        <svg className="ja-hang" data-sec="7" data-late="2" viewBox="-24 -200 48 230" style={{ ...placed(1520, 100, 48, 230), transformOrigin: '50% 0' }}>
          <path d="M0-200V-14" stroke="#b98a7c" strokeWidth="1.400" />
          <path d={STAR} fill="#a9c8f0" stroke="#fffdf8" strokeWidth="5" paintOrder="stroke" />
        </svg>
      </div>
      <Stars done={done} party={party} />
      {/* the front of the glass goes over the stars */}
      <svg {...PICTURE}>
        {JARS.map((j, side) => (
          <g key={j.x} transform={`translate(${j.x} ${j.y})`}>
            <path d={JAR} fill="#dff0f4" fillOpacity=".17" stroke="#5f7f8c" strokeWidth="3.600" strokeLinejoin="round" />
            <path d="M-122-226q-4 90 0 178M-108-246q-3 6-4 14" fill="none" stroke="#fff" strokeWidth="9" strokeLinecap="round" strokeOpacity=".85" />
            <path d="M120-60q3 34-20 40" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeOpacity=".7" />
            <path d="M-108-352Q-108-362-98-362H98Q108-362 108-352V-318H-108z" fill={side ? '#a9c8f0' : '#f6a6b8'} stroke="#46353d" strokeWidth="3" strokeLinejoin="round" />
            <path d={range(9).map((i) => `M${-92 + i * 23}-358V-322`).join('')} stroke="#46353d" strokeOpacity=".3" strokeWidth="2.400" />
            <path d="M-108-330q108 9 216 0" fill="none" stroke="#c9a06a" strokeWidth="5" />
            <path d="M8-326q-18 12-28 4 6-11 28-4M8-326q18 12 28 4-6-11-28-4M8-326l-12 24M8-326l14 23" fill="none" stroke="#c9a06a" strokeWidth="3.600" strokeLinecap="round" />
          </g>
        ))}
      </svg>
      <div className="ja-tag" aria-hidden={false}>
        <span>{`折好 ${done} 颗`}</span>
        {total > 0 && <small>{`这一轮 ${Math.max(total, done)} 颗`}</small>}
      </div>
    </>
  );
});

/* ---------- on the table ---------- */
/** A calendar to tear off: the number is the days in a row, and there is a stamp for each of the last ones. */
function Pad() {
  const streak = useStreak();
  const n = Math.max(1, streak);
  return (
    <div className="rv-days ja-pad" data-prop role="img" aria-label={streak > 1 ? `连续 ${streak} 天` : '第一天'} title={streak > 1 ? `你连续复习了 ${streak} 天` : '每天复习，日历就会往后翻一张'}>
      <svg viewBox="-46 -110 92 116">
        <path d="M-37 2l74-3 1-88h-76z" fill="#e9d3c8" />
        <path d="M-39-1l76-2 1-86h-76z" fill="#fffdf8" stroke="#46353d" strokeWidth="2.200" strokeLinejoin="round" />
        <path d="M-40-89Q-40-100-30-100H30Q40-100 40-90V-76H-40z" fill="#e8758f" stroke="#46353d" strokeWidth="2.200" strokeLinejoin="round" />
        <path d="M-22-106v12M22-106v12" stroke="#46353d" strokeWidth="4" strokeLinecap="round" />
        <text y="-34" className="ja-day" style={{ fontSize: n > 99 ? 34 : 44 }}>{n}</text>
        {range(Math.min(7, n)).map((i) => <circle key={i} cx={-27 + i * 9} cy="-14" r="3.400" fill={PAPERS[i % 6][0]} stroke={PAPERS[i % 6][1]} />)}
        {range(7 - Math.min(7, n)).map((i) => <circle key={i} cx={27 - i * 9} cy="-14" r="3.200" fill="none" stroke="#cda79f" strokeDasharray="2 1.600" />)}
        <path d="M20-3q2-14 18-17l0 16z" fill="#f3e2da" stroke="#46353d" strokeWidth="1.600" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function Tapes() {
  const docs = useDocs();
  return (
    <div className="rv-docs ja-tapes" data-prop aria-hidden="true">
      {docs.map((d, i) => (
        <span key={d.title} className={`is-${d.dye % 3}${d.here ? ' is-here' : ''}`} style={{ ['--c' as string]: PAPERS[d.dye][0], ['--x' as string]: (d.dye * 5 + i * 7) % 19, ['--t' as string]: `${[-1.4, 1, -0.5, 1.5][i % 4]}deg` }}>
          <b>{d.title}</b>
        </span>
      ))}
    </div>
  );
}

function SmallJars() {
  const week = useWeek();
  return (
    <div className="rv-week ja-row" data-prop role="group" aria-label="接下来七天">
      {week.map((s, i) => (
        <div key={i} data-slot={i + 1} className={`${s.n ? 'is-some' : ''}${s.more ? ' is-new' : ''}`}>
          <b>{s.n || ''}</b>
          <svg viewBox="-20 -52 40 54" data-land key={s.more}>
            <path d="M-11-43v3q-6 2-6 8v26q0 6 6 6h22q6 0 6-6v-26q0-6-6-8v-3z" fill="#fff" fillOpacity=".7" />
            {range(Math.min(9, s.n)).map((k) => <path key={k} d={STAR} transform={`translate(${[-9.5, 0, 9.5, -5, 5, -9.5, 0.5, 9.5, 0][k]} ${[-6, -6, -6, -14, -14, -22, -22, -22, -30][k]}) rotate(${k * 47}) scale(.29)`} fill={PAPERS[(k + i) % 6][0]} stroke={PAPERS[(k + i) % 6][1]} strokeWidth="3" />)}
            <path d="M-11-43v3q-6 2-6 8v26q0 6 6 6h22q6 0 6-6v-26q0-6-6-8v-3z" fill="none" stroke="#46353d" strokeWidth="2" strokeLinejoin="round" />
            <path d="M-13-50h26v7h-26z" fill={PAPERS[i % 6][0]} stroke="#46353d" strokeWidth="2" strokeLinejoin="round" />
            <path d="M-12-30v18" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
          </svg>
          <small>{s.name}</small>
        </div>
      ))}
    </div>
  );
}

function Desk() {
  return (
    <>
      <div className="rv-floor ja-cloth" />
      <div className="rv-props">
        <Tapes />
        <Pad />
        <SmallJars />
      </div>
    </>
  );
}

/** The card is held by one strip of tape. */
function Hold() {
  return <span className="ja-hold" aria-hidden="true" />;
}

export const SCRAPBOOK: World = {
  id: 'jars',
  hours: false,
  Back,
  Hold,
  Desk,
  flight: {
    ms: 1000,
    thing: `<svg width="50" height="50" viewBox="-24 -24 48 48"><path d="${STAR}" fill="#ffd97a" stroke="#fffdf8" stroke-width="6" stroke-linejoin="round" paint-order="stroke"/><path d="${FOLDS}" stroke="#dfae3f" stroke-width="1.300" fill="none"/></svg>`,
    // thrown: up, over, and it bounces once on the table before it goes in
    path: (dx, dy) => [
      { transform: 'none' },
      { transform: `translate(${dx * 0.2}px, ${dy * -0.12}px) rotate(80deg)`, offset: 0.36, easing: 'ease-in' },
      { transform: `translate(${dx * 0.74}px, ${dy * 1.06}px) rotate(330deg)`, offset: 0.7, easing: 'ease-out' },
      { transform: `translate(${dx * 0.9}px, ${dy * 0.74}px) rotate(440deg)`, offset: 0.85, easing: 'ease-in' },
      { transform: `translate(${dx}px, ${dy}px) rotate(540deg)` },
    ],
  },
};
