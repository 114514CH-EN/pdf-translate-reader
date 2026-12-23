/**
 * 小页 itself: a sheet of paper with two dog-ears, drawn part by part so that every part can
 * move — the sheet bends, the ears lag behind, the eyes follow the pointer and blink, the
 * arms and legs do what it is doing. On its belly are the first lines of the page that is
 * being read; when the page turns, its corner turns too.
 *
 * React decides what is shown (which eyes, which mouth); where everything is gets written
 * straight to the SVG on every frame.
 */
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type MutableRefObject, type RefObject } from 'react';
import type { PaperTint } from './appearance';
import type { PetMood } from './PetBody';
import { Blinker, type Soft, type SoftBody } from './soft';
import { seatHat, useSoft } from './useSoft';

/** how it feels, for the face only */
export type Face = 'calm' | 'happy' | 'excited' | 'sleepy' | 'bored' | 'curious' | 'dizzy' | 'startled';
/** what its hands are busy with, besides what the mood says */
export type Hands = 'catch' | 'point' | 'wave' | 'book' | null;
/** what a line on its belly stands for */
export type BellyLine = 'h' | 'p' | 'f' | 'i';

export const RIG_CONTENT = { left: 0.18, right: 0.82, top: 0.17, bottom: 0.992 };

export const TINTS: Record<PaperTint, { name: string; paper: string; back: string; ink: string; face: string; line: string }> = {
  white: { name: '白纸', paper: '#fdfcf9', back: '#e3e7ef', ink: '#3a4150', face: '#2b3242', line: '#c3cad7' },
  cream: { name: '旧书页', paper: '#fbf0d6', back: '#ead9ae', ink: '#5a4a33', face: '#42341f', line: '#d3bf92' },
  pink: { name: '樱花', paper: '#fdebee', back: '#f2c6cf', ink: '#6b3f4a', face: '#4d2833', line: '#e4b3be' },
  blue: { name: '晴天', paper: '#e8f1fc', back: '#bfd4ef', ink: '#33486a', face: '#22344f', line: '#aac3e2' },
  green: { name: '薄荷', paper: '#e7f5e9', back: '#bfdec4', ink: '#35573f', face: '#23402c', line: '#a9cfb1' },
  night: { name: '夜空', paper: '#38415f', back: '#56618a', ink: '#8593c9', face: '#eef2ff', line: '#6b78a6' },
};

const W = 66;
const YB = -11;
const YT = -77;
const n = (v: number) => v.toFixed(2);
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

type Eyes = 'dot' | 'arc' | 'shut' | 'dizzy';
type Mouth = 'smile' | 'open' | 'flat' | 'o' | 'grin' | 'wavy' | 'none';

function look(face: Face, mood: PetMood, held: boolean): { eyes: Eyes; mouth: Mouth; lid: number; big: number; brow: number } {
  if (face === 'dizzy') return { eyes: 'dizzy', mouth: 'wavy', lid: 0, big: 1, brow: 0 };
  if (mood === 'sleep') return { eyes: 'shut', mouth: 'none', lid: 0, big: 1, brow: 0 };
  if (mood === 'talk') return { eyes: face === 'happy' ? 'arc' : 'dot', mouth: 'open', lid: 0, big: 1, brow: 0 };
  if (held || face === 'startled') return { eyes: 'dot', mouth: 'o', lid: 0, big: 1.14, brow: 0.6 };
  if (mood === 'think') return { eyes: 'dot', mouth: 'flat', lid: 0.12, big: 1, brow: -0.8 };
  if (mood === 'listen') return { eyes: 'dot', mouth: 'smile', lid: 0, big: 1.08, brow: 0.5 };
  switch (face) {
    case 'happy':
      return { eyes: 'arc', mouth: 'grin', lid: 0, big: 1, brow: 0 };
    case 'excited':
      return { eyes: 'dot', mouth: 'grin', lid: 0, big: 1.16, brow: 0.7 };
    case 'sleepy':
      return { eyes: 'dot', mouth: 'smile', lid: 0.5, big: 0.96, brow: 0 };
    case 'bored':
      return { eyes: 'dot', mouth: 'flat', lid: 0.36, big: 1, brow: 0 };
    case 'curious':
      return { eyes: 'dot', mouth: 'smile', lid: 0, big: 1.1, brow: 0.9 };
    default:
      return { eyes: 'dot', mouth: 'smile', lid: 0, big: 1, brow: 0 };
  }
}

