/**
 * 像素小镇: a small town at dusk, all of it drawn on one grid. Every card that is done lights a
 * window; the week is a row of letter boxes and a pigeon brings the card there, the documents
 * are boards on a signpost, and the camp fire gets bigger with the days in a row.
 */
import { memo, type CSSProperties, type ReactNode } from 'react';
import { PICTURE, placed, range, scatter, useDocs, useFresh, useLoop, usePlay, useStreak, useWeek, type World } from './kit';
import './town.css';

/** One square of the town is five units of the picture: 320 × 180 squares. */
const Q = 5;
type Box = [number, number, number, number];
const boxes = (list: Box[]) => list.map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h${-w}z`).join('');

/** Figures three squares wide and five high. */
const GLYPH: Record<string, string[]> = {
  0: ['###', '#.#', '#.#', '#.#', '###'], 1: ['.#.', '##.', '.#.', '.#.', '###'], 2: ['###', '..#', '###', '#..', '###'], 3: ['###', '..#', '.##', '..#', '###'], 4: ['#.#', '#.#', '###', '..#', '..#'],
  5: ['###', '#..', '###', '..#', '###'], 6: ['###', '#..', '###', '#.#', '###'], 7: ['###', '..#', '.#.', '.#.', '.#.'], 8: ['###', '#.#', '###', '#.#', '###'], 9: ['###', '#.#', '###', '..#', '###'],
};
function Num({ n }: { n: number }) {
  const s = String(Math.min(999, n));
  return (
    <svg className="tw-num" viewBox={`0 0 ${s.length * 4 - 1} 5`} style={{ ['--w' as string]: s.length * 4 - 1 }} shapeRendering="crispEdges" aria-hidden="true">
      {[...s].map((c, i) => <path key={i} d={boxes(GLYPH[c].flatMap((row, y) => [...row].flatMap((v, x): Box[] => (v === '#' ? [[x + i * 4, y, 1, 1]] : []))))} fill="currentColor" />)}
    </svg>
  );
}

/* ---------- the houses ---------- */
interface House { x: number; w: number; top: number; wall: string; dark: string; roof: string; edge: string; kind: 'gable' | 'flat' | 'step' | 'tower'; cols: number; rows: number; door?: number }
const GROUND = 146;
const HOUSES: House[] = [
  // the ones at the back, then those in front of them
  { x: 4, w: 24, top: 74, wall: '#4d4186', dark: '#3f3573', roof: '#7a4a78', edge: '#935c8d', kind: 'gable', cols: 2, rows: 4 },
  { x: 62, w: 22, top: 62, wall: '#53478f', dark: '#443a7a', roof: '#5c3f77', edge: '#775694', kind: 'step', cols: 2, rows: 5 },
  { x: 234, w: 22, top: 70, wall: '#4d4186', dark: '#3f3573', roof: '#7a4a78', edge: '#935c8d', kind: 'gable', cols: 2, rows: 4 },
  { x: 290, w: 24, top: 58, wall: '#53478f', dark: '#443a7a', roof: '#4a5a8f', edge: '#6377b0', kind: 'tower', cols: 2, rows: 5 },
  { x: 22, w: 28, top: 88, wall: '#8a5a72', dark: '#744a62', roof: '#3f5f8a', edge: '#5a7fae', kind: 'gable', cols: 2, rows: 3, door: 10 },
  { x: 48, w: 26, top: 104, wall: '#5e6f9c', dark: '#4d5c86', roof: '#a04f5c', edge: '#c46a72', kind: 'step', cols: 2, rows: 2, door: 10 },
  { x: 248, w: 28, top: 98, wall: '#7a6a9c', dark: '#665786', roof: '#a04f5c', edge: '#c46a72', kind: 'gable', cols: 2, rows: 2, door: 11 },
  { x: 274, w: 24, top: 84, wall: '#a06a5c', dark: '#87564b', roof: '#4d4478', edge: '#6b60a0', kind: 'flat', cols: 2, rows: 3, door: 9 },
];
const grid = (h: House): { x: number; y: number }[] => {
  const gap = (h.w - h.cols * 5) / (h.cols + 1);
  return range(h.rows).flatMap((r) => range(h.cols).map((c) => ({ x: Math.round(h.x + gap + c * (5 + gap)), y: h.top + 5 + r * 11 })));
};
/** Windows that can be seen, one here, one there. */
const PANES = (() => {
  const all = HOUSES.flatMap((h, i) => grid(h).filter((p) => p.y < GROUND - 16 && !HOUSES.slice(i + 1).some((o) => p.x + 5 > o.x - 2 && p.x < o.x + o.w + 2 && p.y + 7 > o.top - (o.kind === 'gable' ? 13 : 6))));
  const [a, b] = [0, 1].map((side) => all.filter((p) => (p.x > 160 ? 1 : 0) === side).sort((p, q) => ((p.x * 13 + p.y * 29) % 83) - ((q.x * 13 + q.y * 29) % 83)));
  return range(Math.max(a.length, b.length)).flatMap((i) => [a[i], b[i]].filter(Boolean));
})();

function Walls({ h }: { h: House }) {
  const { x, w, top, wall, dark, roof, edge, kind, door } = h;
  const bricks: Box[] = range(Math.floor((GROUND - top) / 7)).flatMap((i): Box[] => [[x + 2 + ((i * 7) % (w - 7)), top + 3 + i * 7, 3, 1], [x + 2 + ((i * 11 + 9) % (w - 7)), top + 6 + i * 7, 2, 1]]);
  return (
    <g>
      <path d={boxes([[x, top, w, GROUND - top]])} fill={wall} />
      <path d={boxes([[x + w - 3, top, 3, GROUND - top], ...bricks])} fill={dark} />
      {kind === 'gable' && <path d={boxes(range(Math.ceil(w / 4) + 1).map((i): Box => [x - 2 + i * 2, top - 1 - i * 2, w + 4 - i * 4, 2]).filter((b) => b[2] > 0))} fill={roof} />}
      {kind === 'gable' && <path d={boxes([[x - 2, top, w + 4, 1], ...range(Math.ceil(w / 4) + 1).map((i): Box => [x - 2 + i * 2, top - 1 - i * 2, 2, 2])])} fill={edge} />}
      {kind === 'step' && <path d={boxes([[x - 2, top - 2, w + 4, 3], [x + 1, top - 6, w - 2, 4], [x + 5, top - 9, w - 10, 3]])} fill={roof} />}
      {kind === 'step' && <path d={boxes([[x - 2, top - 2, w + 4, 1], [x + 1, top - 6, w - 2, 1], [x + 5, top - 9, w - 10, 1]])} fill={edge} />}
      {kind === 'flat' && <path d={boxes([[x - 1, top - 3, w + 2, 4], ...range(Math.floor(w / 5)).map((i): Box => [x + i * 5, top - 5, 3, 2])])} fill={roof} />}
      {kind === 'flat' && <path d={boxes([[x - 1, top - 3, w + 2, 1]])} fill={edge} />}
      {kind === 'tower' && <path d={boxes(range(10).map((i): Box => [x + Math.floor(i * 1.2), top - 2 - i * 3, w - 2 * Math.floor(i * 1.2), 3]))} fill={roof} />}
      {kind === 'tower' && <path d={boxes([[x - 2, top - 1, w + 4, 2], [x + w / 2, top - 38, 1, 9], [x + w / 2 + 1, top - 38, 5, 3], ...range(10).map((i): Box => [x + Math.floor(i * 1.2), top - 2 - i * 3, 1, 3])])} fill={edge} />}
      {door !== undefined && (
        <>
          <path d={boxes([[x + door - 1, GROUND - 14, 8, 14]])} fill={dark} />
          <path d={boxes([[x + door, GROUND - 13, 6, 13]])} fill="#33241f" />
          <path d={boxes([[x + door + 1, GROUND - 12, 4, 5], [x + door + 1, GROUND - 6, 4, 5]])} fill="#5a3d30" />
          <path d={boxes([[x + door + 4, GROUND - 7, 1, 1]])} fill="#ffcf6e" />
        </>
      )}
    </g>
  );
}

/** What is up in the sky: rows of a colour, and between two of them a chequer. */
const SKY = ['#1b1740', '#251d50', '#352560', '#4c2f6e', '#6d3c78', '#96507c', '#c26c78', '#e79270'];
const EDGES = [0, 24, 46, 66, 84, 100, 114, 126, 146];

const SMOKE: Keyframe[] = [
  { transform: 'translate(0, 0) scale(0.5)', opacity: 0 },
  { transform: 'translate(calc(var(--u) * 5), calc(var(--u) * -25)) scale(1)', opacity: 0.55, offset: 0.25 },
  { transform: 'translate(calc(var(--u) * 20), calc(var(--u) * -70)) scale(1.5)', opacity: 0.3, offset: 0.7 },
  { transform: 'translate(calc(var(--u) * 30), calc(var(--u) * -95)) scale(2)', opacity: 0 },
];
const BLINK: Keyframe[] = [{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0.15, offset: 0.78 }, { opacity: 1, offset: 0.9 }, { opacity: 1 }];
const SAIL: Keyframe[] = [{ transform: 'translate(0, 0)' }, { transform: 'translate(calc(var(--u) * 1900), 0)' }];

function Tree({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  const rows: [number, number][] = [[1, 3], [2, 5], [3, 7], [2, 5], [4, 9], [5, 11], [3, 7], [5, 11], [6, 13], [7, 15]];
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d={boxes([[-1, -4, 3, 4]])} fill="#4a2f35" />
      <path d={boxes(rows.map(([half, w], i): Box => [-half + 0, -24 + i * 2, w, 2]))} fill="#2c5a58" />
      <path d={boxes(rows.map(([half, w], i): Box => [half - Math.floor(w / 3) + 1, -24 + i * 2, Math.floor(w / 3), 2]))} fill="#1f4348" />
      <path d={boxes(rows.filter((_, i) => i % 3 === 1).map(([half], i): Box => [-half + 1, -22 + i * 6, 2, 1]))} fill="#4a8a74" />
    </g>
  );
}

const Scene = memo(function Scene() {
  const r = scatter(41);
  const hills = (base: number, high: number, step: number) => {
    let h = base;
    return range(Math.ceil(320 / step)).map((i): Box => {
      h = Math.max(base - high, Math.min(base, h + Math.round((r() - 0.5) * 5)));
      return [i * step, h, step, GROUND - h];
    });
  };
  const far = hills(122, 20, 4);
  const near = hills(134, 14, 3);
  const cloud = (x: number, y: number, w: number): Box[] => [[x, y, w, 2], [x + 4, y - 2, w - 11, 2], [x + 9, y - 4, Math.max(4, w - 24), 2], [x + 3, y + 2, w - 9, 1]];
  return (
    <svg {...PICTURE} shapeRendering="crispEdges">
      <defs>
        {SKY.slice(1).map((c, i) => (
          <pattern key={c} id={`tw-d${i}`} width="2" height="2" patternUnits="userSpaceOnUse">
            <path d="M0 0h1v1H0zM1 1h1v1H1z" fill={c} />
          </pattern>
        ))}
      </defs>
      <g transform={`scale(${Q})`}>
        {SKY.map((c, i) => <rect key={c} y={EDGES[i]} width="320" height={EDGES[i + 1] - EDGES[i] + 40} fill={c} />)}
        {SKY.slice(1).map((c, i) => <rect key={c} y={EDGES[i + 1] - 6} width="320" height="6" fill={`url(#tw-d${i})`} />)}
        <path d={boxes(range(64).map((): Box => [Math.floor(r() * 320), 11 + Math.floor(r() ** 1.6 * 80), 1, 1]))} fill="#e8defc" opacity=".8" />
        <path d={boxes([[118, 26, 1, 3], [117, 27, 3, 1], [214, 20, 1, 3], [213, 21, 3, 1], [44, 34, 1, 3], [43, 35, 3, 1]])} fill="#fff" />
        {/* the moon, a little eaten */}
        <path d={boxes([[96, 14, 8, 1], [94, 15, 12, 1], [93, 16, 14, 2], [92, 18, 16, 8], [93, 26, 14, 2], [94, 28, 12, 1], [96, 29, 8, 1]])} fill="#fff0c4" />
        <path d={boxes([[96, 18, 3, 3], [102, 23, 3, 2], [99, 26, 2, 1], [103, 17, 2, 1]])} fill="#e6c894" />
        <path d={boxes([...cloud(130, 74, 46), ...cloud(196, 88, 40), ...cloud(20, 60, 34), ...cloud(270, 46, 38)])} fill="#8d5587" opacity=".55" />
        <path d={boxes(far)} fill="#5d3b74" />
        <path d={boxes(near)} fill="#3f2f62" />
        {/* the wood behind the town */}
        {[88, 97, 107, 118, 131, 143, 156, 167, 180, 192, 203, 213, 222, 231].map((x, i) => <Tree key={x} x={x} y={146} s={[1.1, 0.8, 1.25, 0.9][i % 4]} />)}
        {HOUSES.map((h, i) => <Walls key={i} h={h} />)}
        {/* chimneys */}
        <path d={boxes([[40, 70, 4, 9], [262, 82, 4, 8], [10, 58, 3, 8]])} fill="#5a3f56" />
        <path d={boxes([[39, 69, 6, 2], [261, 81, 6, 2], [9, 57, 5, 2]])} fill="#80607c" />
        {/* windows without light */}
        <path d={boxes(PANES.map((p): Box => [p.x - 1, p.y - 1, 7, 9]))} fill="#2a2150" />
        <path d={boxes(PANES.flatMap((p): Box[] => [[p.x, p.y, 2, 3], [p.x + 3, p.y, 2, 3], [p.x, p.y + 4, 2, 3], [p.x + 3, p.y + 4, 2, 3]]))} fill="#3b3070" />
        <Tree x={84} y={147} s={1.5} />
        <Tree x={236} y={147} s={1.35} />
        {/* lamps along the street */}
        {[92, 228].map((x) => (
          <g key={x}>
            <path d={boxes([[x, 122, 1, 24], [x - 1, 144, 3, 2], [x - 2, 121, 5, 1], [x - 1, 114, 3, 1]])} fill="#1c1636" />
            <path d={boxes([[x - 1, 115, 3, 6]])} fill="#ffe49a" />
          </g>
        ))}
      </g>
    </svg>
  );
});

