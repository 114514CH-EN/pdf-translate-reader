/**
 * 烛光书房: a library at night. Every card that is done is a book put back on its shelf, by the
 * light of a few candles; the week is a cabinet of small drawers and the card itself goes into
 * one of them, the documents are letters under seal, and there is a candle more every day.
 */
import { memo, type CSSProperties } from 'react';
import { PICTURE, placed, r1, range, scatter, useDocs, useFresh, useLoop, usePlay, useStreak, useWeek, type World } from './kit';
import './library.css';

/* ---------- the shelves ---------- */
const CASES = [{ x: 62, w: 400 }, { x: 1138, w: 400 }];
const BOARDS = [212, 354, 496, 638];
const DYES = ['#8e2f2b', '#2f5d50', '#2c4a72', '#a8702a', '#5b3a66', '#40603a', '#93512f', '#2f6470'];
interface Book { x: number; w: number; h: number; dye: string; bands: number; lean: number; mark: number }
/** Every shelf is filled from the left with old books; here and there one is missing. */
const { OLD, GAPS, THINGS } = (() => {
  const r = scatter(23);
  const old: (Book & { y: number; tone: number })[] = [];
  const gaps: (Book & { y: number; side: number })[] = [];
  const things: { x: number; y: number; what: number }[] = [];
  CASES.forEach((c, side) => BOARDS.forEach((y, row) => {
    let x = c.x + 16;
    const end = c.x + c.w - 16;
    // one place on every other shelf is for something that is not a book
    const at = (row + side) % 2 ? 0.16 + r() * 0.12 : 0.66 + r() * 0.1;
    let put = false;
    let since = 0;
    while (x < end - 14) {
      if (!put && (x - c.x) / c.w > at) {
        things.push({ x: x + 34, y, what: (row + side * 4) % 8 });
        x += 72;
        put = true;
        continue;
      }
      const w = Math.min(14 + Math.round(r() * 13), end - x);
      const h = 74 + Math.round(r() * 36);
      const b = { x, w, h, dye: DYES[Math.floor(r() * DYES.length)], bands: 1 + Math.floor(r() * 3), lean: 0, mark: Math.floor(r() * 3) };
      since += 1;
      if (since > 2 && r() < 0.62 && w > 15) {
        gaps.push({ ...b, y, side });
        since = 0;
      } else old.push({ ...b, y, tone: r() });
      x += w + 1.2;
    }
  }));
  const [a, b] = [0, 1].map((side) => gaps.filter((g) => g.side === side).sort((p, q) => ((p.x * 11 + p.y * 7) % 97) - ((q.x * 11 + q.y * 7) % 97)));
  return { OLD: old, GAPS: range(Math.max(a.length, b.length)).flatMap((i) => [a[i], b[i]].filter(Boolean)), THINGS: things };
})();

function Spine({ b }: { b: Book }) {
  const { w, h, dye, bands, mark } = b;
  return (
    <svg viewBox={`0 0 ${w} ${h}`}>
      <rect width={w} height={h} rx="1.500" fill={dye} />
      <rect width={w} height={h} rx="1.500" fill="url(#lb-round)" />
      {range(bands + 1).map((i) => {
        const y = r1(10 + (i * (h - 20)) / bands);
        return <path key={i} d={`M0 ${y}H${w}M0 ${y + 2.6}H${w}`} stroke="#eac77e" strokeWidth=".9" />;
      })}
      {mark === 0 && <path d={`M${w / 2} ${r1(h * 0.42)}l3 5-3 5-3-5z`} fill="#eac77e" />}
      {mark === 1 && <rect x="2.500" y={r1(h * 0.34)} width={w - 5} height="13" fill="#eedcb2" opacity=".92" />}
      {mark === 1 && <path d={`M5 ${r1(h * 0.34 + 5)}H${w - 5}M5 ${r1(h * 0.34 + 8.6)}H${w - 7}`} stroke="#4a3018" strokeWidth=".9" />}
      {mark === 2 && <path d={`M${w / 2} ${r1(h * 0.3)}V${r1(h * 0.66)}`} stroke="#eac77e" strokeWidth="1.500" strokeDasharray="5 2.500" />}
    </svg>
  );
}

