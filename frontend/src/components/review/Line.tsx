import { useEffect, useMemo, useRef, useState } from 'react';

const LOOKS = [
  { back: '#8b7766', front: '#e9663f', cap: '#8b7766' }, // robin
  { back: '#5b8fcb', front: '#f3d257', cap: '#3f74b5' }, // blue tit
  { back: '#a9805a', front: '#eadfce', cap: '#8a5f3e' }, // sparrow
  { back: '#8b7766', front: '#e9663f', cap: '#8b7766' },
  { back: '#7da565', front: '#e4e39a', cap: '#5f8b4d' }, // greenfinch
];
const RISE = 60; // how much higher the line hangs at the edges of the window
const KNOT = -15; // where it passes through the clip, above the card

interface Perch {
  x: number;
  y: number;
}

/** Height of the line at a distance from the middle. */
function lineAt(x: number, wide: number): number {
  const t = 1 - Math.min(1, Math.abs(x) / (wide / 2));
  const [a, b] = [KNOT - RISE, KNOT];
  return (1 - t) ** 2 * a + 2 * t * (1 - t) * ((a + b) / 2 + 9) + t * t * b;
}

/** Places to sit: beside the cards, taking turns left and right; then above the card's left half
 *  (the pet has the right one). */
function perches(wide: number, half: number): Perch[] {
  const out: Perch[] = [];
  const put = (x: number) => out.push({ x, y: lineAt(x, wide) });
  for (let d = half + 40, i = 0; d < wide / 2 - 16; d += 39, i += 1) {
    put(-d - ((i * 7) % 5));
    put(d + ((i * 11) % 6));
  }
  for (let x = -half + 34; x < -56; x += 41) put(x);
  return out;
}

function Bird({ i, at, fresh, party }: { i: number; at: Perch; fresh: boolean; party: boolean }) {
  const look = LOOKS[(i * 3 + (i >> 2)) % LOOKS.length];
  const [away, setAway] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const toLeft = at.x > 0 !== (i % 5 === 3); // most of them look at the cards
  return (
    <span
      className={`rv-bird${fresh ? ' is-fresh' : ''}${away ? ' is-away' : ''}${party ? ' is-party' : ''}`}
      style={{ left: `calc(50% + ${at.x.toFixed(1)}px)`, top: at.y, ['--late' as string]: `${(i * 137) % 9}s`, ['--turn' as string]: `${i * 45}ms`, ['--from' as string]: at.x > 0 ? '1' : '-1' }}
      onClick={() => {
        if (away) return;
        setAway(true);
        timer.current = window.setTimeout(() => setAway(false), 2600);
      }}
    >
      <svg viewBox="0 0 40 36" width="36" height="32.400" style={toLeft ? undefined : { scale: '-1 1' }}>
        <g stroke="#3a4150" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
          <path d="M17 29v6M23 29v6" fill="none" />
          <g>
            <path d="M29 20l10-3-3 7-8 3z" fill={look.cap} />
            <path d="M5 15C5 7 11 3 17 4c6 .6 9 5 12 9 4 5 3 12-3 15-6 3.500-15 3-18.500-2C5 23 5 19 5 15z" fill={look.back} />
            <path d="M5.500 15.500C6 11 9 10 12 12c5 3 9 8 7 17-5 1-9.500 0-11.500-3-1.800-3-2.200-7-2-10.500z" fill={look.front} stroke="none" />
            <path d="M5 15C5 7 11 3 17 4c6 .6 9 5 12 9 4 5 3 12-3 15-6 3.500-15 3-18.500-2C5 23 5 19 5 15z" fill="none" />
            <path d="M5.200 12.500L.8 14.200l4.400 2z" fill="#f0b429" />
            <circle cx="11" cy="10.500" r="1.500" fill="#3a4150" stroke="none" className="rv-bird-eye" />
            <path d="M9 11q2 1.600 4 0" fill="none" strokeWidth="1.600" className="rv-bird-asleep" />
            <path d="M18 15c6-2 11 1 12 5-3 4-9 5-13 1z" fill={look.cap} className="rv-bird-wing" />
          </g>
        </g>
      </svg>
    </span>
  );
}

/**
 * The line the cards hang on, by one clip, and the birds on it: one for every card that is done.
 * `party`: the round is over, they all take off once and settle again.
 */
export function Line({ birds, party = false }: { birds: number; party?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(() => window.innerWidth);
  const [half, setHalf] = useState(310); // half a card
  useEffect(() => {
    const stage = box.current?.closest<HTMLElement>('.rv-stage');
    if (!stage) return;
    const ro = new ResizeObserver(() => {
      setWide(stage.clientWidth);
      setHalf(Math.round((box.current?.parentElement?.offsetWidth ?? 620) / 2));
    });
    ro.observe(stage);
    return () => ro.disconnect();
  }, []);
  const places = useMemo(() => perches(wide, half), [wide, half]);
  const n = Math.min(birds, places.length);
  // those there from the beginning have been sitting; only later ones come flying
  const had = useRef(party ? n : birds);
  useEffect(() => {
    if (n < had.current) had.current = n;
  }, [n]);
  const [a, b] = [KNOT - RISE, KNOT];
  const c = (a + b) / 2 + 9;
  return (
    <div className="rv-wire" ref={box} style={{ width: wide }} aria-hidden="true">
      <svg className="rv-string" width={wide} height={RISE + 40} viewBox={`${-wide / 2} ${a - 10} ${wide} ${RISE + 40}`}>
        <path d={`M${-wide / 2} ${a}Q${-wide / 4} ${c} 0 ${b}Q${wide / 4} ${c} ${wide / 2} ${a}`} />
      </svg>
      {places.slice(0, n).map((p, i) => (
        <Bird key={i} i={i} at={p} fresh={!party && i >= had.current} party={party} />
      ))}
      <svg className="rv-clip" viewBox="0 0 52 44" width="52" height="44">
        <g stroke="#3a4150" strokeWidth="2.400" strokeLinejoin="round" strokeLinecap="round">
          <path d="M17 24C12 12 15 4 26 4s14 8 9 20" fill="none" strokeWidth="5.500" />
          <path d="M17 24C12 12 15 4 26 4s14 8 9 20" fill="none" stroke="#c9d1dc" strokeWidth="1.900" />
          <path d="M9 23h34l4 17H5z" fill="#4a5568" />
          <path d="M12 28h28" stroke="#8c97a8" strokeWidth="2" />
        </g>
      </svg>
    </div>
  );
}