const Panes = memo(function Panes({ done, total, party }: { done: number; total: number; party: boolean }) {
  const n = Math.min(done, PANES.length);
  const fresh = useFresh(n);
  const want = Math.min(PANES.length, Math.max(done, total, 1));
  return (
    <>
      <svg {...PICTURE} shapeRendering="crispEdges">
        {/* at these somebody is about to come home */}
        <path transform={`scale(${Q})`} d={boxes(PANES.slice(n, want).flatMap((p): Box[] => [[p.x - 1, p.y + 8, 7, 1], [p.x + 2, p.y + 3, 1, 1]]))} fill="#ffb84d" />
      </svg>
      {PANES.slice(0, n).map((p, i) => (
        <div key={i} className={`rv-mark tw-pane${i >= fresh ? ' is-fresh' : ''}${party ? ' is-party' : ''}`} style={{ ...placed((p.x + 2.5) * Q, (p.y + 3.5) * Q, 11 * Q, 13 * Q), ['--turn' as string]: `${((i * 5) % 8) * 100}ms` } as CSSProperties}>
          <svg viewBox="-3 -3 11 13" shapeRendering="crispEdges">
            <path d={boxes([[-2, -2, 9, 11], [-3, 0, 11, 7]])} fill="#ffb84d" opacity=".24" />
            <path d={boxes([[-1, -1, 7, 9]])} fill="#7a4a3a" />
            <path d={boxes([[0, 0, 2, 3], [3, 0, 2, 3], [0, 4, 2, 3], [3, 4, 2, 3]])} fill="#ffd56b" />
            <path d={boxes([[0, 0, 1, 1], [3, 0, 1, 1], [0, 4, 1, 1]])} fill="#fff6d0" />
            {/* a cat, a plant, a head: who lives there */}
            {i % 5 === 1 && <path d={boxes([[0, 5, 2, 2], [0, 4, 1, 1], [1, 6, 3, 1]])} fill="#4a2f45" />}
            {i % 5 === 3 && <path d={boxes([[3, 5, 2, 2], [4, 4, 1, 1]])} fill="#3f7a5c" />}
            {i % 5 === 4 && <path d={boxes([[1, 4, 1, 1], [0, 5, 2, 2]])} fill="#8a4a52" />}
            <path d={boxes([[-1, 8, 7, 1]])} fill="#a8674a" />
          </svg>
        </div>
      ))}
    </>
  );
});