/** What stands between the books. */
function Thing({ what }: { what: number }) {
  const g = '#c39a55';
  return [
    // a globe
    <><path d="M-15 0h30l-4-5h-22zM0-5v-7" fill="#5a3c22" stroke={g} strokeWidth="2" /><circle cy="-38" r="23" fill="#39627a" /><path d="M-17-52q8-7 17-4 6 7-3 12-4 8-11 4-7-5-3-12M4-42q9-6 16 1-1 14-10 16-9-6-6-17M-12-26q6-3 11 2-4 6-9 4z" fill="#9a8a4e" /><path d="M-19-22A25 25 0 0118-55" fill="none" stroke={g} strokeWidth="2.400" /></>,
    // an hourglass
    <><path d="M-16 0h32v-5h-32zM-16-62h32v-5h-32z" fill="#7a5230" /><path d="M-11-6V-61M11-6V-61" stroke={g} strokeWidth="2.200" /><path d="M-8-61h16q0 18-6.500 27.500Q8-24 8-6H-8q0-18 6.500-27.500Q-8-43-8-61z" fill="#cfe4e4" fillOpacity=".22" stroke="#cfe4e4" strokeOpacity=".6" /><path d="M-5-46H5L1-35h-2zM-7-6q7-13 14 0z" fill="#e9c98a" /></>,
    // a plant that hangs over the edge
    <><path d="M-14-26h28l-4 26h-20z" fill="#a5562f" /><path d="M-16-31h32v6h-32z" fill="#bb6a3c" /><path d="M-8-31q-16-14-18 10-6 14-2 34M2-31q0-22-14-24M4-31q14-20 20-2 8 16 4 40M0-31q4-20 12-26" fill="none" stroke="#4d7a4a" strokeWidth="2.200" /><path d="M-27-14q-9 1-9 8 8 1 9-8M-28 4q-9 2-8 9 8 0 8-9M-12-55q-8-5-11 1 5 6 11-1M12-57q8-5 11 1-6 6-11-1M27-12q9 1 9 8-9 1-9-8M28 6q8 2 7 9-8 0-7-9M-20-24q-8-2-10 4 6 4 10-4" fill="#6a9a5c" /></>,
    // a jar with quills
    <><path d="M-6-28L-20-72q-10 14 4 32M2-28L4-78q10 12 0 34M6-28L24-66q6 16-12 30" fill="#e8dcc2" stroke="#a89470" strokeWidth=".8" /><path d="M-13-28h26v22q0 6-6 6h-14q-6 0-6-6z" fill="#33505c" /><path d="M-13-22h26" stroke={g} strokeWidth="1.500" /></>,
    // a small bust
    <><path d="M-15 0h30v-7h-30z" fill="#5a3c22" /><path d="M-13-7q0-15 8-17v-6q-9-5-8-17 1-15 14-15 14 0 13 16l3 7-4 1q0 9-8 9v5q9 2 9 17z" fill="#d9ccb2" /><path d="M-12-52q2-13 14-11 12 1 11 13-6-7-13-4-3 9-8 10-5-1-4-8" fill="#bcab8b" /></>,
    // a ship in a bottle
    <><path d="M-26 0l4-6h42l4 6z" fill="#5a3c22" /><path d="M-27-20q0-14 15-14h20q8 0 10 6h10v14h-10q-2 7-10 7h-20q-15 0-15-13z" fill="#cfe4e4" fillOpacity=".2" stroke="#cfe4e4" strokeOpacity=".7" /><path d="M-18-13h24l-4 5h-16zM-7-14v-15M-6-28q9 4 8 11h-8zM-8-26q-8 3-8 9h8z" fill="#efe1c0" stroke="#efe1c0" strokeWidth=".8" /><path d="M28-28h7v14h-7z" fill="#9a7146" /></>,
    // a stack that lies down
    <><path d="M-26 0h50v-13h-50z" fill="#6d3a30" /><path d="M-22-13h44v-11h-44z" fill="#3e5f52" /><path d="M-24-24h40v-12h-40z" fill="#8a6b34" /><path d="M-18-13v13M14-13v13M-14-24v11M-16-36v12M8-36v12" stroke={g} strokeWidth="1.500" /><path d="M-10-36q-2-14 8-15 10 1 8 15z" fill="#a2683a" /><path d="M-2-51v-5" stroke="#5d7a42" strokeWidth="2" /></>,
    // a box with a key
    <><path d="M-24 0h48v-24h-48z" fill="#6b4426" /><path d="M-24-24q0-14 24-14t24 14z" fill="#7d5230" /><path d="M-24-24h48M-14 0v-34M14 0v-34" stroke={g} strokeWidth="2.200" /><circle cy="-21" r="5.500" fill={g} /><path d="M0-21v6" stroke="#2a1a0c" strokeWidth="2" /></>,
  ][what];
}

