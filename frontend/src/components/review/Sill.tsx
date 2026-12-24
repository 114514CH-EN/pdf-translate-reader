import { useMemo } from 'react';
import { getLang } from '../../lib/i18n';
import { useDocStore } from '../../stores/doc';
import { useReviewStore } from '../../stores/review';

const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];
const SPINES = ['#3f6ea8', '#c4553f', '#d9a02c', '#2f7d6b', '#7a5a8c', '#51606f'];
const hue = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % SPINES.length;

/** How the plant has grown: a leaf pair for every few days in a row, then a flower. */
function Plant({ streak }: { streak: number }) {
  const pairs = streak < 2 ? 1 : streak < 4 ? 2 : streak < 7 ? 3 : 4;
  const top = -58 - pairs * 21;
  const flowers = streak >= 30 ? 3 : streak >= 14 ? 2 : streak >= 7 ? 1 : 0;
  const leaf = 'M0 0C6-14 24-20 38-14 32 1 15 8 0 0z';
  return (
    <div className="rv-plant" role="img" aria-label={streak > 1 ? `连续 ${streak} 天` : '刚种下'} title={streak > 1 ? `你连续复习了 ${streak} 天，它长到了这么高` : '每天复习，它就会长高'}>
      <svg className="rv-plant-sway" viewBox="-50 -172 100 174">
        <path d={`M0-50Q${pairs % 2 ? 4 : -4} ${(top - 50) / 2} 0 ${top}`} fill="none" stroke="#3a4150" strokeWidth="6" strokeLinecap="round" />
        <path d={`M0-50Q${pairs % 2 ? 4 : -4} ${(top - 50) / 2} 0 ${top}`} fill="none" stroke="#5c9e62" strokeWidth="2.600" strokeLinecap="round" />
        {Array.from({ length: pairs }, (_, i) => {
          const y = -66 - i * 21;
          const s = 1 - i * 0.13;
          return (
            <g key={i} fill={i % 2 ? '#7dbb72' : '#64a866'} stroke="#3a4150" strokeWidth="2.200" strokeLinejoin="round">
              <path d={leaf} transform={`translate(0 ${y}) scale(${s})`} />
              <path d={leaf} transform={`translate(0 ${y - 6}) scale(${-s} ${s})`} />
            </g>
          );
        })}
        {Array.from({ length: flowers }, (_, i) => (
          <g key={i} transform={`translate(${[0, 27, -26][i]} ${top - 4 + [0, 26, 38][i]}) scale(${[1, 0.72, 0.72][i]})`} stroke="#3a4150" strokeWidth="2.200">
            {[0, 72, 144, 216, 288].map((a) => (
              <ellipse key={a} cx="0" cy="-10" rx="7" ry="9.500" transform={`rotate(${a})`} fill="#f7b7c3" />
            ))}
            <circle r="5.500" fill="#f4cf5a" />
          </g>
        ))}
        {!flowers && <path d={leaf} transform={`translate(0 ${top + 2}) rotate(-52) scale(.62)`} fill="#8cc97c" stroke="#3a4150" strokeWidth="3" strokeLinejoin="round" />}
      </svg>
      <svg viewBox="-50 -172 100 174">
      <path d="M-27-46h54l-6 44a4 4 0 01-4 3h-34a4 4 0 01-4-3z" fill="#e9eef4" stroke="#3a4150" strokeWidth="2.500" strokeLinejoin="round" />
      <path d="M-31-56h62v12h-62z" fill="#fdfcf9" stroke="#3a4150" strokeWidth="2.500" strokeLinejoin="round" />
      <path d="M-24-24q12 7 24 0t24 0" fill="none" stroke="#6b93c4" strokeWidth="3" />
      </svg>
    </div>
  );
}

/** The documents the cards of this round are from, in a pile; the one of the card on top has its bookmark out. */
function Books({ current }: { current: string | null }) {
  const cards = useReviewStore((s) => s.today?.cards);
  const docs = useDocStore((s) => s.documents);
  const quiz = useReviewStore((s) => (s.view === 'quiz' || s.view === 'made' ? s.docId : null));
  const titles = useMemo(() => {
    const own = quiz ? docs.filter((d) => String(d.id) === String(quiz)).map((d) => d.title) : (cards ?? []).map((c) => c.doc_title ?? '');
    const recent = [...docs].sort((a, b) => String(b.last_opened_at ?? '').localeCompare(String(a.last_opened_at ?? ''))).map((d) => d.title);
    return [...new Set([...own, ...recent].filter(Boolean))].slice(0, 4);
  }, [cards, docs, quiz]);
  // the one being asked about must be in the pile
  const pile = current && !titles.includes(current) ? [current, ...titles.slice(0, 3)] : titles;
  // the same color for a book every time, unless another one in the pile has it
  const dye = pile.reduce<number[]>((all, t) => {
    let c = hue(t);
    while (all.includes(c)) c = (c + 1) % SPINES.length;
    return [...all, c];
  }, []);
  return (
    <div className="rv-books" aria-hidden="true">
      {pile.map((t, i) => (
        <span key={t} className={t === current ? 'is-here' : ''} style={{ ['--c' as string]: SPINES[dye[i]], ['--w' as string]: 172 + ((hue(t) * 17 + i * 11) % 38), ['--x' as string]: (hue(t) * 5 + i * 7) % 17 }}>
          <b>{t}</b>
        </span>
      ))}
    </div>
  );
}

/** The card box: one compartment for each of the next seven days, one for later. Cards that are
 *  done fly into the day they come back on. */
function Box() {
  const ahead = useReviewStore((s) => s.today?.ahead);
  const landed = useReviewStore((s) => s.landed);
  // those that come back after more than a week: all that are being learnt, but not due and not in these seven days
  const later = useReviewStore((s) => (s.today ? Math.max(0, s.today.learning - s.today.due - s.today.ahead.reduce((n, d) => n + d.n, 0)) : 0));
  const slots = Array.from({ length: 8 }, (_, i) => {
    const d = ahead?.[i];
    const more = landed.filter((x) => !x.flying && Math.min(8, x.day) === i + 1).length;
    return {
      n: (i === 7 ? later : (d?.n ?? 0)) + more,
      more,
      name: i === 0 && getLang() !== 'en' ? '明天' : // (“tomorrow” is too long for the label)
        i === 7 ? '以后' : d ? `周${WEEKDAY[new Date(`${d.day}T12:00`).getDay()]}` : '',
    };
  });
  return (
    <div className="rv-box" role="group" aria-label="接下来七天">
      <div className="rv-box-back" />
      {slots.map((s, i) => (
        <div key={i} className="rv-slot" data-slot={i + 1}>
          <span className="rv-slot-cards" aria-hidden="true">
            {Array.from({ length: Math.min(9, s.n) }, (_, k) => (
              <i key={`${k}:${k === Math.min(9, s.n) - 1 ? s.more : 0}`} style={{ ['--k' as string]: k }} className={s.more && k === Math.min(9, s.n) - 1 ? 'is-new' : ''} />
            ))}
          </span>
          <span className="rv-slot-label">
            <small>{s.name}</small>
            <b>{s.n || ''}</b>
          </span>
        </div>
      ))}
    </div>
  );
}

export function Sill() {
  const streak = useReviewStore((s) => s.today?.streak ?? 0);
  const current = useReviewStore((s) => s.showing);
  return (
    <div className="rv-props">
      <Books current={current} />
      <Plant streak={streak} />
      <Box />
    </div>
  );
}
