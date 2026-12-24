/**
 * 瑞士现代主义: a poster that sets itself. The number of cards done is the headline, every one of
 * them puts a form into the composition at the right, the week is a timetable. Two colours, one
 * grid, right angles; nothing is drawn that is not needed.
 */
import { memo, type ReactNode } from 'react';
import { range, scatter, useDocs, useFresh, usePlay, useStreak, useWeek, type View, type World } from './kit';
import './poster.css';

const FORMS: ReactNode[] = [
  <path d="M0 0A100 100 0 01100 100H0z" />,
  <path d="M0 0H100V100z" />,
  <circle cx="50" cy="50" r="50" />,
  <path d="M0 0H100A50 50 0 010 0z" transform="translate(0 25)" />,
  <path d="M0 0H100V100H0z" />,
  <path d="M0 0A100 100 0 01100 100H75A75 75 0 000 25zM0 50A50 50 0 0150 100H25A25 25 0 000 75z" />,
  <path d="M0 0H100V20H0zM0 40H100V60H0zM0 80H100V100H0z" />,
  <path d="M0 0H50A50 50 0 0150 100H0z" />,
  <path d="M0 50A50 50 0 0150 0V50A50 50 0 01100 100H50A50 50 0 010 50z" />,
];
const SET = (() => {
  const r = scatter(101);
  let last = -1;
  return range(80).map((i) => {
    let f = Math.floor(r() * FORMS.length);
    if (f === last) f = (f + 4) % FORMS.length;
    last = f;
    return { f, a: Math.floor(r() * 4) * 90, red: i % 3 === 1 };
  });
})();

const MONTH = (d: Date) => `${d.getMonth() + 1} 月 ${d.getDate()} 日`;

const Back = memo(function Back({ now }: View) {
  const { done, total, party } = usePlay();
  const fresh = useFresh(done);
  const cells = Math.max(total, done, 1);
  const cols = cells <= 4 ? 2 : cells <= 12 ? 3 : cells <= 28 ? 4 : cells <= 45 ? 5 : 6;
  const rows = Math.ceil(cells / cols);
  return (
    <>
      <div className="ps-grid" />
      <div className="ps-when">
        <b>{`${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`}</b>
        <span>{MONTH(now)}</span>
      </div>
      <div className="ps-number" data-long={String(done).length} key={done}>
        <b>{done}</b>
      </div>
      <div className="ps-of">
        <span>{`共 ${total} 张`}</span>
      </div>
      <div className={`ps-forms${party ? ' is-party' : ''}`} style={{ ['--cols' as string]: cols, ['--rows' as string]: rows }}>
        {range(cols * rows).map((i) => {
          const s = SET[i % SET.length];
          return (
            <span key={i} className={i < cells ? '' : 'is-none'}>
              {i < done && (
                <svg viewBox="0 0 100 100" className={`rv-mark${s.red ? ' is-red' : ''}${i >= fresh ? ' is-fresh' : ''}`} style={{ ['--turn' as string]: `${i * 50}ms` }}>
                  <g transform={`rotate(${s.a} 50 50)`}>{FORMS[s.f]}</g>
                </svg>
              )}
            </span>
          );
        })}
      </div>
    </>
  );
});

function Desk() {
  const docs = useDocs();
  const streak = useStreak();
  const week = useWeek();
  const most = Math.max(8, ...week.map((s) => s.n));
  return (
    <>
      <div className="rv-floor ps-floor" />
      <div className="rv-props">
        <div className="rv-docs ps-docs" data-prop aria-hidden="true">
          {docs.map((d, i) => (
            <span key={d.title} className={d.here ? 'is-here' : ''}>
              <i>{i + 1}</i>
              <b>{d.title}</b>
            </span>
          ))}
        </div>
        <div className="rv-days ps-days" data-prop title={streak > 1 ? `你连续复习了 ${streak} 天` : '每天复习，数字就会变大'}>
          <b>{Math.max(1, streak)}</b>
          <span>天连续</span>
        </div>
        <div className="rv-week ps-week" data-prop role="group" aria-label="接下来七天">
          {week.map((s, i) => (
            <div key={i} data-slot={i + 1}>
              <b>{s.n || ''}</b>
              <i data-land style={{ height: `calc(var(--u) * ${Math.round(2 + (s.n / most) * 50)})` }} key={s.more} className={s.more ? 'is-new' : ''} />
              <small>{s.name}</small>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

/** Crop marks. */
function Hold() {
  return (
    <div className="ps-crop" aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </div>
  );
}

export const POSTER: World = {
  id: 'poster',
  hours: false,
  Back,
  Hold,
  Desk,
  flight: {
    ms: 760,
    easing: 'linear',
    thing: '<svg width="40" height="40" viewBox="0 0 40 40"><path d="M0 0H40V40H0z" fill="#e4002b"/></svg>',
    // along the grid: across, then down
    path: (dx, dy) => [
      { transform: 'none', easing: 'ease-in-out' },
      { transform: 'none', offset: 0.34, easing: 'cubic-bezier(0.7, 0, 0.3, 1)' },
      { transform: `translate(${dx}px, 0)`, offset: 0.68, easing: 'cubic-bezier(0.7, 0, 0.3, 1)' },
      { transform: `translate(${dx}px, ${dy}px)` },
    ],
  },
};