/* ---------- a cat, asleep on top of the shelves ---------- */
const TAIL: Keyframe[] = [
  { transform: 'rotate(0deg)' }, { transform: 'rotate(0deg)', offset: 0.5 }, { transform: 'rotate(13deg)', offset: 0.62 }, { transform: 'rotate(-7deg)', offset: 0.76 }, { transform: 'rotate(0deg)', offset: 0.9 }, { transform: 'rotate(0deg)' },
];
const GLOW: Keyframe[] = [{ opacity: 0.92 }, { opacity: 0.72, offset: 0.2 }, { opacity: 1, offset: 0.46 }, { opacity: 0.8, offset: 0.7 }, { opacity: 0.92 }];

const Row = memo(function Row({ done, total, party }: { done: number; total: number; party: boolean }) {
  const n = Math.min(done, GAPS.length);
  const fresh = useFresh(n);
  const want = Math.min(GAPS.length, Math.max(done, total, 1));
  return (
    <>
      <svg {...PICTURE}>
        {/* the places that are waiting for theirs */}
        {GAPS.slice(n, want).map((b, i) => <rect key={i} x={b.x + 1.5} y={b.y - b.h + 1.5} width={b.w - 3} height={b.h - 2} rx="1.500" className="lb-gap" />)}
        {/* (and those that nobody asks for today) */}
        {GAPS.slice(want).map((b, i) => <rect key={i} x={b.x} y={b.y - b.h} width={b.w} height={b.h} fill="#3a271a" stroke="#1a100a" strokeWidth=".8" />)}
      </svg>
      {GAPS.slice(0, n).map((b, i) => (
        <div key={i} className={`rv-mark lb-book${i >= fresh ? ' is-fresh' : ''}${party ? ' is-party' : ''}`} style={{ ...placed(b.x + b.w / 2, b.y - b.h / 2, b.w, b.h), ['--turn' as string]: `${(b.x - (b.x > 800 ? 1138 : 62)) * 2}ms` } as CSSProperties}>
          <Spine b={b} />
        </div>
      ))}
    </>
  );
});

