/**
 * 默认暗色: a night on the hill with the observatory. Every card that is done lights a star of a
 * real constellation of the season; when all of them are lit it is joined up and named. The week
 * is a brass dial with the moon as it will be on each day, the days in a row feed the fire.
 */
import { Fragment, memo, useMemo } from 'react';
import type { Season } from '../../../lib/sky';
import { FIR, land, moonPath, PICTURE, placed, r1, range, scatter, useDocs, useFresh, useLoop, usePlay, useStreak, useWeek, type View, type World } from './kit';
import { chart, SKY_OF } from './stars';
import './observatory.css';

const ridgeA = (x: number) => 566 - 46 * Math.sin((x + 380) / 260) - 18 * Math.sin(x / 90);
const ridgeB = (x: number) => 636 - 40 * Math.sin((x + 900) / 240) - 12 * Math.sin(x / 70 + 1);
const ground = (x: number) => 722 - 10 * Math.sin((x + 80) / 190) - 5 * Math.sin(x / 47);

/** A ridge with a wood on it: every tree is drawn. */
function wood(f: (x: number) => number, seed: number, size: number, gaps: number): string {
  const r = scatter(seed);
  let d = `M0 900V${r1(f(0))}`;
  for (let x = 0; x < 1610; ) {
    const s = size * (0.55 + r() * 0.75);
    const w = s * 0.5;
    if (r() > gaps) {
      const y = f(x + w / 2);
      for (const [px, py] of FIR) d += `L${r1(x + px * w)} ${r1(y - py * s)}`;
      x += w * (0.62 + r() * 0.5);
    } else {
      x += 12 + r() * 26;
      d += `L${r1(x)} ${r1(f(x))}`;
    }
  }
  return `${d}V900z`;
}
const WOOD_A = wood(ridgeA, 7, 30, 0.12);
const WOOD_B = wood(ridgeB, 19, 52, 0.34);

const SPECKS = (() => {
  const r = scatter(3);
  const milky = (x: number) => 560 - x * 0.42; // the Milky Way runs up to the right
  return range(420).map((i) => {
    const x = r() * 1600;
    const band = i % 5 < 3;
    const y = band ? milky(x) + (r() + r() + r() - 1.5) * 210 : r() ** 1.2 * 620;
    return { x: r1(x), y: r1(y), r: r1(0.4 + r() ** 3 * 1.5), o: r1(0.3 + r() * 0.7), c: ['#fff', '#cfe0ff', '#ffe9cf'][i % 3], at: i % 9 === 0 ? 1 : i % 13 === 0 ? 2 : 0 };
  });
})();

const ZONES = [
  { x: 284, y: 296, w: 236, h: 264 },
  { x: 1318, y: 280, w: 236, h: 250 },
  { x: 620, y: 536, w: 200, h: 96 },
  { x: 978, y: 536, w: 200, h: 96 },
];