type Pt = [number, number];

/** where its hands are: left, right (its picture's left and right), relative to between its feet */
function handsAt(mood: PetMood, hands: Hands, held: boolean, face: Face, s: Soft, phase: number, dir: number): [Pt, Pt] {
  const t = s.t;
  if (hands === 'catch') return [[-31 + 2 * Math.sin(t * 9), -97 + 2 * Math.cos(t * 7)], [31 + 2 * Math.sin(t * 8), -97 + 2 * Math.sin(t * 9)]];
  if (held) return [[-45 - s.lean * 12, -84 + 3 * Math.sin(t * 11)], [45 - s.lean * 12, -84 + 3 * Math.cos(t * 12)]];
  if (hands === 'book') return [[-17, -22], [17, -22]];
  if (hands === 'point') {
    const out: Pt = [dir * (57 + 2.5 * Math.sin(t * 5)), -58];
    const rest: Pt = [-dir * 41, -27];
    return dir > 0 ? [rest, out] : [out, rest];
  }
  if (hands === 'wave') return [[-41, -27], [47 + 5 * Math.sin(t * 10), -80 + 2 * Math.cos(t * 10)]];
  switch (mood) {
    case 'walk':
      return [[-40 + 5 * Math.sin(phase), -28 + 3 * Math.cos(phase)], [40 + 5 * Math.sin(phase), -28 - 3 * Math.cos(phase)]];
    case 'think':
      return [[-39, -26], [15, -37 + 0.8 * Math.sin(t * 3)]];
    case 'talk':
      return [[-42 - 2 * Math.sin(t * 3), -34 + 4 * Math.sin(t * 2.4)], [45 + 2 * Math.sin(t * 2.7), -48 + 6 * Math.sin(t * 3.3)]];
    case 'listen':
      return [[-39, -27], [40, -76 + Math.sin(t * 6)]];
    case 'sleep':
      return [[-13, -17], [13, -17]];
    default:
      if (face === 'excited') return [[-46, -74 + 5 * Math.sin(t * 9)], [46, -74 - 5 * Math.sin(t * 9)]];
      if (face === 'dizzy') return [[-47, -40 + 3 * Math.sin(t * 5)], [47, -40 - 3 * Math.sin(t * 5)]];
      return [[-40 - s.lean * 6, -27 + 1.2 * Math.sin(t * 1.65)], [40 - s.lean * 6, -27 + 1.2 * Math.sin(t * 1.65)]];
  }
}

const LINE_W: Record<BellyLine, [number, number, number]> = { h: [-0.74, 0.02, 3.4], p: [-0.74, 0.62, 2], f: [-0.38, 0.34, 2.6], i: [-0.5, 0.42, 6] };