const Back = memo(function Back() {
  const { done, total, party } = usePlay();
  const tail = useLoop('.lb-tail', TAIL);
  const glow = useLoop('i', GLOW);
  return (
    <>
      <svg {...PICTURE}>
        <defs>
          <linearGradient id="lb-round"><stop offset="0" stopColor="#000" stopOpacity=".42" /><stop offset=".3" stopColor="#fff" stopOpacity=".2" /><stop offset=".6" stopColor="#000" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity=".48" /></linearGradient>
          <linearGradient id="lb-in" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#080402" /><stop offset="1" stopColor="#1f130b" /></linearGradient>
          <linearGradient id="lb-board" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8a5c36" /><stop offset=".3" stopColor="#633f23" /><stop offset="1" stopColor="#3b2412" /></linearGradient>
          <linearGradient id="lb-post"><stop offset="0" stopColor="#4e311b" /><stop offset=".4" stopColor="#7a5030" /><stop offset="1" stopColor="#3d2614" /></linearGradient>
          <linearGradient id="lb-night" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#111c36" /><stop offset="1" stopColor="#2b3c5c" /></linearGradient>
          <pattern id="lb-paper" width="64" height="92" patternUnits="userSpaceOnUse">
            <path d="M32 8q12 14 0 28-12-14 0-28M32 36v14M32 44q-14-2-16 10M32 44q14-2 16 10M0 54q12 14 0 28M64 54q-12 14 0 28M0 82v10M64 82v10" fill="none" stroke="#c0503a" strokeOpacity=".2" strokeWidth="1.500" />
          </pattern>
        </defs>
        {/* the wall: paper above, panels below */}
        <rect width="1600" height="900" fill="#34150f" />
        <rect width="1600" height="900" fill="url(#lb-paper)" />
        <path d="M0 640H1600V900H0z" fill="#2a1a10" />
        <path d="M0 640H1600M0 648H1600" stroke="#7a5030" strokeWidth="2.400" />
        {/* the window, most of it behind the card */}
        <path d="M560 620V230A240 214 0 011040 230V620z" fill="url(#lb-night)" stroke="#6b4527" strokeWidth="16" />
        {[[610, 170], [664, 96], [700, 146], [742, 66], [862, 60], [908, 110], [958, 92], [986, 170], [826, 124], [640, 470], [590, 420], [1004, 440], [968, 520], [612, 556], [760, 540], [886, 482]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r={i % 3 ? 1.3 : 2} fill="#f4ecd2" />)}
        <path d="M926 82a24 24 0 1021 30 19 19 0 01-21-30z" fill="#f6e6b8" />
        <path d="M800 18V620M680 48V620M920 48V620M560 230H1040M560 360H1040M560 490H1040" stroke="#6b4527" strokeWidth="7" fill="none" />
        <path d="M534 620H1066V638H534z" fill="url(#lb-board)" />
        {/* the cases */}
        {CASES.map(({ x, w }, side) => (
          <g key={x}>
            <rect x={x} y="92" width={w} height="560" fill="url(#lb-in)" />
            {BOARDS.map((y) => <rect key={y} x={x} y={y} width={w} height="11" fill="url(#lb-board)" />)}
            {BOARDS.map((y) => <rect key={y} x={x} y={y + 11} width={w} height="9" fill="#000" opacity=".34" />)}
            <path d={`M${x - 14} 92H${x + 8}V730H${x - 14}zM${x + w - 8} 92H${x + w + 14}V730H${x + w - 8}z`} fill="url(#lb-post)" />
            <path d={`M${x - 26} 78H${x + w + 26}l-10 16H${x - 16}z`} fill="url(#lb-board)" />
            <path d={`M${x - 16} 649H${x + w + 16}V730H${x - 16}z`} fill="#4a2f1a" />
            <path d={`M${x + 8} 662h${w / 2 - 18}v56h${-(w / 2 - 18)}zM${x + w / 2 + 10} 662h${w / 2 - 18}v56h${-(w / 2 - 18)}z`} fill="none" stroke="#7a5030" strokeWidth="2.400" />
            <circle cx={x + w / 2 - 20} cy="690" r="4" fill="#d9aa58" />
            <circle cx={x + w / 2 + 20} cy="690" r="4" fill="#d9aa58" />
            {OLD.filter((b) => (b.x > 800 ? 1 : 0) === side).map((b, i) => (
              <g key={i} transform={`translate(${b.x} ${b.y - b.h})`}>
                <rect width={b.w} height={b.h} rx="1" fill={['#4b3222', '#3d2c22', '#54371f', '#41332a', '#4a2a20'][Math.floor(b.tone * 5)]} />
                <rect width={b.w} height={b.h} rx="1" fill="url(#lb-round)" />
                <path d={`M0 9H${b.w}M0 ${b.h - 9}H${b.w}`} stroke="#8d6c3e" strokeOpacity=".55" strokeWidth="1" />
              </g>
            ))}
          </g>
        ))}
        {THINGS.map((t, i) => <g key={i} transform={`translate(${t.x} ${t.y})`}><Thing what={t.what} /></g>)}
        {/* candlesticks on the window sill */}
        {[[606, 44], [636, 26], [986, 34]].map(([x, h]) => (
          <g key={x} transform={`translate(${x} 620)`}>
            <path d="M-13 0h26q-2-6-10-7v-5h6v-4H-9v4h6v5q-8 1-10 7z" fill="#c9974a" />
            <path d={`M-4.500-16V${-16 - h}h9V-16z`} fill="#f1e2c2" />
            <path d={`M-4.500 ${-14 - h}q3 7 2 13h-2z`} fill="#fff6df" />
            <path d={`M0 ${-17 - h}q-7-9 0-20 7 11 0 20z`} fill="#ffcf6e" />
            <path d={`M0 ${-18 - h}q-3-4 0-10 3 6 0 10z`} fill="#fff6d8" />
          </g>
        ))}
      </svg>
      <Row done={done} total={total} party={party} />
      <div className="lb-lights" ref={glow}>
        <i data-sec="5.300" style={placed(620, 560, 460, 360)} />
        <i data-sec="4.700" data-late="2" style={placed(986, 560, 380, 320)} />
        <i data-sec="7.100" data-late="3" style={placed(262, 700, 760, 700)} />
        <i data-sec="6.200" data-late="1.500" style={placed(1330, 690, 760, 640)} />
      </div>
      <div ref={tail} className="lb-cat" style={placed(1396, 42, 190, 92)}>
        <svg viewBox="-20 -14 190 92">
          <path d="M22 70q-12-40 30-48 44-9 66 16 14 14 10 32z" fill="#17110e" />
          <path d="M20 70q-22 1-23-17 0-16 14-20l0-13 10 9q7-2 13 0l11-8 1 14q12 8 9 22-4 13-20 13z" fill="#201814" />
          <path d="M3 51q4 4 8 0M23 51q4 4 8 0M15 56l2.500 2 2.500-2" fill="none" stroke="#d9aa58" strokeWidth="1.500" strokeLinecap="round" />
          <path d="M56 27q22-7 42 4" fill="none" stroke="#5a4335" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <svg className="lb-tail" data-sec="11" viewBox="0 0 40 80">
          <path d="M8 4q24 4 18 32-6 22 8 34" fill="none" stroke="#17110e" strokeWidth="10" strokeLinecap="round" />
        </svg>
      </div>
    </>
  );
});