/** One star for every card. */
const Heaven = memo(function Heaven({ season, done, party }: { season: Season; done: number; party: boolean }) {
  const fresh = useFresh(done);
  const all = useMemo(() => SKY_OF[season].map((c, i) => ({ ...c, at: ZONES[i], dots: chart(c, ZONES[i].w, ZONES[i].h) })), [season]);
  const extra = useMemo(() => {
    const r = scatter(59);
    return range(60).map(() => ({ x: r1(120 + r() * 1360), y: r1(90 + r() * 380) }));
  }, []);
  let n = 0;
  return (
    <svg {...PICTURE} className={`sc-view ob-heaven${party ? ' is-party' : ''}`}>
      <defs>
        <radialGradient id="ob-glow">
          <stop offset="0" stopColor="#fff" />
          <stop offset="0.16" stopColor="#dfeaff" stopOpacity="0.85" />
          <stop offset="0.5" stopColor="#7fb0ff" stopOpacity="0.22" />
          <stop offset="1" stopColor="#7fb0ff" stopOpacity="0" />
        </radialGradient>
      </defs>
      {all.map((c, k) => {
        const first = n;
        n += c.dots.length;
        // the next one shows itself when the one before is complete
        if (done < first || (k > 1 && done === first && done !== 0)) return null;
        const lit = (i: number) => first + i < done;
        const whole = done >= n;
        const low = Math.max(...c.dots.map((d) => d.y));
        return (
          <g key={c.name} transform={`translate(${c.at.x} ${c.at.y})`} className={whole ? 'ob-figure is-whole' : 'ob-figure'}>
            {c.lines.map(([a, b]) => (
              <line key={`${a}-${b}`} x1={r1(c.dots[a].x)} y1={r1(c.dots[a].y)} x2={r1(c.dots[b].x)} y2={r1(c.dots[b].y)} pathLength="1" className={lit(a) && lit(b) ? 'is-lit' : ''} />
            ))}
            {c.dots.map((d, i) =>
              lit(i) ? (
                <g key={i} className={`rv-mark ob-star${first + i >= fresh ? ' is-fresh' : ''}`} style={{ transformOrigin: `${r1(d.x)}px ${r1(d.y)}px` }}>
                  <circle cx={r1(d.x)} cy={r1(d.y)} r={r1(d.r * 4)} fill="url(#ob-glow)" />
                  {d.r > 4.6 && <path d={`M${r1(d.x)} ${r1(d.y - d.r * 3.6)}l1 ${r1(d.r * 3)} ${r1(d.r * 3)} .6-${r1(d.r * 3)} .6-1 ${r1(d.r * 3)}-1-${r1(d.r * 3)}-${r1(d.r * 3)}-.6 ${r1(d.r * 3)}-.6z`} fill="#fff" opacity="0.75" />}
                </g>
              ) : (
                <circle key={i} cx={r1(d.x)} cy={r1(d.y)} r={r1(1.2 + d.r * 0.24)} className="ob-dim" />
              ),
            )}
            <text y={r1(low + 34)} className="ob-name">{c.name}</text>
          </g>
        );
      })}
      {extra.slice(0, Math.max(0, done - n)).map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r="11" fill="url(#ob-glow)" className="rv-mark" />
      ))}
    </svg>
  );
});

const SHOOTING: Keyframe[] = [
  { transform: 'translate(0, 0) rotate(152deg) scaleX(0.2)', opacity: 0 },
  { transform: 'translate(calc(var(--u) * -60), calc(var(--u) * 32)) rotate(152deg)', opacity: 1, offset: 0.006 },
  { transform: 'translate(calc(var(--u) * -330), calc(var(--u) * 176)) rotate(152deg)', opacity: 0, offset: 0.03 },
  { transform: 'translate(calc(var(--u) * -330), calc(var(--u) * 176)) rotate(152deg)', opacity: 0 },
];

/** The dome with its slit open, the tube looking out. */
function Dome() {
  return (
    <g transform="translate(1262 640)">
      <path d="M-128 6q-4-30 20-38h34v44h-54z" fill="#2b3657" />
      <path d="M-130-30q26-12 58-6v6z" fill="#46547d" />
      <path d="M-112-18h12v11h-12zM-94-18h12v11h-12z" fill="#ffcf7d" />
      <path d="M-62 14V-54H62V14z" fill="#53628e" />
      <path d="M22 14V-54H62V14z" fill="#2f3b60" />
      <path d="M-62-54h124v7h-124z" fill="#7787b5" />
      <path d="M-34-38h13v17h-13zM-7-38h13v17h-13zM22-38h13v17h-13z" fill="#ffcf7d" />
      <path d="M-27.500-38v17M-.5-38v17M28.500-38v17" stroke="#53628e" strokeWidth="1.600" />
      <path d="M40 14v-26a7 7 0 0114 0v26z" fill="#1d2744" />
      <path d="M-70-54a70 70 0 01140 0z" fill="#aebbdf" />
      <path d="M0-124a70 70 0 0170 70H18Q26-94 0-124z" fill="#5c6a96" />
      <path d="M-70-54h140v-5h-140z" fill="#5c6a96" />
      <path d="M-50-59Q-46-98-14-122M50-59Q46-98 20-121M28-59Q28-96 8-124" fill="none" stroke="#46547d" strokeOpacity="0.55" strokeWidth="1.600" />
      <path d="M-24-59Q-26-100-13-123q9-2 17-1Q-4-98-2-59z" fill="#121a33" />
      <path d="M-22-59Q-24-88-17-108L-6-98Q-7-80-4-59z" fill="#ff9d5c" opacity="0.32" />
      <g transform="rotate(-34 -10 -78)">
        <path d="M-18-142h17v74h-17z" fill="#dfe6f7" />
        <path d="M-7-142h6v74h-6z" fill="#8492bd" />
        <path d="M-20-146h21v8h-21zM-19-104h19v5h-19z" fill="#c9a35c" />
        <path d="M-14-68h9v14h-9z" fill="#8492bd" />
      </g>
      <path d="M-82-30h20M-82-38v24M-74-38v24M-66-38v24M-84-38h24" stroke="#7787b5" strokeWidth="2" />
    </g>
  );
}