/** Rockets over the roofs when a round is finished: rings of squares. */
function Rockets() {
  return (
    <>
      {[[300, 190, '#ff8fa3', 0], [1270, 150, '#ffd56b', 0.35], [470, 110, '#8be0ff', 0.7], [1120, 220, '#a4f0a0', 1.05], [180, 260, '#ffd56b', 1.4], [1430, 210, '#d9a4ff', 1.75]].map(([x, y, c, late], i) => (
        <svg key={i} className="tw-rocket" viewBox="-16 -16 32 32" shapeRendering="crispEdges" style={{ ...placed(Number(x), Number(y), 190, 190), animationDelay: `${late}s` }}>
          {[5, 9, 13].map((d, k) => <path key={d} d={boxes(range(8).map((a): Box => [Math.round(Math.cos((a * Math.PI) / 4 + k * 0.39) * d), Math.round(Math.sin((a * Math.PI) / 4 + k * 0.39) * d), k === 1 ? 2 : 1, k === 1 ? 2 : 1]))} fill={k === 2 ? '#fff' : String(c)} />)}
        </svg>
      ))}
    </>
  );
}

const Back = memo(function Back() {
  const { done, total, party } = usePlay();
  const smoke = useLoop('.tw-puff', SMOKE);
  const stars = useLoop('.tw-star', BLINK);
  const cloud = useLoop('.tw-cloud', SAIL);
  return (
    <>
      <Scene />
      <div ref={stars}>
        {[[610, 88], [1180, 128], [1500, 96], [250, 122], [860, 70]].map(([x, y], i) => <i key={i} className="tw-star" data-sec={5 + i * 1.3} data-late={i * 2.1} style={placed(x, y, 5, 5)} />)}
      </div>
      <div ref={cloud}>
        <svg className="tw-cloud" data-sec="240" data-late="70" viewBox="0 0 52 12" shapeRendering="crispEdges" style={placed(-160, 290, 260, 60)}>
          <path d={boxes([[10, 0, 16, 2], [6, 2, 30, 2], [2, 4, 44, 3], [0, 7, 52, 2], [8, 9, 34, 1]])} fill="#a06590" opacity=".8" />
          <path d={boxes([[10, 0, 16, 1], [26, 2, 10, 1], [36, 4, 10, 1]])} fill="#cf8c9c" />
        </svg>
      </div>
      <Panes done={done} total={total} party={party} />
      <div ref={smoke}>
        {[[210, 338], [1320, 398], [57, 278]].flatMap(([x, y], c) => range(3).map((i) => <i key={`${c}${i}`} className="tw-puff" data-sec="7" data-late={i * 2.33 + c} style={placed(x, y, 15, 15)} />))}
      </div>
      {party && <Rockets />}
    </>
  );
});