/* ---------- the desk ---------- */
/** One candle more every day, up to nine, burnt down some more and some less. */
const CANDLES = [
  { x: -3, y: -6, w: 11, h: 52 }, { x: 14, y: -4, w: 10, h: 34 }, { x: -20, y: -4, w: 11, h: 27 }, { x: 28, y: -8, w: 9, h: 48 }, { x: -33, y: -8, w: 9, h: 42 },
  { x: 6, y: -1, w: 12, h: 15 }, { x: -11, y: -1, w: 9, h: 20 }, { x: 38, y: -5, w: 10, h: 21 }, { x: 25, y: -1, w: 9, h: 13 },
];
function Candles() {
  const streak = useStreak();
  const n = Math.min(9, Math.max(1, streak));
  const flames = useLoop('.lb-flame', GLOW, n);
  return (
    <div className="rv-days lb-candles" ref={flames} data-prop role="img" aria-label={streak > 1 ? `连续 ${streak} 天` : '刚点上第一支'} title={streak > 1 ? `你连续复习了 ${streak} 天，点到了第 ${n} 支蜡烛` : '每天复习，就会多点一支蜡烛'}>
      <svg viewBox="-56 -104 112 112">
        <defs><linearGradient id="lb-brass"><stop offset="0" stopColor="#7c5626" /><stop offset=".4" stopColor="#f3d08c" /><stop offset="1" stopColor="#8a6130" /></linearGradient></defs>
        <ellipse cy="-4" rx="52" ry="11" fill="url(#lb-brass)" />
        <ellipse cy="-7" rx="47" ry="8" fill="#6d4a1f" />
        {CANDLES.slice(0, n).map((c, i) => ({ ...c, i })).sort((a, b) => a.y - b.y).map(({ x, y, w, h, i }) => (
          <g key={i} transform={`translate(${x} ${y})`}>
            <ellipse rx={w * 0.9} ry="2.600" fill="#e9d6ae" />
            <path d={`M${-w / 2} 0V${-h}q${w / 2}-3 ${w} 0V0z`} fill={['#f1e2c2', '#e6cfa2', '#d9b98a'][i % 3]} />
            <path d={`M${-w / 2} ${-h + 2}q${w * 0.36} 4 ${w * 0.26} 12-1 5-${w * 0.26} 0z`} fill="#fff6df" />
            <g className="lb-flame" data-sec={r1(2.2 + ((i * 7) % 5) * 0.4)} data-late={i * 0.7}>
              <circle cy={-h - 9} r="13" fill="#ffb64d" opacity=".18" />
              <path d={`M0 ${-h}q-6-6.500 0-16.500 6 10 0 16.500z`} fill="#ffcf6e" />
              <path d={`M0 ${-h - 1}q-2.600-3 0-8 2.600 5 0 8z`} fill="#fff6d8" />
            </g>
          </g>
        ))}
      </svg>
    </div>
  );
}

