/**
 * The drawings: 24 bookmarks (a card with a hole and a tassel, one motif each), the
 * festival hats, and the little book it reads during a focus round. All made for this
 * project; colours are fixed because they are printed things, the same on any theme.
 */
import type { ReactNode } from 'react';
import type { FestivalId } from './festival';

interface Card {
  /** ground, ink, accent (the tassel takes the accent) */
  c: [string, string, string];
  /** another colour for the tassel, where the accent would not show */
  tassel?: string;
  /** drawn around (0,0), about 13 to each side and 20 up and down */
  art: (ink: string, accent: string, ground: string) => ReactNode;
}

const hex = (r: number, x = 0, y = 0, turn = 0) =>
  Array.from({ length: 6 }, (_, i) => {
    const a = ((i * 60 + turn) * Math.PI) / 180;
    return `${(x + r * Math.cos(a)).toFixed(2)},${(y + r * Math.sin(a)).toFixed(2)}`;
  }).join(' ');

function gear(r: number, n: number, x: number, y: number, turn = 0): string {
  const pts: string[] = [];
  for (let i = 0; i < n; i += 1) {
    for (const [k, rr] of [[-0.3, r], [-0.17, r + 2], [0.17, r + 2], [0.3, r]] as const) {
      const a = ((i + k) / n) * 2 * Math.PI + turn;
      pts.push(`${(x + rr * Math.cos(a)).toFixed(2)},${(y + rr * Math.sin(a)).toFixed(2)}`);
    }
  }
  return pts.join(' ');
}
const sine = (y: number, amp: number, waves: number) =>
  Array.from({ length: 41 }, (_, i) => `${(-13 + (26 * i) / 40).toFixed(2)},${(y - amp * Math.sin((i / 40) * waves * 2 * Math.PI)).toFixed(2)}`).join(' ');