const Back = memo(function Back({ sky }: View) {
  const { done, party } = usePlay();
  const meteor = useLoop('.ob-meteor', SHOOTING);
  return (
    <>
      <svg {...PICTURE}>
        <defs>
          <radialGradient id="ob-milk">
            <stop offset="0" stopColor="#9fb4f2" stopOpacity="0.34" />
            <stop offset="0.5" stopColor="#7c8fe0" stopOpacity="0.13" />
            <stop offset="1" stopColor="#7c8fe0" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="ob-rose">
            <stop offset="0" stopColor="#d99ae0" stopOpacity="0.26" />
            <stop offset="1" stopColor="#d99ae0" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g transform="rotate(-22.800 800 224)">
          <ellipse cx="800" cy="224" rx="980" ry="190" fill="url(#ob-milk)" />
          <ellipse cx="420" cy="214" rx="420" ry="96" fill="url(#ob-milk)" />
          <ellipse cx="1130" cy="230" rx="430" ry="104" fill="url(#ob-milk)" />
          <ellipse cx="640" cy="240" rx="230" ry="66" fill="url(#ob-rose)" />
          <ellipse cx="1240" cy="206" rx="210" ry="58" fill="url(#ob-rose)" />
          <path d="M60 236q220-34 420-4t380-14 420 14 240-12q-200 40-420 24t-400 6-400-2-240-12z" fill="#0b1126" opacity="0.5" className="ob-rift" />
        </g>
        {SPECKS.filter((s) => !s.at).map((s, i) => <circle key={i} cx={s.x} cy={s.y} r={s.r} fill={s.c} opacity={s.o} />)}
      </svg>
      {[1, 2].map((k) => (
        <svg key={k} {...PICTURE} className="sc-view ob-blink" style={{ animationDelay: `${-k * 3.1}s` }}>
          {SPECKS.filter((s) => s.at === k).map((s, i) => <circle key={i} cx={s.x} cy={s.y} r={s.r + 0.5} fill={s.c} />)}
        </svg>
      ))}
      <div ref={meteor}>
        {([[1360, 90, 47, 12], [700, 60, 71, 50]] as const).map(([x, y, sec, late]) => (
          <i key={x} className="ob-meteor" data-sec={sec} data-late={late} style={placed(x, y, 150, 3)} />
        ))}
      </div>
      {party && (
        <div className="ob-shower">
          {range(9).map((i) => <i key={i} className="ob-meteor" style={{ ...placed(420 + ((i * 463) % 1080), 40 + ((i * 71) % 170), 150, 3), animationDelay: `${i * 0.21}s` }} />)}
        </div>
      )}
      <Heaven season={sky.season} done={done} party={party} />
      <svg {...PICTURE}>
        <defs>
          <linearGradient id="ob-a" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#1f2d56" />
            <stop offset="0.5" stopColor="#33457a" />
          </linearGradient>
          <linearGradient id="ob-b" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#141d3c" />
            <stop offset="0.6" stopColor="#1e2a52" />
          </linearGradient>
          <radialGradient id="ob-warm">
            <stop offset="0" stopColor="#ffb45e" stopOpacity="0.5" />
            <stop offset="1" stopColor="#ffb45e" stopOpacity="0" />
          </radialGradient>
        </defs>
        <path d={WOOD_A} fill="url(#ob-a)" />
        <ellipse cx="560" cy="650" rx="760" ry="52" fill="#6f86c9" opacity="0.16" />
        <ellipse cx="1262" cy="600" rx="230" ry="130" fill="url(#ob-warm)" opacity="0.5" />
        <Dome />
        <path d={WOOD_B} fill="url(#ob-b)" />
        <path d="M1296 640q-10 26-52 34t-60 28 -34 40h34q6-24 34-36t62-28 34-38z" fill="#33426f" opacity="0.55" />
      </svg>
    </>
  );
});