/* ---------- the street ---------- */
function Stage({ box, children, ...rest }: { box: string; children: ReactNode; className?: string }) {
  return <svg viewBox={box} shapeRendering="crispEdges" aria-hidden="true" {...rest}>{children}</svg>;
}

const TURNS: Keyframe[] = [{ opacity: 1 }, { opacity: 1, offset: 0.499 }, { opacity: 0, offset: 0.5 }, { opacity: 0, offset: 0.999 }, { opacity: 1 }];
/** The fire, in two drawings that take turns; bigger with every few days. */
function Fire() {
  const streak = useStreak();
  const box = useLoop('.tw-lick', TURNS);
  const size = streak < 2 ? 0 : streak < 4 ? 1 : streak < 7 ? 2 : streak < 14 ? 3 : 4;
  const flame = (k: number): [Box[], Box[], Box[]] => {
    const h = 5 + size * 4;
    const w = 5 + size * 2;
    const lay = (scale: number): Box[] => range(Math.round(h * scale)).map((i): Box => {
      const t = i / Math.max(1, h * scale - 1);
      const half = Math.max(0.5, (w * scale * (t < 0.3 ? 0.75 + t : 1.05 * (1 - (t - 0.3) / 0.72))) / 2);
      const sway = Math.round(Math.sin(i * 0.75 + k * 3) * (0.4 + t * 1.5));
      return [Math.round(-half) + sway, -4 - i, Math.max(1, Math.round(half * 2)), 1];
    });
    return [lay(1), lay(0.66), lay(0.34)];
  };
  return (
    <div className="rv-days tw-fire" ref={box} data-prop role="img" aria-label={streak > 1 ? `连续 ${streak} 天` : '刚点着'} title={streak > 1 ? `你连续复习了 ${streak} 天，火堆烧到了这么旺` : '每天复习，火堆就会更旺'}>
      <Stage box="-13 -28 26 32">
        <path d={boxes([[-12, 1, 24, 2], [-10, 3, 20, 1]])} fill="#1c1636" opacity=".6" />
        {[0, 1].map((k) => (
          <g key={k} className="tw-lick" data-sec=".56" data-late={k * 0.28}>
            {flame(k).map((f, i) => <path key={i} d={boxes(f)} fill={['#f0603f', '#ffb03b', '#fff0a8'][i]} />)}
            <path d={boxes([[k ? -7 : 6, -10 - size * 3, 1, 1], [k ? 4 : -5, -14 - size * 3, 1, 1]])} fill="#ffb03b" />
          </g>
        ))}
        <path d={boxes([[-9, -2, 18, 2], [-7, 0, 14, 2], [-10, -1, 2, 2], [8, -1, 2, 2]])} fill="#6b4030" />
        <path d={boxes([[-9, -2, 2, 1], [6, 0, 2, 1], [-3, -2, 4, 1]])} fill="#a8674a" />
        <path d={boxes([[-12, 0, 3, 2], [9, 0, 3, 2], [-6, 2, 3, 1], [3, 2, 3, 1]])} fill="#6a6090" />
      </Stage>
      <Num n={Math.max(1, streak)} />
    </div>
  );
}