const CARDS: Record<string, Card> = {
  sine: {
    c: ['#1f3b57', '#9fc4e6', '#ffd166'],
    art: (ink, ac) => (
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <polyline points={sine(-13, 4, 1)} stroke={ink} strokeWidth="1.5" />
        <polyline points={sine(-1, 3, 3)} stroke={ink} strokeWidth="1.5" />
        <polyline
          points={Array.from({ length: 61 }, (_, i) => {
            const t = (i / 60) * 2 * Math.PI;
            return `${(-13 + (26 * i) / 60).toFixed(2)},${(14 - 4 * Math.sin(t) - 3 * Math.sin(3 * t)).toFixed(2)}`;
          }).join(' ')}
          stroke={ac}
          strokeWidth="2"
        />
      </g>
    ),
  },
  bolt: {
    c: ['#3b2f56', '#8d7bb8', '#ffd23f'],
    art: (ink, ac) => (
      <>
        <path d="M-10-9a5 5 0 0 1 2-9.6 7 7 0 0 1 13-1A5.4 5.4 0 0 1 9-9Z" fill={ink} />
        <path d="M2-7-6 7h5l-3 12L8 2H2.5L6-7Z" fill={ac} />
      </>
    ),
  },
  magnet: {
    c: ['#f2e6d0', '#5b6470', '#d64545'],
    art: (ink, ac) => (
      <>
        <path d="M-11-4a11 11 0 0 0 22 0h-7a4 4 0 0 1-8 0Z" fill={ac} />
        <path d="M-11-11h7v7h-7ZM4-11h7v7H4Z" fill={ink} />
        <path d="M-9-15v-3M-6-15l1-3M9-15v-3M6-15l-1-3" stroke={ink} strokeWidth="1.4" strokeLinecap="round" />
        <path d="M-9 14c4 3 14 3 18 0M-6 18.5c3 1.5 9 1.5 12 0" fill="none" stroke={ink} strokeWidth="1.2" strokeLinecap="round" opacity="0.55" />
      </>
    ),
  },
  gears: {
    c: ['#dfe7ea', '#4b6470', '#e0803a'],
    art: (ink, ac, g) => (
      <>
        <polygon points={gear(7.5, 10, -3.5, -8)} fill={ink} />
        <circle cx="-3.5" cy="-8" r="2.8" fill={g} />
        <polygon points={gear(5.5, 8, 5, 7.5, 0.3)} fill={ac} />
        <circle cx="5" cy="7.5" r="2" fill={g} />
      </>
    ),
  },
  compass: {
    c: ['#f7f3e8', '#2f5d8a', '#c8553d'],
    art: (ink, ac) => (
      <>
        <circle cy="6" r="11" fill="none" stroke={ink} strokeWidth="1.5" />
        <polygon points={hex(11, 0, 6)} fill="none" stroke={ac} strokeWidth="1.3" strokeLinejoin="round" />
        <path d="M0-17 0 6M0-17 9.5 0.5" stroke={ink} strokeWidth="1.8" strokeLinecap="round" />
        <circle cy="-17" r="2.3" fill={ac} />
      </>
    ),
  },
  moon: {
    c: ['#17233f', '#f5e6b3', '#8fa8d8'],
    art: (ink, ac) => (
      <>
        <circle r="11" fill={ink} />
        <g fill="#dccb92">
          <circle cx="-4" cy="-4" r="2.6" />
          <circle cx="4" cy="2" r="1.8" />
          <circle cx="-2" cy="5.5" r="1.5" />
          <circle cx="4.5" cy="-5.5" r="1.2" />
        </g>
        <g fill={ac}>
          <circle cx="-10" cy="-17" r="1" />
          <circle cx="9" cy="-15" r="0.8" />
          <circle cx="-9" cy="16" r="0.8" />
          <circle cx="8" cy="18" r="1.1" />
        </g>
      </>
    ),
  },
  peak: {
    c: ['#cfe5f2', '#4f7391', '#e2674a'],
    art: (ink, ac) => (
      <>
        <path d="M-16 20-5-2l5 8L6-10l10 30v12h-32Z" fill={ink} />
        <path d="M6-10 1.8 1.5 4 0l2 2.5L8-0.5l2 1.8Z" fill="#fff" />
        <path d="M-5-2-8 4.2l2-0.7 1.5 1.8 2-2.3Z" fill="#fff" />
        <path d="M6-10v-7l5 2.2-5 2.2" fill={ac} stroke={ac} strokeWidth="1" strokeLinejoin="round" />
      </>
    ),
  },
  snow: {
    c: ['#2e6f95', '#ffffff', '#bfe3f5'],
    art: (ink) => (
      <g stroke={ink} strokeWidth="1.7" strokeLinecap="round" fill="none">
        {[0, 60, 120, 180, 240, 300].map((a) => (
          <path key={a} d="M0 0V-13M0-8l-3.2-3M0-8l3.2-3M0-4l-2.4-2M0-4l2.4-2" transform={`rotate(${a})`} />
        ))}
      </g>
    ),
  },
  comb: {
    c: ['#f6b73c', '#8a5a10', '#fff1c9'],
    tassel: '#8a5a10',
    art: (ink, ac) => (
      <g stroke={ink} strokeWidth="1.5" strokeLinejoin="round">
        {([[-5.2, -12], [5.2, -12], [0, -3], [-10.4, -3], [10.4, -3], [-5.2, 6], [5.2, 6], [0, 15]] as const).map(([x, y], i) => (
          <polygon key={i} points={hex(6, x, y, 30)} fill={i === 2 || i === 5 ? ac : 'none'} />
        ))}
      </g>
    ),
  },
  sunflower: {
    c: ['#2f6b4a', '#ffc93c', '#7a4a21'],
    art: (ink, ac) => (
      <>
        <path d="M0 4V22M0 15c-5 0-7-3-8-6 5 0 8 2 8 6Z" stroke="#8fd19e" strokeWidth="1.6" fill="#8fd19e" strokeLinecap="round" />
        {Array.from({ length: 13 }, (_, i) => (
          <ellipse key={i} cy="-14" rx="2.2" ry="5" fill={ink} transform={`translate(0 -4) rotate(${(i * 360) / 13}) translate(0 4.5)`} />
        ))}
        <circle cy="-4" r="6" fill={ac} />
        {Array.from({ length: 22 }, (_, i) => {
          const a = i * 2.39996;
          const r = 1.12 * Math.sqrt(i);
          return <circle key={i} cx={(r * Math.cos(a)).toFixed(2)} cy={(-4 + r * Math.sin(a)).toFixed(2)} r="0.55" fill={ink} />;
        })}
      </>
    ),
  },
  fold: {
    c: ['#f4d9d0', '#b5533c', '#ffffff'],
    tassel: '#b5533c',
    art: (ink, ac) => (
      <g stroke={ink} strokeWidth="1.3" strokeLinejoin="round">
        <path d="M-12-18h24v11h-24Z" fill={ac} />
        <path d="M0-18v11" strokeDasharray="2 1.8" fill="none" />
        <path d="M-8-1H8l0 9H-8Z" fill={ac} />
        <path d="M-8 8v1.8H8V8" fill={ac} />
        <path d="M0-1v9" strokeDasharray="2 1.8" fill="none" />
        <path d="M-5 14H5v5H-5Z" fill={ac} />
        <path d="M-5 19v1.5H5V19M-5 20.5V22H5v-1.5" fill={ac} />
      </g>
    ),
  },
  lighthouse: {
    c: ['#264653', '#f4f1de', '#e76f51'],
    art: (ink, ac) => (
      <>
        <path d="M-1-13-16-18v9ZM1-13 16-18v9Z" fill="#ffe08a" opacity="0.85" />
        <path d="M-4-8h8l2.5 25h-13Z" fill={ink} />
        <path d="M-4.8 0h9.6l0.6 6H-5.4ZM-6 12H6l0.5 5h-13Z" fill={ac} />
        <path d="M-3.5-15.5h7V-8h-7Z" fill="#ffe08a" />
        <path d="M-5-15.5 0-20l5 4.5Z" fill={ac} />
        <path d="M-5.5-8.5h11" stroke={ink} strokeWidth="1.5" strokeLinecap="round" />
      </>
    ),
  },
  wave: {
    c: ['#dff1f4', '#0f6e84', '#ff8a5c'],
    art: (ink, ac) => (
      <>
        <circle cx="5" cy="-13" r="4.5" fill={ac} />
        <path d="M-16 6C-12-6-3-10 4-6c5 3 4 9 0 9 3-4-1-7-4-5-5 3-3 10 3 12H-16Z" fill={ink} />
        <path d="M-16 10c4-2 6-2 10 0s6 2 10 0 6-2 12 0v24h-32Z" fill={ink} />
        <path d="M-13 15.5c3-1.5 5-1.5 8 0s5 1.5 8 0 5-1.5 8 0" fill="none" stroke="#dff1f4" strokeWidth="1.3" strokeLinecap="round" />
      </>
    ),
  },
  rainbow: {
    c: ['#eaf4fb', '#7b8fa6', '#e4572e'],
    art: (ink) => (
      <>
        <g fill="none" strokeWidth="2.2">
          {['#e4572e', '#f3a712', '#7fb069', '#3d8fc4', '#7a5ea8'].map((c, i) => (
            <circle key={c} cy="4" r={13 - i * 2.2} stroke={c} />
          ))}
        </g>
        <path d="M-16 6h32v16h-32Z" fill="#eaf4fb" opacity="0.72" />
        <path d="M-16 6h32" stroke={ink} strokeWidth="1.3" strokeDasharray="2.5 2" />
      </>
    ),
  },
  cat: {
    c: ['#f3c9a5', '#4a3428', '#e2674a'],
    art: (ink, ac) => (
      <>
        <path d="M-9-3-10-15l6 4.5a11 11 0 0 1 8 0L10-15 9-3A9.5 9.5 0 0 1-9-3Z" fill={ink} />
        <path d="M-8 20c-1-10 2-15 8-15s9 5 8 15Z" fill={ink} />
        <path d="M7 18c6 1 8-4 5-8" fill="none" stroke={ink} strokeWidth="2.6" strokeLinecap="round" />
        <circle cx="-3.8" cy="-4" r="1.5" fill="#ffd97a" />
        <circle cx="3.8" cy="-4" r="1.5" fill="#ffd97a" />
        <path d="M-1.2-0.8h2.4L0 0.5Z" fill={ac} />
      </>
    ),
  },
  pencil: {
    c: ['#5b8c7b', '#f7e3b0', '#ffc93c'],
    art: (ink, ac) => (
      <g transform="rotate(18)">
        <path d="M-4.5-12h9V10h-9Z" fill={ac} />
        <path d="M-1.5-12h3V10h-3Z" fill="#e8a92a" />
        <path d="M-4.5 10h9L0 20Z" fill={ink} />
        <path d="M-1.6 16.5h3.2L0 20Z" fill="#3a3a3a" />
        <path d="M-4.5-15h9v3h-9Z" fill="#c9d1d3" />
        <path d="M-4.5-15v-2.5a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2V-15Z" fill="#ef8a8a" />
      </g>
    ),
  },
  hourglass: {
    c: ['#e6dccb', '#7a4b2a', '#d9912b'],
    art: (ink, ac) => (
      <>
        <path d="M-8-14c0 9 7 10 7 14s-7 5-7 14H8C8 5 1 4 1 0s7-5 7-14Z" fill="#fff" opacity="0.8" />
        <path d="M-6.5-7C-5-3-1-2-0.7 0h1.4C1-2 5-3 6.5-7Z" fill={ac} />
        <path d="M-7.3 14C-6 9-2 8 0 7.5 2 8 6 9 7.3 14Z" fill={ac} />
        <path d="M0 0v8" stroke={ac} strokeWidth="1.1" />
        <path d="M-10-16h20M-10 16h20" stroke={ink} strokeWidth="3" strokeLinecap="round" />
      </>
    ),
  },
  pendulum: {
    c: ['#52357b', '#cbb7e8', '#f2c14e'],
    art: (ink, ac) => (
      <>
        <path d="M-9-17H9" stroke={ink} strokeWidth="2.2" strokeLinecap="round" />
        <path d="M0-17-9 11M0-17 0 13.5" stroke={ink} strokeWidth="1" opacity="0.45" />
        <circle cx="-9" cy="11" r="3.8" fill={ac} opacity="0.35" />
        <circle cx="0" cy="13.5" r="3.8" fill={ac} opacity="0.55" />
        <path d="M0-17 9 11" stroke={ink} strokeWidth="1.3" />
        <circle cx="9" cy="11" r="4.2" fill={ac} />
      </>
    ),
  },
  dipper: {
    c: ['#0d1b3e', '#5d7bc0', '#ffe9a8'],
    art: (ink, ac) => {
      const s: [number, number][] = [[10, -17], [9, -9], [4, -3], [-1, 3], [-9, 6], [-7, 15], [3, 12]];
      return (
        <>
          <path d={`M${s.slice(0, 7).map((p) => p.join(' ')).join('L')}L${s[3].join(' ')}`} fill="none" stroke={ink} strokeWidth="1.1" />
          {s.map(([x, y], i) => (
            <path key={i} d="M0-3.2 0.9-0.9 3.2 0 0.9 0.9 0 3.2-0.9 0.9-3.2 0-0.9-0.9Z" transform={`translate(${x} ${y})`} fill={ac} />
          ))}
        </>
      );
    },
  },
  rings: {
    c: ['#7c5232', '#e8c69a', '#a8c686'],
    art: (ink) => (
      <>
        <circle r="13" fill={ink} />
        <g fill="none" stroke="#9a6a3f" strokeWidth="1.1">
          <circle r="12.5" />
          <circle cx="0.4" r="10" />
          <circle cx="0.9" cy="0.3" r="8.6" />
          <circle cx="1.2" cy="0.5" r="6" />
          <circle cx="1.6" cy="0.5" r="3.8" />
          <circle cx="1.8" cy="0.6" r="2.2" />
        </g>
        <circle cx="1.8" cy="0.6" r="0.9" fill="#9a6a3f" />
      </>
    ),
  },
  dawn: {
    c: ['#f7b267', '#7d3c5a', '#f25c54'],
    art: (ink, ac) => (
      <>
        <g stroke="#fff3d6" strokeWidth="1.7" strokeLinecap="round">
          {[-75, -50, -25, 0, 25, 50, 75].map((a) => (
            <path key={a} d="M0-13v-5" transform={`translate(0 6) rotate(${a})`} />
          ))}
        </g>
        <path d="M-9.5 6a9.5 9.5 0 0 1 19 0Z" fill={ac} />
        <path d="M-16 6h32v26h-32Z" fill={ink} />
        <path d="M-7 10.5H7M-4.5 14.5h9M-2 18.5h4" stroke={ac} strokeWidth="1.5" strokeLinecap="round" />
      </>
    ),
  },
  scroll: {
    c: ['#7b2d26', '#f3e3c3', '#e0b050'],
    art: (ink, ac) => (
      <>
        <path d="M-9-13H9V13H-9Z" fill={ink} />
        <path d="M-11-16h22v4h-22ZM-11 12h22v4h-22Z" fill={ac} />
        <path d="M-13.5-14h2.5M11-14h2.5M-13.5 14h2.5M11 14h2.5" stroke={ac} strokeWidth="2" strokeLinecap="round" />
        <path d="M5-9V8M1.5-9V9M-2-9V6" stroke="#7b2d26" strokeWidth="1.3" strokeDasharray="2.6 1.3" />
        <path d="M-7.5 4h3.4v4h-3.4Z" fill="#c0392b" />
      </>
    ),
  },
  owl: {
    c: ['#d9dbe8', '#4a4e69', '#f2a65a'],
    art: (ink, ac) => (
      <>
        <path d="M-10-14l4 2.5a12 12 0 0 1 12 0L10-14V5a10 12 0 0 1-20 0Z" fill={ink} />
        <path d="M-5.5 4a5.5 8 0 0 0 11 0Z" fill="#9a9dbb" />
        <circle cx="-4.3" cy="-4" r="4.3" fill="#fff" />
        <circle cx="4.3" cy="-4" r="4.3" fill="#fff" />
        <circle cx="-4.3" cy="-4" r="2" fill="#22223b" />
        <circle cx="4.3" cy="-4" r="2" fill="#22223b" />
        <path d="M-1.6-1.5h3.2L0 2Z" fill={ac} />
        <path d="M-12 18.5h24" stroke="#8d6748" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M-4 16v2.5M-2 16v2.5M2 16v2.5M4 16v2.5" stroke={ac} strokeWidth="1.3" strokeLinecap="round" />
      </>
    ),
  },
  lantern: {
    c: ['#2b1a3d', '#e63946', '#ffd27a'],
    art: (ink, ac) => (
      <>
        <path d="M0-20v5" stroke={ac} strokeWidth="1.3" />
        <ellipse rx="11.5" ry="9.5" cy="-3" fill={ink} />
        <path d="M0-12.5c-5 4-5 15 0 19M0-12.5c5 4 5 15 0 19" fill="none" stroke={ac} strokeWidth="0.9" opacity="0.8" />
        <path d="M-5-15H5v3.5H-5ZM-5 5.5H5V9H-5Z" fill={ac} />
        <path d="M-3 9v8M0 9v11M3 9v8" stroke={ac} strokeWidth="1.3" strokeLinecap="round" />
      </>
    ),
  },
};