function Letters() {
  const docs = useDocs();
  return (
    <div className="rv-docs lb-letters" data-prop aria-hidden="true">
      {docs.map((d, i) => (
        <span key={d.title} className={d.here ? 'is-here' : ''} style={{ ['--c' as string]: ['#a8322c', '#2f6b58', '#36587f', '#b07a28', '#6d4478', '#56733f'][d.dye], ['--x' as string]: (d.dye * 5 + i * 9) % 18, ['--t' as string]: `${[-0.9, 0.7, -0.4, 1][i % 4]}deg` }}>
          <b>{d.title}</b>
          <i />
        </span>
      ))}
    </div>
  );
}

function Drawers() {
  const week = useWeek();
  return (
    <div className="rv-week lb-drawers" data-prop role="group" aria-label="接下来七天">
      {week.map((s, i) => (
        <div key={i} data-slot={i + 1} className={`${s.n ? 'is-some' : ''}${s.more ? ' is-new' : ''}`}>
          <span key={s.more} data-land>
            <small>{s.name}</small>
            <b>{s.n || ''}</b>
            <i />
          </span>
        </div>
      ))}
    </div>
  );
}

function Desk() {
  return (
    <>
      <div className="rv-floor lb-desk" />
      <div className="rv-props">
        <Letters />
        <Candles />
        <Drawers />
      </div>
    </>
  );
}

/** A reading lamp with a green shade, and its light on the card. */
function Hold() {
  return (
    <>
      <div className="lb-cone" aria-hidden="true" />
      <svg className="lb-lamp" viewBox="-110 -84 220 84" width="220" height="84" aria-hidden="true">
        <defs>
          <linearGradient id="lb-shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2f8060" /><stop offset=".55" stopColor="#1d5b43" /><stop offset="1" stopColor="#5fbf92" /></linearGradient>
          <linearGradient id="lb-rod"><stop offset="0" stopColor="#7c5626" /><stop offset=".45" stopColor="#f3d08c" /><stop offset="1" stopColor="#8a6130" /></linearGradient>
        </defs>
        <path d="M-3-900h6v834h-6z" fill="url(#lb-rod)" />
        <path d="M-15-70h30l5 10h-40z" fill="url(#lb-rod)" />
        <path d="M-74-60H74q17 13 20 32H-94q3-19 20-32z" fill="url(#lb-shade)" />
        <path d="M-68-54H40" stroke="#c4f0d8" strokeOpacity=".5" strokeWidth="2.400" strokeLinecap="round" />
        <path d="M-94-28H94v5H-94z" fill="url(#lb-rod)" />
        <ellipse cy="-22" rx="78" ry="4" fill="#fff1c4" />
      </svg>
    </>
  );
}

export const LIBRARY: World = {
  id: 'library',
  hours: false,
  Back,
  Hold,
  Desk,
  flight: {
    ms: 860,
    easing: 'cubic-bezier(0.5, 0, 0.3, 1)',
    // the card itself: lifted, carried over, let down into its drawer
    sheet: (small) => [
      { transform: 'none' },
      { transform: `scale(${(1 + small) / 2.2}) rotate(-3deg)`, offset: 0.4 },
      { transform: `scale(${small})`, offset: 0.86, opacity: 1 },
      { transform: `scale(${small}, ${small * 0.3})`, opacity: 0.5 },
    ],
    path: (dx, dy) => [
      { transform: 'none' },
      { transform: `translate(${dx * 0.32}px, ${dy * -0.04}px)`, offset: 0.34 },
      { transform: `translate(${dx}px, ${dy - 46}px)`, offset: 0.84 },
      { transform: `translate(${dx}px, ${dy}px)` },
    ],
  },
};