const GRASS = (() => {
  const r = scatter(91);
  let d = '';
  for (let x = 0; x < 1600; x += 5 + r() * 9) d += `M${r1(x)} ${r1(ground(x) + 4)}q${r1(r() * 5 - 2.5)}-${r1(5 + r() * 8)} ${r1(r() * 10 - 5)}-${r1(8 + r() * 13)}`;
  return d;
})();

const FLICKER: Keyframe[] = [
  { transform: 'none' },
  { transform: 'scale(1.06, 0.92) skewX(2deg)', offset: 0.2 },
  { transform: 'scale(0.95, 1.07) skewX(-3deg)', offset: 0.45 },
  { transform: 'scale(1.03, 0.97) skewX(1deg)', offset: 0.7 },
  { transform: 'none' },
];
const SPARK: Keyframe[] = [
  { transform: 'translate(0, 0)', opacity: 0 },
  { transform: 'translate(calc(SWAY * 0.4px), -18px)', opacity: 1, offset: 0.2 },
  { transform: 'translate(calc(SWAY * 1px), -92px)', opacity: 0 },
];

/** The days in a row keep the fire going. */
function Fire() {
  const streak = useStreak();
  const s = streak < 2 ? 0.52 : streak < 4 ? 0.68 : streak < 7 ? 0.84 : streak < 14 ? 1 : streak < 30 ? 1.14 : 1.28;
  const flames = useLoop('.ob-flame', FLICKER);
  const sparks = useLoop('i', SPARK, s);
  return (
    <div className="rv-days ob-fire" data-prop role="img" aria-label={streak > 1 ? `连续 ${streak} 天` : '刚点着'} title={streak > 1 ? `你连续复习了 ${streak} 天，火烧得这么旺` : '每天复习，火就会越烧越旺'}>
      <i className="ob-fire-glow" style={{ scale: String(s) }} />
      <div ref={flames} className="ob-flames" style={{ scale: String(s) }}>
        {[
          ['M0 0C-34 0-40-30-26-54-22-46-18-44-14-44-22-72-6-96 6-112 4-88 24-76 28-50 32-54 32-60 32-64 44-34 34 0 0 0z', '#e8562a', 1.9],
          ['M0 0C-24 0-28-20-18-40-14-34-12-32-9-32-13-54-2-70 4-82 4-64 18-54 19-34 22-38 22-42 22-44 30-22 24 0 0 0z', '#ff9b2f', 1.5],
          ['M0 0C-14 0-16-14-9-26-7-22-5-20-3-20-5-34 1-44 3-50 5-38 12-30 11-18 13-20 13-24 13-26 18-12 14 0 0 0z', '#ffe08a', 1.2],
        ].map(([d, c, sec], i) => (
          <svg key={i} className="ob-flame" data-sec={sec} data-late={i * 0.4} viewBox="-50 -120 100 120">
            <path d={d as string} fill={c as string} />
          </svg>
        ))}
      </div>
      <div ref={sparks} className="ob-sparks">
        {range(Math.round(3 + s * 4)).map((i) => <i key={i} data-sec={(2.2 + (i % 3) * 0.7).toFixed(1)} data-late={(i * 0.63).toFixed(2)} data-sway={((i * 37) % 60) - 30} style={{ left: `${34 + ((i * 29) % 34)}%` }} />)}
      </div>
      <svg className="ob-logs" viewBox="-50 -40 100 42">
        <path d="M-40-2L20-24l5 11-60 20z" fill="#6b4630" />
        <path d="M40-2L-20-24l-5 11 60 20z" fill="#7d5338" />
        <ellipse cx="-23" cy="-18.500" rx="5" ry="6.200" fill="#d8a774" transform="rotate(-16 -24 -15.500)" />
        <ellipse cx="23" cy="-18.500" rx="5" ry="6.200" fill="#d8a774" transform="rotate(16 24 -15.500)" />
        <path d="M-23-21a3 3 0 010 5M23-21a3 3 0 010 5" fill="none" stroke="#9a6b42" />
        {([[-42, 0, 9], [-29, 2, 8], [-14, 3, 9], [2, 3, 8], [17, 3, 9], [31, 2, 8], [43, 0, 8]] as const).map(([x, y, r]) => (
          <Fragment key={x}>
            <ellipse cx={x} cy={y - 4} rx={r} ry={r * 0.7} fill="#4b5472" />
            <path d={`M${x - r * 0.7} ${y - 7}q${r * 0.7}-4 ${r * 1.4} 0`} fill="none" stroke="#ffb870" strokeOpacity="0.6" strokeWidth="1.800" strokeLinecap="round" />
          </Fragment>
        ))}
      </svg>
    </div>
  );
}