export function MarkArt({ id }: { id: string }) {
  const card = CARDS[id];
  if (!card) return null;
  const [ground, ink, accent] = card.c;
  const clip = `mark-${id}`;
  return (
    <svg className="pet-mark-art" viewBox="0 0 40 84" aria-hidden="true">
      <path d="M20 19C20 8 25 7 25 1M20 19C20 10 16 9 15 2" fill="none" stroke={card.tassel ?? accent} strokeWidth="1.6" strokeLinecap="round" />
      <defs>
        <clipPath id={clip}>
          <rect x="4" y="12" width="32" height="70" rx="3.5" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        <rect x="4" y="12" width="32" height="70" fill={ground} />
        <g transform="translate(20 51)">{card.art(ink, accent, ground)}</g>
      </g>
      <rect x="4.4" y="12.4" width="31.2" height="69.2" rx="3.2" fill="none" stroke="#000" strokeOpacity="0.16" strokeWidth="0.8" />
      <circle cx="20" cy="19.5" r="2.3" fill="#fff" stroke="#000" strokeOpacity="0.25" strokeWidth="0.7" />
    </svg>
  );
}

/** What it wears on a festival, in the place of the usual charm. */
export function FestivalArt({ id }: { id: FestivalId }) {
  return (
    <svg className={`pet-charm-art is-fest is-${id}`} viewBox="0 0 24 24" aria-hidden="true">
      {id === 'xmas' && (
        <>
          <path d="M4 18C5 9 11 3.5 18.5 6c-2.5 0.8-1.5 6 1.2 12Z" fill="#d9343b" />
          <rect x="2.5" y="16.5" width="19" height="4.6" rx="2.3" fill="#fff" stroke="#d5dbe3" strokeWidth="0.8" />
          <circle cx="19.5" cy="6.8" r="2.6" fill="#fff" stroke="#d5dbe3" strokeWidth="0.8" />
        </>
      )}
      {id === 'newyear' && (
        <g strokeWidth="1.8" strokeLinecap="round">
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a, i) => (
            <path key={a} d="M12 7.5V3" transform={`rotate(${a} 12 12)`} stroke={['#e4572e', '#f3a712', '#3d8fc4', '#7fb069'][i % 4]} />
          ))}
          <circle cx="12" cy="12" r="1.8" fill="#f3a712" />
        </g>
      )}
      {id === 'spring' && (
        <>
          <path d="M12 1.5v3" stroke="#c8901f" strokeWidth="1.3" />
          <ellipse cx="12" cy="10.5" rx="8" ry="6" fill="#e0323c" />
          <path d="M12 4.5c-3.5 3-3.5 9 0 12M12 4.5c3.5 3 3.5 9 0 12" fill="none" stroke="#ffd27a" strokeWidth="0.8" />
          <path d="M8.5 3.8h7v1.9h-7ZM8.5 15.4h7v1.9h-7Z" fill="#f2b63c" />
          <path d="M10 17.5v4M12 17.5v5M14 17.5v4" stroke="#f2b63c" strokeWidth="1.2" strokeLinecap="round" />
        </>
      )}
      {id === 'yuanxiao' && (
        <>
          <circle cx="8.3" cy="10.5" r="3.3" fill="#fff" stroke="#c9ced6" strokeWidth="0.9" />
          <circle cx="15.5" cy="10.5" r="3.3" fill="#fff" stroke="#c9ced6" strokeWidth="0.9" />
          <circle cx="12" cy="9" r="3.3" fill="#ffe3ea" stroke="#e6b3c0" strokeWidth="0.9" />
          <path d="M3 12h18c0 5-3.5 8-9 8s-9-3-9-8Z" fill="#4a7fb0" />
          <path d="M10 5.5c-1-1 1-1.7 0-3M14 5.5c-1-1 1-1.7 0-3" fill="none" stroke="#9aa5b1" strokeWidth="1" strokeLinecap="round" />
        </>
      )}
      {id === 'pi' && (
        <>
          <circle cx="12" cy="12" r="9.5" fill="#f0b254" stroke="#c4802a" strokeWidth="1.4" />
          <path d="M7 9.3c1-1.3 2-1.3 3-1.3h7M10 8.5c0 3-0.5 5.5-2 7.5M14.5 8.5c0 3-0.3 7.5 2.2 7" fill="none" stroke="#7a4714" strokeWidth="1.8" strokeLinecap="round" />
        </>
      )}
      {id === 'dragon' && (
        <>
          <path d="M12 2.5 21.5 19a1.5 1.5 0 0 1-1.3 2.2H3.8A1.5 1.5 0 0 1 2.5 19Z" fill="#5c9a4a" stroke="#3d7332" strokeWidth="1" strokeLinejoin="round" />
          <path d="M12 2.5 8 21M12 2.5l5 18.5" stroke="#3d7332" strokeWidth="0.9" />
          <path d="M5.5 14c4 1.5 9 1.5 13 0" fill="none" stroke="#f2e3b8" strokeWidth="1.7" />
        </>
      )}
      {id === 'moon' && (
        <>
          <circle cx="12" cy="12" r="9.5" fill="#fbe08f" stroke="#e2b84a" strokeWidth="0.9" />
          <path d="M9 17c-2-0.5-2.5-4 0-5.5-1.5-2-1.8-5-0.6-5.3 1.2-0.2 1.9 2.5 2.2 4.7 0.7-2.2 1.9-4.5 3-4 1.1 0.6-0.2 3.5-1.5 5 2.8 0.8 4 2.3 4 5.1Z" fill="#fffaf0" />
        </>
      )}
      {id === 'halloween' && (
        <>
          <path d="M12 7V3.5c1 0 2-0.5 2.5-1" fill="none" stroke="#5c8a3a" strokeWidth="1.8" strokeLinecap="round" />
          <ellipse cx="12" cy="13.8" rx="9.5" ry="7.5" fill="#ee8a2b" />
          <path d="M9 6.9c-3 3-3 11 0 14M15 6.9c3 3 3 11 0 14" fill="none" stroke="#c96a16" strokeWidth="0.9" />
          <path d="M7 12.5 9.5 11v2.5ZM17 12.5 14.5 11v2.5ZM7 16c3 2.5 7 2.5 10 0l-2 0.2-1 1-1.5-1-1.5 1-1.5-1Z" fill="#4a2508" />
        </>
      )}
    </svg>
  );
}