function Sign() {
  const docs = useDocs();
  return (
    <div className="rv-docs tw-sign" data-prop aria-hidden="true">
      {docs.map((d, i) => (
        <span key={d.title} className={`${i % 2 ? 'is-left' : ''}${d.here ? ' is-here' : ''}`}>
          <b>{d.title}</b>
        </span>
      ))}
    </div>
  );
}

const POSTS = ['#d9566b', '#4f8fd0', '#58a86a', '#d9944a', '#a06ad0', '#4fb0b0', '#d9566b', '#7a78a8'];
function LetterBoxes() {
  const week = useWeek();
  return (
    <div className="rv-week tw-boxes" data-prop role="group" aria-label="接下来七天">
      {week.map((s, i) => (
        <div key={i} data-slot={i + 1} className={`${s.n ? 'is-some' : ''}${s.more ? ' is-new' : ''}`} style={{ ['--c' as string]: POSTS[i] }}>
          <b>{s.n ? <><span className="tw-read">{s.n}</span><Num n={s.n} /></> : ''}</b>
          <Stage box="0 0 16 22" key={s.more}>
            <path d={boxes([[7, 13, 3, 9]])} fill="#4a3150" />
            <path d={boxes([[2, 4, 12, 10], [3, 3, 10, 1], [4, 2, 8, 1]])} fill="var(--c)" />
            <path d={boxes([[2, 12, 12, 2], [12, 4, 2, 10]])} fill="#000" opacity=".24" />
            <path d={boxes([[4, 3, 6, 1], [3, 5, 1, 4]])} fill="#fff" opacity=".5" />
            <path d={boxes([[4, 7, 7, 2]])} fill="#1c1636" />
            {/* the flag is up when something is in it */}
            <g className="tw-flag"><path d={boxes(s.n ? [[14, 0, 1, 8], [15, 0, 1, 3], [13, 0, 1, 3]] : [[14, 8, 1, 5]])} fill={s.n ? '#ffd56b' : '#6a6090'} /></g>
            {s.n > 0 && <path d={boxes([[5, 5, 5, 3]])} fill="#fff6dc" />}
          </Stage>
          <small>{s.name}</small>
        </div>
      ))}
    </div>
  );
}

