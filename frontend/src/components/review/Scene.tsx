import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { skyAt, type Season, type Sky, type SkyChoice } from '../../lib/sky';

/** The time, and what it looks like outside at that time. */
export function useSky(choice: SkyChoice, dark: boolean): { now: Date; sky: Sky } {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 20_000);
    return () => window.clearInterval(t);
  }, []);
  return useMemo(() => ({ now, sky: skyAt(now, choice, dark) }), [now, choice, dark]);
}

/** The same scattered numbers every time. */
function scatter(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Where sun and moon stand; the middle of the window is behind the cards. */
const onArc = (way: number) => ({ x: 120 + way * 1360, y: 430 - Math.sin(Math.PI * way) * 330 });

function moonPath(r: number, phase: number): string {
  const lit = Math.cos(2 * Math.PI * phase); // 1 new … -1 full
  const right = phase < 0.5;
  return `M0 ${-r}A${r} ${r} 0 0 ${right ? 1 : 0} 0 ${r}A${Math.abs(lit) * r} ${r} 0 0 ${lit > 0 === right ? 0 : 1} 0 ${-r}Z`;
}

const HOUSES: [number, number, number, number, string][] = [
  // x, foot, width, height, wall
  [150, 604, 52, 40, '#e8d9bf'],
  [214, 596, 44, 56, '#b9685a'],
  [270, 598, 60, 42, '#d6dde6'],
  [346, 604, 46, 48, '#e6c98f'],
  [1196, 620, 54, 42, '#d6dde6'],
  [1262, 612, 46, 54, '#e6c98f'],
  [1384, 600, 58, 44, '#b9685a'],
  [1454, 600, 46, 52, '#e8d9bf'],
];
const WINDOWS = HOUSES.flatMap(([x, y, w, h], i) => {
  const n = w > 50 ? 3 : 2;
  const rows = h > 50 ? 2 : 1;
  return Array.from({ length: n * rows }, (_, k) => ({
    x: x + (w / (n + 1)) * ((k % n) + 1) - 4.5,
    y: y - h + 11 + Math.floor(k / n) * 19,
    order: (i * 7 + k * 5) % 23,
  }));
}).sort((a, b) => a.order - b.order);

const TREES: [number, number, number][] = [
  // x, foot, size
  [70, 672, 1], [112, 664, 0.72], [420, 690, 0.9], [462, 694, 0.66], [1138, 698, 0.7], [1176, 690, 0.95], [1516, 658, 1.05], [1562, 668, 0.75],
];

function Tree({ x, y, s, season }: { x: number; y: number; s: number; season: Season }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      {season === 'winter' ? (
        <>
          <rect x="-3" y="-10" width="6" height="14" className="sc-trunk" />
          <path d="M0-84-17-52h8l-14 24h9L-28-6h56L14-28h9L9-52h8z" className="sc-pine" />
          <path d="M0-84-17-52q9 5 17-1 8 6 17 1zM-23-28q12 6 23-1 11 7 23 1L14-34q-14 7-28 0z" className="sc-snow" />
        </>
      ) : (
        <>
          <path d="M-2.500 4V-30h5V4z" className="sc-trunk" />
          <path d="M0-82c17 0 26 14 24 27 9 6 7 24-6 27-6 5-12 4-18 1-6 3-12 4-18-1-13-3-15-21-6-27-2-13 7-27 24-27z" className="sc-leaf" />
        </>
      )}
    </g>
  );
}

function Clock({ now }: { now: Date }) {
  const m = now.getMinutes();
  const h = (now.getHours() % 12) + m / 60;
  return (
    <g transform="translate(1335 452)" className="sc-clock">
      <circle r="14" className="sc-face" />
      <path d="M0 0V-7.500" transform={`rotate(${h * 30})`} className="sc-hand" strokeWidth="2.600" />
      <path d="M0 0V-11" transform={`rotate(${m * 6})`} className="sc-hand" strokeWidth="1.700" />
    </g>
  );
}

/** Things that move are elements of their own, not parts of the big picture: that way the
 *  graphics card moves them and nothing has to be painted again while one is thinking. */