/** The book it reads while you focus. */
export function LittleBook() {
  return (
    <svg className="pet-book" viewBox="0 0 48 26" aria-hidden="true">
      <path d="M24 23.5C17 19 9 19 2 21.5V5C9 2.5 17 2.5 24 7c7-4.5 15-4.5 22-2v16.5c-7-2.5-15-2.5-22 2Z" className="pet-book-cover" />
      <path d="M24 20.5C18 16.5 11 16.5 5 18.3V4c6-1.8 13-1.5 19 2.5 6-4 13-4.3 19-2.5v14.3c-6-1.8-13-1.8-19 2.2Z" className="pet-book-page" />
      <path d="M24 6.5v14M9 8c4-0.8 8-0.3 11 1.3M9 12c4-0.8 8-0.3 11 1.3M28 9.3c3-1.6 7-2.1 11-1.3M28 13.3c3-1.6 7-2.1 11-1.3" className="pet-book-line" />
      <path d="M24 6.5c6-4 13-4.3 19-2.5v14.3c-6-1.8-13-1.8-19 2.2Z" className="pet-book-turn" />
    </svg>
  );
}

/** Today's cards, held out while it asks whether you want to go through them. */
export function CardFan() {
  return (
    <svg className="pet-fan" viewBox="0 0 60 34" aria-hidden="true">
      {[-16, 0, 16].map((r) => (
        <g key={r} transform={`rotate(${r} 30 60)`}>
          <rect x="17" y="6" width="26" height="19" rx="1.2" className="pet-book-page" />
          <path d="M17 11.500h26" className="pet-fan-rule" />
          <path d="M20.500 15.500h16M20.500 19h11" className="pet-book-line" />
        </g>
      ))}
    </svg>
  );
}
