/**
 * 新粗野主义: a wall for stickers. Every card that is done slaps one on; the week is made of
 * building blocks, the documents are tapes. Thick outlines, hard shadows, no half tones.
 */
import { memo, type CSSProperties, type ReactNode } from 'react';
import { PICTURE, placed, r1, range, scatter, useDocs, useFresh, usePlay, useStreak, useWeek, type View, type World } from './kit';
import './stickers.css';

const K = { stroke: '#000', strokeWidth: 3.4, strokeLinejoin: 'round', strokeLinecap: 'round' } as const;
/** a star with so many points */
const burst = (n: number, a: number, b: number) => `M${range(n * 2).map((i) => { const t = (i * Math.PI) / n - Math.PI / 2; const r = i % 2 ? b : a; return `${r1(50 + Math.cos(t) * r)} ${r1(50 + Math.sin(t) * r)}`; }).join('L')}z`;

/** Outline (for the white edge) and picture of every sticker, on 100 × 100. */
const ART: { edge: string; art: ReactNode }[] = [
  {
    edge: burst(12, 48, 37),
    art: (
      <>
        <path d={burst(12, 48, 37)} fill="#ff5d5d" {...K} />
        <text x="50" y="61" className="st-word" fill="#fff" {...K} strokeWidth="6" paintOrder="stroke">OK!</text>
      </>
    ),
  },
  {
    edge: 'M50 8A42 42 0 1050 92 42 42 0 1050 8z',
    art: (
      <>
        <circle cx="50" cy="50" r="42" fill="#ffd93d" {...K} />
        <path d="M30 40q5-9 12 0M58 40q6-9 12 0" fill="none" {...K} strokeWidth="4.500" />
        <path d="M26 53H74Q70 78 50 78T26 53z" fill="#000" {...K} />
        <path d="M38 70q12-9 24 0-5 8-12 8t-12-8z" fill="#ff6b8b" />
      </>
    ),
  },
  { edge: 'M58 4L18 56H44L36 96 82 38H54z', art: <><path d="M58 4L18 56H44L36 96 82 38H54z" fill="#3ddc97" {...K} /><path d="M56 16L30 51h12" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" /></> },
  { edge: 'M50 90C10 62 6 40 12 26 20 10 40 10 50 28 60 10 80 10 88 26 94 40 90 62 50 90z', art: <><path d="M50 90C10 62 6 40 12 26 20 10 40 10 50 28 60 10 80 10 88 26 94 40 90 62 50 90z" fill="#ff7bac" {...K} /><path d="M21 40q0-14 12-16" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" /></> },
  {
    edge: 'M4 50Q50 2 96 50 50 98 4 50z',
    art: (
      <>
        <path d="M4 50Q50 2 96 50 50 98 4 50z" fill="#fff" {...K} />
        <circle cx="50" cy="50" r="20" fill="#4d96ff" {...K} />
        <circle cx="50" cy="50" r="9" fill="#000" />
        <circle cx="57" cy="43" r="5" fill="#fff" />
      </>
    ),
  },
  { edge: 'M50 6L90 28V72L50 94 10 72V28z', art: <><path d="M50 6L90 28 50 50 10 28z" fill="#ffd93d" {...K} /><path d="M10 28L50 50V94L10 72z" fill="#ff9f43" {...K} /><path d="M90 28L50 50V94L90 72z" fill="#ff5d5d" {...K} /></> },
  {
    edge: 'M8 14H92V68H54L36 92 34 68H8z',
    art: (
      <>
        <path d="M8 14H92V68H54L36 92 34 68H8z" fill="#fff" {...K} />
        <text x="50" y="50" className="st-word is-small" fill="#000">记住了</text>
      </>
    ),
  },
  {
    edge: 'M50 6A44 44 0 1050 94 44 44 0 1050 6z',
    art: (
      <>
        <circle cx="50" cy="50" r="44" fill="#ff9f43" {...K} />
        <circle cx="50" cy="50" r="33" fill="#ffd93d" {...K} />
        <text x="49" y="62" className="st-word" fill="#000">+1</text>
      </>
    ),
  },
  {
    edge: 'M50 4C72 20 76 44 72 64L86 82 66 80 58 94H42L34 80 14 82 28 64C24 44 28 20 50 4z',
    art: (
      <>
        <path d="M28 60L14 82l20-2zM72 60l14 22-20-2z" fill="#ff5d5d" {...K} />
        <path d="M42 78h16l-8 18z" fill="#ffd93d" {...K} />
        <path d="M50 4C76 22 76 54 66 78H34C24 54 24 22 50 4z" fill="#fff" {...K} />
        <path d="M50 4C60 11 66 20 69 30H31C34 20 40 11 50 4z" fill="#ff5d5d" {...K} />
        <circle cx="50" cy="48" r="9" fill="#4d96ff" {...K} />
      </>
    ),
  },
  {
    edge: 'M38 62V18A12 12 0 0162 18V44H68V34A9 9 0 0186 34V50Q86 62 74 62H62V64H74L69 94H31L26 64H38V52H28Q14 52 14 38V28A9 9 0 0132 28V36H38z',
    art: (
      <>
        <path d="M38 70V18A12 12 0 0162 18V44H68V34A9 9 0 0186 34V50Q86 62 74 62H62V70z" fill="#3ddc97" {...K} />
        <path d="M40 52H28Q14 52 14 38V28A9 9 0 0132 28V36H38" fill="#3ddc97" {...K} />
        <path d="M50 18v5M45 32v5M55 40v5M50 52v5M23 30v4M77 38v4" fill="none" {...K} strokeWidth="2.600" />
        <path d="M26 64H74L69 94H31z" fill="#ff9f43" {...K} />
        <path d="M24 60H76V71H24z" fill="#ffd93d" {...K} />
      </>
    ),
  },
  {
    edge: 'M4 78A46 46 0 0196 78z',
    art: (
      <>
        <path d="M4 78A46 46 0 0196 78z" fill="#ff5d5d" {...K} />
        <path d="M16 78A34 34 0 0184 78z" fill="#ffd93d" {...K} />
        <path d="M28 78A22 22 0 0172 78z" fill="#4d96ff" {...K} />
        <path d="M40 78A10 10 0 0160 78z" fill="#fff" {...K} />
      </>
    ),
  },
  {
    edge: 'M50 4C62 4 68 14 66 24 76 18 88 22 92 34 96 46 88 54 78 56 86 64 84 78 74 84 62 90 54 84 50 74 46 84 38 90 26 84 16 78 14 64 22 56 12 54 4 46 8 34 12 22 24 18 34 24 32 14 38 4 50 4z',
    art: (
      <>
        <path d="M50 4C62 4 68 14 66 24 76 18 88 22 92 34 96 46 88 54 78 56 86 64 84 78 74 84 62 90 54 84 50 74 46 84 38 90 26 84 16 78 14 64 22 56 12 54 4 46 8 34 12 22 24 18 34 24 32 14 38 4 50 4z" fill="#b983ff" {...K} />
        <circle cx="50" cy="48" r="17" fill="#ffd93d" {...K} />
        <path d="M43 44v4M57 44v4M43 53q7 7 14 0" fill="none" {...K} />
      </>
    ),
  },
];

const SPOTS = (() => {
  const r = scatter(67);
  const cells: [number, number][] = [
    [270, 250], [1330, 240], [330, 430], [1260, 420], [170, 370], [1440, 390], [250, 590], [1340, 590], [140, 190], [1470, 200],
    [400, 600], [1190, 610], [110, 530], [1500, 550], [420, 300], [1180, 270], [640, 590], [960, 600], [90, 660], [1520, 670],
    [320, 680], [1270, 690], [540, 520], [1080, 520], [800, 610], [210, 480], [1400, 490], [720, 680], [880, 680], [1130, 690],
  ];
  return cells.map(([x, y], i) => ({ x: x + r() * 30 - 15, y: y + r() * 30 - 15, s: r1(104 + r() * 44), a: r1(r() * 34 - 17), art: (i * 5 + (i >> 3)) % ART.length }));
})();

const Wall = memo(function Wall({ done, party }: { done: number; party: boolean }) {
  const n = Math.min(done, SPOTS.length);
  const fresh = useFresh(n);
  return (
    <>
      {SPOTS.slice(0, n).map((s, i) => {
        const { edge, art } = ART[s.art];
        return (
          <div key={i} className={`rv-mark st-sticker${i >= fresh ? ' is-fresh' : ''}${party ? ' is-party' : ''}`} style={{ ...placed(s.x, s.y, s.s, s.s), rotate: `${s.a}deg`, ['--turn' as string]: `${i * 60}ms` } as CSSProperties}>
            <svg viewBox="-10 -10 120 120">
              <path d={edge} transform="translate(5 6)" fill="#000" stroke="#000" strokeWidth="15" strokeLinejoin="round" />
              <path d={edge} fill="#000" stroke="#000" strokeWidth="17" strokeLinejoin="round" />
              <path d={edge} fill="#fff" stroke="#fff" strokeWidth="11" strokeLinejoin="round" />
              {art}
            </svg>
          </div>
        );
      })}
    </>
  );
});

const Back = memo(function Back(_: View) {
  const { done, party } = usePlay();
  return (
    <>
      <div className={`st-rays${party ? ' is-party' : ''}`} />
      <div className="st-dots" />
      <svg {...PICTURE}>
        <g {...K} strokeWidth="5">
          <path d="M-60 742A190 190 0 01320 742z" transform="translate(9 9)" fill="#000" />
          <path d="M-60 742A190 190 0 01320 742z" fill="#ff7bac" />
          <path d="M20 742A110 110 0 01240 742z" fill="#ffd93d" />
          <path d="M1204 742V560H1330V470H1456V380H1620V742z" transform="translate(-9 9)" fill="#000" />
          <path d="M1204 742V560H1330V470H1456V380H1620V742z" fill="#4d96ff" />
          <path d="M1204 560h126M1330 470h126M1330 560V742M1456 470V742" fill="none" />
          <path d="M500 742l60-108 60 108zM980 742l60-108 60 108z" transform="translate(8 8)" fill="#000" />
          <path d="M500 742l60-108 60 108z" fill="#3ddc97" />
          <path d="M980 742l60-108 60 108z" fill="#ff9f43" />
          <path d="M-10 118q40-50 80 0t80 0 80 0 80 0" transform="translate(6 7)" fill="none" strokeWidth="18" />
          <path d="M-10 118q40-50 80 0t80 0 80 0 80 0" fill="none" strokeWidth="18" />
          <path d="M-10 118q40-50 80 0t80 0 80 0 80 0" fill="none" stroke="#4d96ff" strokeWidth="9" />
          <circle cx="1486" cy="128" r="62" transform="translate(8 8)" fill="#000" />
          <circle cx="1486" cy="128" r="62" fill="#ff9f43" />
          <circle cx="1486" cy="128" r="43" fill="#fff8e7" />
          <circle cx="1486" cy="128" r="24" fill="#b983ff" />
        </g>
      </svg>
      <div className="st-check" />
      <Wall done={done} party={party} />
    </>
  );
});

/* ---------- the shelf ---------- */
const PAINT = ['#ff5d5d', '#4d96ff', '#3ddc97', '#ff9f43', '#b983ff', '#ff7bac'];
const BLOCKS = ['#ff5d5d', '#ff9f43', '#ffd93d', '#3ddc97', '#4dd0e1', '#4d96ff', '#b983ff', '#ff7bac'];

function Desk() {
  const docs = useDocs();
  const week = useWeek();
  const streak = useStreak();
  return (
    <>
      <div className="rv-floor st-floor" />
      <div className="rv-props">
        <div className="rv-docs st-tapes" data-prop aria-hidden="true">
          {docs.map((d) => (
            <span key={d.title} className={d.here ? 'is-here' : ''} style={{ ['--c' as string]: PAINT[d.dye] }}>
              <b>{d.title}</b>
            </span>
          ))}
        </div>
        <div className="rv-days st-days" data-prop title={streak > 1 ? `你连续复习了 ${streak} 天` : '每天复习，数字就会变大'}>
          <svg viewBox="0 0 60 70" aria-hidden="true">
            <path d="M30 2C34 16 54 24 54 45A24 23 0 016 45C6 34 14 30 15 20 21 23 23 27 23 31 29 24 31 14 30 2z" fill="#ff5d5d" {...K} strokeWidth="4" />
            <path d="M30 34C32 42 42 45 42 54A12 12 0 0118 54C18 47 26 44 30 34z" fill="#ffd93d" {...K} strokeWidth="3.400" />
          </svg>
          <b>{Math.max(1, streak)}</b>
          <span>连续天数</span>
        </div>
        <div className="rv-week st-week" data-prop role="group" aria-label="接下来七天">
          {week.map((s, i) => {
            const n = Math.min(7, s.n);
            return (
              <div key={i} data-slot={i + 1} style={{ ['--c' as string]: BLOCKS[i] }}>
                <b>{s.n || ''}</b>
                <span className="st-tower" data-land>
                  {range(n).map((k) => <i key={`${k}:${k === n - 1 ? s.more : 0}`} className={s.more && k === n - 1 ? 'is-new' : ''} style={{ translate: `${((k * 7 + i * 3) % 5) - 2}px 0` }} />)}
                </span>
                <small>{s.name}</small>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

/** Two pieces of tape. */
function Hold() {
  return (
    <div className="st-tape" aria-hidden="true">
      <i />
      <i />
    </div>
  );
}

export const STICKERS: World = {
  id: 'stickers',
  hours: false,
  Back,
  Hold,
  Desk,
  flight: {
    ms: 560,
    easing: 'linear',
    thing: '<svg width="46" height="26" viewBox="0 0 46 26"><path d="M4 6H42V24H4z" transform="translate(3 3)" fill="#000"/><path d="M4 6H42V24H4zM10 1h8v5h-8zM28 1h8v5h-8z" fill="#ffd93d" stroke="#000" stroke-width="3" stroke-linejoin="round"/></svg>',
    path: (dx, dy) => [
      { transform: 'none', easing: 'cubic-bezier(0.2, 0.7, 0.4, 1)' },
      { transform: `translate(${dx * 0.55}px, ${-70}px) rotate(200deg)`, offset: 0.5, easing: 'cubic-bezier(0.6, 0, 0.9, 0.5)' },
      { transform: `translate(${dx}px, ${dy - 30}px) rotate(360deg)` },
    ],
  },
};