const placed = (x: number, y: number, w: number, h: number): CSSProperties => ({
  left: `calc(50% + var(--u) * ${x - w / 2 - 800})`,
  bottom: `calc(var(--u) * ${900 - y - h / 2})`,
  width: `calc(var(--u) * ${w})`,
  height: `calc(var(--u) * ${h})`,
});

const TURBINES: [number, number, number][] = [
  [236, 492, 0.86], [330, 506, 1.05], [1452, 474, 0.8],
];
const CLOUDS: [number, number, number, number][] = [
  [250, 150, 1, 210], [1330, 205, 0.8, 260], [820, 96, 0.62, 320], [90, 300, 0.55, 380],
];

const CLOUD = 'M-70 14c-14 0-22-9-20-19 2-9 11-13 19-11 3-15 17-23 31-20 10-15 36-15 45 2 15-6 32 3 32 18 13-2 23 6 23 16 0 9-8 14-18 14z';

/** Snow, petals, leaves or fireflies. */
/** Endless movements started from here and not from the style sheet: React listens for the end of
 *  every round of a CSS animation, and with fifty flakes that alone keeps the page awake. */
function useLoop(sel: string, frames: Keyframe[], on: unknown) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const running = Array.from(box.current?.querySelectorAll<HTMLElement>(sel) ?? [], (el) =>
      el.animate(frames.map((f) => ({ ...f, transform: String(f.transform ?? 'none').replace(/SWAY/g, el.dataset.sway ?? '0') })), {
        duration: Number(el.dataset.sec) * 1000,
        delay: Number(el.dataset.late) * -1000,
        iterations: Infinity,
      }),
    );
    return () => running.forEach((a) => a.cancel());
  }, [sel, frames, on]);
  return box;
}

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

function Smoke() {
  const box = useLoop('i', RISING, true);
  return (
    <div ref={box}>
      {HOUSES.filter((_, i) => i % 3 === 1).map(([x, y, w, h], i) =>
        [0, 1, 2].map((k) => <i key={`${x}${k}`} className="sc-smoke" data-sec="7.2" data-late={k * 2.4 + i} style={placed(x + w * 0.7 + 4, y - h - 38, 12, 12)} />),
      )}
    </div>
  );
}

function Fall({ kind }: { kind: NonNullable<Sky['falling']> }) {
  const bits = useMemo(() => {
    const r = scatter(kind.length * 97);
    return Array.from({ length: kind === 'snow' ? 46 : 15 }, (_, i) => {
      const near = r();
      return {
        i,
        sway: Math.round(r() * 90 - 30),
        sec: (kind === 'fireflies' ? 12 : kind === 'snow' ? 15 : 19) - near * 7,
        late: r() * 22,
        style: {
          left: `${r() * 104 - 2}%`,
          top: kind === 'fireflies' ? `${46 + r() * 32}%` : undefined,
          ['--s' as string]: (0.5 + near * 0.8).toFixed(2),
        } as CSSProperties,
      };
    });
  }, [kind]);
  const box = useLoop('i', kind === 'fireflies' ? GLOWING : FALLING, kind);
  return (
    <div className={`sc-fall is-${kind}`} ref={box}>
      {bits.map((b) => (
        <i key={b.i} style={b.style} data-sway={b.sway} data-sec={b.sec.toFixed(1)} data-late={b.late.toFixed(1)} />
      ))}
    </div>
  );
}

/**
 * The view from the window: paper hills behind each other, a small town with a clock that is
 * right, and as many lit windows in the evening as cards have been done today.
 */