function Desk() {
  return (
    <>
      <div className="rv-floor tw-street" />
      <div className="rv-props">
        <Sign />
        <Fire />
        <LetterBoxes />
      </div>
    </>
  );
}

/** Two chains: the card is a sign that hangs in the street. */
function Hold() {
  return (
    <>
      <i className="tw-chain" aria-hidden="true" />
      <i className="tw-chain is-right" aria-hidden="true" />
    </>
  );
}

const BIRD = (up: boolean) => `<g class="tw-frame is-${up ? 0 : 1}" shape-rendering="crispEdges"><path fill="#cfd6f2" d="${boxes([[4, 7, 9, 4], [3, 8, 1, 2], [13, 5, 3, 4], [1, 7, 3, 2]])}"/><path fill="#9aa4d0" d="${boxes(up ? [[6, 1, 5, 2], [7, 3, 5, 2], [8, 5, 4, 2]] : [[7, 9, 5, 2], [6, 11, 5, 2], [5, 13, 4, 1]])}"/><path fill="#ffb84d" d="${boxes([[16, 6, 2, 1]])}"/><path fill="#1c1636" d="${boxes([[14, 6, 1, 1]])}"/><path fill="#fff6dc" d="${boxes([[7, 12, 7, 5]])}"/><path fill="#d9566b" d="${boxes([[10, 14, 1, 1]])}"/></g>`;

export const TOWN: World = {
  id: 'town',
  hours: false,
  Back,
  Hold,
  Desk,
  flight: {
    ms: 1050,
    // squares do not glide
    easing: 'steps(18)',
    thing: `<svg width="72" height="72" viewBox="0 0 19 18">${BIRD(true)}${BIRD(false)}</svg>`,
    path: (dx, dy) => [
      { transform: 'none' },
      { transform: `translate(${dx * 0.22}px, ${dy * -0.14}px)`, offset: 0.36 },
      { transform: `translate(${dx * 0.7}px, ${dy * 0.02}px)`, offset: 0.7 },
      { transform: `translate(${dx}px, ${dy}px)` },
    ],
  },
};