function Post() {
  const docs = useDocs();
  return (
    <div className="rv-docs ob-post" data-prop aria-hidden="true">
      {docs.map((d, i) => (
        <span key={d.title} className={`${i % 2 ? 'is-left' : 'is-right'}${d.here ? ' is-here' : ''}`}>
          <b>{d.title}</b>
        </span>
      ))}
    </div>
  );
}

function Moons() {
  const week = useWeek();
  return (
    <div className="rv-week ob-moons" data-prop role="group" aria-label="接下来七天">
      {week.map((s, i) => {
        const phase = s.date ? ((((s.date.getTime() + 9 * 3600_000) / 86_400_000 - 10_962.76) / 29.530588) % 1 + 1) % 1 : 0.5;
        return (
          <div key={i} data-slot={i + 1} className={s.n ? 'is-some' : ''}>
            <small>{s.name}</small>
            <svg viewBox="-18 -18 36 36" data-land key={s.more} className={s.more ? 'is-new' : ''}>
              {s.date ? (
                <>
                  <circle r="14" className="ob-moon-dark" />
                  <path d={moonPath(14, phase)} className="ob-moon-lit" />
                  <path d="M-5-4a2.500 2.500 0 104 1 3 3 0 01-4-1zM3 4a2 2 0 103 1 2.500 2.500 0 01-3-1z" fill="#0f1730" opacity="0.2" />
                </>
              ) : (
                <>
                  <path d="M-16.500 5a17.500 5 -18 0133-10" fill="none" stroke="#c9a35c" strokeWidth="2" />
                  <circle r="9" className="ob-moon-lit" />
                  <path d="M-8-3q8 3 16-1M-8.500 3q8 3 16.500-2" fill="none" stroke="#a9803f" strokeOpacity="0.5" strokeWidth="1.400" />
                  <path d="M16.500-5a17.500 5 -18 01-33 10" fill="none" stroke="#e2c07c" strokeWidth="2" />
                </>
              )}
            </svg>
            <b>{s.n || ''}</b>
          </div>
        );
      })}
    </div>
  );
}

function Desk() {
  return (
    <>
      <svg {...PICTURE} className="sc-view ob-ground" aria-hidden="true">
        <defs>
          <linearGradient id="ob-earth" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#1a2440" />
            <stop offset="1" stopColor="#0b1020" />
          </linearGradient>
        </defs>
        <path d={land(ground, 8)} fill="url(#ob-earth)" />
        <path d={GRASS} fill="none" stroke="#1a2440" strokeWidth="2.200" strokeLinecap="round" />
      </svg>
      <div className="rv-props">
        <Fire />
        <Post />
        <Moons />
      </div>
    </>
  );
}

/** The cards hang from a rod, like a chart on the wall. */
function Hold() {
  return (
    <div className="ob-rod" aria-hidden="true">
      <svg viewBox="0 0 100 54" preserveAspectRatio="none">
        <path d="M12 54L50 4 88 54" fill="none" stroke="#c9a35c" strokeWidth="1.600" vectorEffect="non-scaling-stroke" />
      </svg>
      <i />
    </div>
  );
}

export const OBSERVATORY: World = {
  id: 'observatory',
  hours: false,
  Back,
  Hold,
  Desk,
  flight: {
    ms: 860,
    easing: 'cubic-bezier(0.5, 0, 0.35, 1)',
    thing: '<svg width="60" height="60" viewBox="-30 -30 60 60"><circle r="22" fill="#7fb0ff" opacity=".25"/><circle r="12" fill="#cfe0ff" opacity=".5"/><path d="M0-26L4-4 26 0 4 4 0 26-4 4-26 0-4-4z" fill="#fff"/></svg>',
    path: (dx, dy) => [
      { transform: 'none' },
      { transform: `translate(${dx * 0.12}px, ${-60}px)`, offset: 0.42 },
      { transform: `translate(${dx * 0.62}px, ${dy * 0.2 - 40}px)`, offset: 0.72 },
      { transform: `translate(${dx}px, ${dy}px)` },
    ],
  },
};