export function PageRig({
  host,
  size,
  tint,
  mood,
  face,
  hands,
  held,
  heading,
  lines,
  leaf,
  calm,
  bodyRef,
  hatRef,
  worn = 'head',
}: {
  host: RefObject<HTMLElement | null>;
  size: number;
  tint: PaperTint;
  mood: PetMood;
  face: Face;
  hands: Hands;
  held: boolean;
  heading: 'left' | 'right';
  /** the page being read, as three lines */
  lines: BellyLine[];
  /** changes when the page is turned */
  leaf: string;
  /** no animation at all */
  calm: boolean;
  bodyRef?: MutableRefObject<SoftBody | null>;
  hatRef?: RefObject<HTMLElement>;
  /** where what it wears belongs */
  worn?: 'head' | 'face';
}) {
  const c = TINTS[tint] ?? TINTS.white;
  const el = useRef<Record<string, SVGElement | null>>({});
  const reg = (k: string) => (e: SVGElement | null) => {
    el.current[k] = e;
  };
  const is = look(face, mood, held);
  const cur = useRef({ mood, face, hands, held, heading, is, lines, worn });
  cur.current = { mood, face, hands, held, heading, is, lines, worn };
  const blink = useRef<Blinker>(null as unknown as Blinker);
  if (!blink.current) blink.current = new Blinker();
  const g = useRef({ t: 0, step: 0, phase: 0, asleep: 0, lid: 0, big: 1, brow: 0, turn: 1, l: [-40, -27] as Pt, r: [40, -27] as Pt, tip: 0, tipV: 0, perk: 0, belly: lines });
  const leafNow = useRef(leaf);
  useEffect(() => {
    if (leafNow.current === leaf) return;
    leafNow.current = leaf;
    if (calm) g.current.belly = lines;
    else g.current.turn = 0; // its corner turns; the lines change halfway
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaf, calm]);

  const paint = (s: Soft, still = false) => {
    const e = el.current;
    const q = g.current;
    const now = cur.current;
    const dt = still ? 0 : Math.min(Math.max(s.t - q.t, 0), 0.1);
    q.t = s.t;
    const to = (v: number, goal: number, sec: number) => (still ? goal : v + (goal - v) * (1 - Math.exp(-dt / sec)));
    q.step = to(q.step, now.mood === 'walk' && !now.held ? 1 : 0, 0.1);
    q.phase += dt * 10.5;
    q.asleep = to(q.asleep, now.mood === 'sleep' ? 1 : 0, 0.4);
    q.lid = to(q.lid, now.is.lid, 0.12);
    q.big = to(q.big, now.is.big, 0.1);
    q.brow = to(q.brow, now.is.brow, 0.12);
    q.perk = to(q.perk, now.mood === 'listen' || now.hands === 'catch' ? 1 : now.face === 'curious' ? 0.5 : 0, 0.12);
    if (q.turn < 1) {
      const was = q.turn;
      q.turn = Math.min(1, q.turn + dt / 0.55);
      if (was < 0.5 && q.turn >= 0.5) q.belly = now.lines;
    } else q.belly = now.lines;

    const breath = Math.sin(s.t * (1.65 - 0.7 * q.asleep)) * (1 + q.asleep);
    const sq = s.stretch - 0.1 * q.asleep + 0.05 * q.perk;
    const sy = 1 + 0.55 * sq + 0.012 * breath;
    const sx = 1 - 0.42 * sq + 0.1 * s.jelly + 0.008 * breath;
    const bob = q.step * 2.4 * Math.abs(Math.sin(q.phase));
    const L = (s.lean + q.step * 0.09 * Math.sin(q.phase) + (now.mood === 'think' ? 0.08 * Math.sin(s.t * 1.7) : 0) + 0.12 * q.asleep) * 36;
    const X = (h: number) => L * h * h;
    const Y = (h: number) => YB - bob + (YT - YB) * h * sy;
    const P = (u: number, h: number): Pt => [(u * W * sx) / 2 + X(h), Y(h)];
    const p = (u: number, h: number) => P(u, h).map(n).join(' ');
    /** one side of the sheet between two heights: bent like h², which a quadratic curve draws exactly */
    const side = (u: number, a: number, b: number) => `Q${n((u * W * sx) / 2 + L * a * b)} ${n(Y((a + b) / 2))} ${p(u, b)}`;
    {
      // on its head, or (glasses, headphones) on its face
      const h = now.worn === 'face' ? 0.6 : 1;
      const k = size / 120;
      const face = now.worn === 'face' ? 1 - q.asleep : 0;
      seatHat(hatRef?.current, (X(h) + face * s.lookX * 3) * k, (Y(h) - (YB + (YT - YB) * h) - face * s.lookY * 2.2) * k, (Math.atan((2 * L * h) / ((YB - YT) * sy)) * 180) / Math.PI);
    }
    const cu = Math.sin(Math.PI * q.turn); // 0 at rest, 1 while the corner is right over
    const f = mix(0.2, 0.72, cu);
    const fu = 1 - (f * (YB - YT) * 1.02) / (W / 2);
    e.sheet?.setAttribute(
      'd',
      `M${p(-1, 0.1)} ${side(-1, 0.1, 0.9)} Q${p(-1, 1)} ${p(-0.8, 1)} L${p(0.8, 1)} Q${p(1, 1)} ${p(1, 0.9)} ${side(1, 0.9, f)} L${p(fu, 0)} L${p(-0.8, 0)} Q${p(-1, 0)} ${p(-1, 0.1)}Z`,
    );
    e.fold?.setAttribute('d', `M${p(1, f)} L${p(fu, 0)} Q${p(mix(fu, 1, 0.12), f * 0.62)} ${p(mix(fu, 1, 0.16), f * 0.96)} Q${p(mix(fu, 1, 0.55), f * 0.9)} ${p(1, f)}Z`);

    // ears: the tips lag behind the head
    q.tipV += (-190 * (q.tip - s.lean * 1.5) - 9 * q.tipV) * Math.min(dt, 1 / 30);
    q.tip += q.tipV * Math.min(dt, 1 / 30);
    const ear = (sgn: number) => {
      const twitch = q.perk * 2 * Math.sin(s.t * 13 + sgn);
      const droop = now.face === 'bored' || now.mood === 'sleep' ? 7 : 0;
      const a = P(sgn * 0.95, 0.94);
      const b = P(sgn * 0.24, 1);
      const x = (a[0] + b[0]) / 2 + sgn * (5 + droop) - q.tip * 9 + s.jelly * 6 * sgn + twitch;
      const y = Y(1) - (19 + 5 * q.perk - droop) * sy;
      return `M${n(a[0])} ${n(a[1])} Q${n(mix(a[0], x, 0.5) + sgn * 1.5)} ${n(mix(a[1], y, 0.45))} ${n(x)} ${n(y)} Q${n(mix(b[0], x, 0.55))} ${n(mix(b[1], y, 0.5))} ${n(b[0])} ${n(b[1])}Z`;
    };
    e.earL?.setAttribute('d', ear(-1));
    e.earR?.setAttribute('d', ear(1));

    // legs
    for (const sgn of [-1, 1] as const) {
      const ph = q.phase + (sgn > 0 ? Math.PI : 0);
      const hip = P(sgn * 0.42, 0.03);
      const dangle = now.held ? 1 : 0;
      const fx = sgn * 14 + q.step * 6 * Math.cos(ph) - dangle * s.lean * 14 + dangle * 2 * Math.sin(s.t * 9 + sgn);
      const fy = -2.6 - q.step * 6.5 * Math.max(0, Math.sin(ph)) + dangle * 3 + q.asleep * 0.6;
      e[sgn < 0 ? 'legL' : 'legR']?.setAttribute('d', `M${n(hip[0])} ${n(hip[1])} Q${n((hip[0] + fx) / 2 + sgn * 1.4)} ${n((hip[1] + fy) / 2)} ${n(fx)} ${n(fy)}`);
      e[sgn < 0 ? 'footL' : 'footR']?.setAttribute('transform', `translate(${n(fx + sgn * 1.6)} ${n(fy)})`);
    }

    // arms: hands go where they are wanted, with a little delay; elbows follow
    const dir = now.heading === 'left' ? -1 : 1;
    const [wantL, wantR] = handsAt(now.mood, now.hands, now.held, now.face, s, q.phase, dir);
    q.l = [to(q.l[0], wantL[0], 0.09), to(q.l[1], wantL[1], 0.09)];
    q.r = [to(q.r[0], wantR[0], 0.09), to(q.r[1], wantR[1], 0.09)];
    for (const [k, hand, sgn] of [
      ['L', q.l, -1],
      ['R', q.r, 1],
    ] as const) {
      const sh = P(sgn * 0.98, 0.42);
      const hx = hand[0] + X(0.4);
      const hy = hand[1] * mix(1, sy, 0.5) - bob;
      const dx = hx - sh[0];
      const dy = hy - sh[1];
      const len = Math.hypot(dx, dy) || 1;
      const slack = Math.max(0, 30 - len) * 0.42 + 2;
      const ex = (sh[0] + hx) / 2 + (sgn * Math.abs(dy) * slack) / len + sgn * 1.5;
      const ey = (sh[1] + hy) / 2 + (Math.abs(dx) * slack) / len;
      e[`arm${k}`]?.setAttribute('d', `M${n(sh[0])} ${n(sh[1])} Q${n(ex)} ${n(ey)} ${n(hx)} ${n(hy)}`);
      e[`hand${k}`]?.setAttribute('transform', `translate(${n(hx)} ${n(hy)})`);
    }

    // face
    const fh = 0.6;
    const slope = (2 * L * fh) / ((YB - YT) * sy);
    const lx = s.lookX * (1 - q.asleep);
    const ly = s.lookY * (1 - q.asleep);
    const at = P(0, fh);
    e.face?.setAttribute('transform', `translate(${n(at[0] + lx * 3)} ${n(at[1] - ly * 2.2)}) skewX(${n((-Math.atan(slope) * 180) / Math.PI)}) scale(${n(sx)} ${n(sy)})`);
    const shut = Math.max(q.lid, still ? 0 : blink.current.at(s.t));
    for (const k of ['eyeL', 'eyeR']) {
      const x = (k === 'eyeL' ? -12.5 : 12.5) + lx * 2.1;
      e[k]?.setAttribute('transform', `translate(${n(x)} ${n(-ly * 1.9 + shut * 1.4)}) scale(${n(q.big * (1 + 0.12 * shut))} ${n(q.big * Math.max(0.1, 1 - shut * 0.93))})`);
    }
    e.brows?.setAttribute('transform', `translate(${n(lx * 1.6)} ${n(-ly * 1.2 - Math.max(0, q.brow) * 2.4)})`);
    e.brows?.setAttribute('opacity', n(Math.min(1, Math.abs(q.brow) * 1.4)));
    e.browL?.setAttribute('d', `M-17 ${n(-9.4 + q.brow * 0.8)} Q-12.5 ${n(-11.4)} -8 ${n(-9.4 - Math.min(0, q.brow) * 2.2)}`);
    e.browR?.setAttribute('d', `M17 ${n(-9.4 + q.brow * 0.8)} Q12.5 ${n(-11.4)} 8 ${n(-9.4 - Math.min(0, q.brow) * 2.2)}`);
    const say = 0.35 + 0.65 * Math.abs(Math.sin(s.t * 9.4) * Math.sin(s.t * 3.7 + 1));
    e.open?.setAttribute('transform', `translate(${n(lx * 1.2)} 10.6) scale(${n(1.05 - 0.2 * say)} ${n(0.3 + 0.8 * say)})`);
    e.mouth?.setAttribute('transform', `translate(${n(lx * 1.2)} 0)`);

    // the page on its belly
    q.belly.slice(0, 3).forEach((kind, i) => {
      const r = e[`line${i}`];
      const h = 0.3 - i * 0.095;
      const [a, z, thick] = LINE_W[kind];
      r?.setAttribute('d', `M${p(a, h)} L${p(i === 2 && kind === 'p' ? 0.2 : z, h)}`);
      r?.setAttribute('stroke-width', String(kind === 'i' ? 3.4 : thick));
      r?.setAttribute('opacity', kind === 'h' ? '1' : '0.8');
    });
    for (let i = q.belly.length; i < 3; i += 1) e[`line${i}`]?.setAttribute('d', '');
    e.belly?.setAttribute('opacity', n(1 - 0.85 * cu));
  };

  const body = useSoft(host, size, mood === 'sleep' ? 'asleep' : held || mood !== 'idle' || hands ? 'busy' : 'awake', (s) => {
    if (!calm) paint(s);
  });
  useEffect(() => {
    if (bodyRef) bodyRef.current = body.current;
  }, [bodyRef, body]);
  // before the first frame, and whenever something changes while nothing may move
  useLayoutEffect(() => {
    if (calm || g.current.t === 0) paint(calm ? { ...body.current.s, lean: 0, stretch: 0, jelly: 0, lookX: 0, lookY: 0, t: 1.9 } : body.current.s, true);
  });

  const ink = { stroke: c.ink, strokeLinejoin: 'round', strokeLinecap: 'round' } as const;
  const show = (on: boolean): CSSProperties | undefined => (on ? undefined : { display: 'none' });
  return (
    <svg className="pet-rig" viewBox="-60 -119 120 120" aria-hidden="true">
      <g fill="none" {...ink} strokeWidth="3.2">
        <path ref={reg('legL')} />
        <path ref={reg('legR')} />
      </g>
      <g fill={c.back} {...ink} strokeWidth="1.9">
        <ellipse ref={reg('footL')} rx="6.4" ry="3.4" />
        <ellipse ref={reg('footR')} rx="6.4" ry="3.4" />
      </g>
      <g fill={c.back} {...ink} strokeWidth="2.2">
        <path ref={reg('earL')} />
        <path ref={reg('earR')} />
      </g>
      <path ref={reg('sheet')} fill={c.paper} {...ink} strokeWidth="2.5" />
      <g ref={reg('belly')} fill="none" stroke={c.line} strokeLinecap="round">
        <path ref={reg('line0')} />
        <path ref={reg('line1')} />
        <path ref={reg('line2')} />
      </g>
      <path ref={reg('fold')} fill={c.back} {...ink} strokeWidth="1.8" />
      <g ref={reg('face')}>
        <ellipse cx="-20.5" cy="7.4" rx="4.6" ry="3" fill="#f58ca0" opacity={face === 'happy' || face === 'excited' ? 0.85 : 0.5} />
        <ellipse cx="20.5" cy="7.4" rx="4.6" ry="3" fill="#f58ca0" opacity={face === 'happy' || face === 'excited' ? 0.85 : 0.5} />
        <g ref={reg('brows')} fill="none" stroke={c.face} strokeWidth="1.7" strokeLinecap="round">
          <path ref={reg('browL')} />
          <path ref={reg('browR')} />
        </g>
        {(['eyeL', 'eyeR'] as const).map((k) => (
          <g key={k} ref={reg(k)} style={show(is.eyes === 'dot')}>
            <ellipse rx="4.5" ry="5.5" fill={c.face} />
            <circle cx="1.5" cy="-2.1" r="1.65" fill={c.paper} />
            <circle cx="-1.6" cy="1.9" r="0.8" fill={c.paper} opacity="0.75" />
          </g>
        ))}
        <g fill="none" stroke={c.face} strokeWidth="2.4" strokeLinecap="round">
          <path d="M-17 1.4Q-12.500-5-8 1.4M8 1.4Q12.500-5 17 1.4" style={show(is.eyes === 'arc')} />
          <path d="M-17 0Q-12.500 4.6-8 0M8 0Q12.500 4.6 17 0" style={show(is.eyes === 'shut')} />
          <path d="M-16-3.500l7 7M-9-3.500l-7 7M9-3.500l7 7M16-3.500l-7 7" style={show(is.eyes === 'dizzy')} strokeWidth="2" />
        </g>
        <g ref={reg('mouth')} fill="none" stroke={c.face} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M-3.800 8.6Q0 12.2 3.8 8.6" style={show(is.mouth === 'smile')} />
          <path d="M-3.200 10H3.2" style={show(is.mouth === 'flat')} />
          <path d="M-5 8Q0 9.4 5 8 4.600 14.2 0 14.2-4.600 14.2-5 8Z" fill="#c9505f" style={show(is.mouth === 'grin')} strokeWidth="1.7" />
          <path d="M-5.500 10.4Q-3.700 8-1.800 10.4T1.8 10.4 5.5 10.4" style={show(is.mouth === 'wavy')} strokeWidth="1.8" />
          <ellipse cy="10.8" rx="2.5" ry="3" fill="#c9505f" style={show(is.mouth === 'o')} strokeWidth="1.7" />
        </g>
        <g ref={reg('open')} style={show(is.mouth === 'open')}>
          <ellipse rx="4" ry="4" fill="#c9505f" stroke={c.face} strokeWidth="1.7" />
        </g>
      </g>
      <g fill="none" {...ink} strokeWidth="3.2">
        <path ref={reg('armL')} />
        <path ref={reg('armR')} />
      </g>
      <g fill={c.paper} {...ink} strokeWidth="1.9">
        <circle ref={reg('handL')} r="4" />
        <circle ref={reg('handR')} r="4" />
      </g>
    </svg>
  );
}