export const Scene = memo(function Scene({ now, sky, plain, lit }: { now: Date; sky: Sky; plain: boolean; lit: number }) {
  const { hour, season } = sky;
  const stars = useMemo(() => {
    const r = scatter(11);
    return Array.from({ length: 70 }, (_, i) => ({ i, x: r() * 1600, y: r() ** 1.4 * 420, r: 0.7 + r() * 1.4, sky: r() < 0.7 ? 0 : r() < 0.5 ? 1 : 2 }));
  }, []);
  const at = onArc(sky.way);
  const evening = hour === 'night' || hour === 'dusk';
  const burning = evening ? Math.min(WINDOWS.length, 4 + lit) : 0;
  return (
    <div className="sc" aria-hidden="true">
      {!plain && (
        <>
          {hour === 'night' &&
            [0, 1, 2].map((k) => (
              <svg key={k} className={k ? 'sc-view sc-blink' : 'sc-view'} style={k ? { animationDelay: `${-k * 2.7}s` } : undefined} viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice">
                {stars.filter((s) => s.sky === k).map((s) => <circle key={s.i} cx={s.x} cy={s.y} r={s.r} className="sc-star" />)}
              </svg>
            ))}
          <svg className="sc-view" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice">
            <g transform={`translate(${at.x} ${at.y})`}>
              {hour === 'night' ? (
                <>
                  <circle r="33" className="sc-moon-dark" />
                  <path d={moonPath(33, sky.moon)} className="sc-moon" />
                </>
              ) : (
                <>
                  <circle r="96" className="sc-halo" />
                  <circle r="66" className="sc-halo" />
                  <circle r="42" className="sc-sun" />
                </>
              )}
            </g>
            {TURBINES.map(([x, y, s]) => (
              <path key={x} d="M-2.500 0-1.200-98h2.400L2.500 0z" transform={`translate(${x} ${y}) scale(${s})`} className="sc-turbine" />
            ))}
          </svg>
          {CLOUDS.map(([x, y, s, sec]) => (
            <svg key={x} className="sc-cloud" viewBox="-94 -40 188 56" style={{ ...placed(x, y, 188 * s, 56 * s), animationDuration: `${sec}s` }}>
              <path d={CLOUD} />
            </svg>
          ))}
          {TURBINES.map(([x, y, s], i) => (
            <svg key={x} className="sc-blades sc-turbine" viewBox="-50 -50 100 100" style={{ ...placed(x, y - 99 * s, 100 * s, 100 * s), animationDelay: `${-i * 4.3}s` }}>
              {[0, 120, 240].map((a) => (
                <path key={a} d="M0 0c4-6 3-28 .5-47C-2-28-2-8 0 0z" transform={`rotate(${a})`} />
              ))}
              <circle r="2.800" />
            </svg>
          ))}
          <svg className="sc-view" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice">
            <path className="sc-hill is-far" d="M0 566C120 500 220 470 330 500 460 535 520 470 660 455 800 440 880 520 1010 505 1150 488 1230 430 1360 452 1470 470 1540 500 1600 490V900H0z" />
            <path className="sc-hill is-mid" d="M0 622C110 575 240 560 360 596 480 632 600 640 760 610 920 580 1040 640 1180 612 1300 588 1420 560 1600 610V900H0z" />
            <g className="sc-town">
              <path d="M1317 612V420h36v192z" fill="#b9685a" />
              <path d="M1313 422l22-46 22 46z" className="sc-roof" />
              <path d="M1335 376V360" className="sc-hand" strokeWidth="2" />
              {HOUSES.map(([x, y, w, h, wall], i) => (
                <g key={x}>
                  {i % 3 === 1 && <path d={`M${x + w * 0.7} ${y - h - 8}v-24h8v24z`} fill="#8d6a5f" />}
                  <path d={`M${x} ${y + 14}V${y - h}h${w}v${h + 14}z`} fill={wall} />
                  <path d={`M${x - 5} ${y - h + 1}L${x + w * 0.24} ${y - h - 20}h${w * 0.52}L${x + w + 5} ${y - h + 1}z`} className="sc-roof" />
                </g>
              ))}
            </g>
            {WINDOWS.map((w, i) => (
              <rect key={i} x={w.x} y={w.y} width="9" height="11" className={i < burning ? 'sc-win is-lit' : 'sc-win'} />
            ))}
            <Clock now={now} />
            <path className="sc-hill is-near" d="M0 680C160 640 300 650 460 690 620 728 980 730 1140 690 1300 650 1460 640 1600 676V900H0z" />
            {TREES.map(([x, y, s]) => (
              <Tree key={x} x={x} y={y} s={s} season={season} />
            ))}
          </svg>
          {(season === 'winter' || season === 'autumn') && <Smoke />}
          {sky.falling && <Fall kind={sky.falling} />}
        </>
      )}
      <div className="sc-sill" />
    </div>
  );
});
