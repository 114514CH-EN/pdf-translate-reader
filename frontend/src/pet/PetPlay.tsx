/**
 * The small cards that open over the pet when you play with it: rock–paper–scissors,
 * a glossary quiz, matching pairs, an eye break, the fortune of the day, and its notebook
 * (the bond with levels and charms, the bookmarks, the diary).
 * The rules live in play.ts and album.ts; this file only draws them.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { api } from '../api/client';
import { studyDay } from '../stores/review';
import { Icon } from '../components/Icon';
import { answered, dayName, daysKnown, diaryText, MARKS, type Album } from './album';
import { dayOf, goalOf, weekOf, type Stats } from './companion';
import { festivalOf } from './festival';
import { MarkArt } from './MarkArt';
import type { ActName } from './moods';
import {
  buildPairs,
  buildQuiz,
  charmUnlocked,
  drewFortune,
  fortuneOf,
  HAND_FACE,
  HAND_NAME,
  HANDS,
  judge,
  LEVELS,
  levelOf,
  PAIR_PAR,
  PAIRS,
  pairsDone,
  playedRps,
  QUIZ_MIN,
  quizDone,
  quizPool,
  WIN_CAP,
  type Bond,
  type CharmId,
  type Hand,
  type PairCard,
  type QuizCard,
  type QuizTerm,
} from './play';

export type PlayMode = 'rps' | 'quiz' | 'pairs' | 'rest' | 'fortune' | 'bond' | 'marks' | 'diary';

interface Props {
  mode: PlayMode;
  bond: Bond;
  docId: string | null;
  style: CSSProperties;
  onBond: (b: Bond) => void;
  album: Album;
  onAlbum: (a: Album) => void;
  onMode: (m: PlayMode) => void;
  /** the pet does this movement */
  perform: (act: ActName) => void;
  /** an eye break was done to the end; true when it earned today's treat */
  onRested: () => boolean;
  /** go to where a term stands in the document */
  onShowTerm: (t: QuizTerm) => void;
  stats: Stats;
  onClose: () => void;
  /** the pet reacts: happy (hearts + hop), impressed (stars), or sulky */
  react: (how: 'happy' | 'wow' | 'sad') => void;
}

const TITLE: Record<PlayMode, string> = {
  rps: '猜拳',
  quiz: '考考术语',
  pairs: '翻牌配对',
  rest: '歇歇眼睛',
  fortune: '今日签',
  bond: '亲密度',
  marks: '书签',
  diary: '日记',
};
/** the three pages of its notebook */
const NOTEBOOK: PlayMode[] = ['bond', 'marks', 'diary'];

/** The ornament over the pet's head. */
export function Charm({ id }: { id: CharmId }) {
  if (id === 'none') return null;
  return (
    <svg className={`pet-charm-art is-${id}`} viewBox="0 0 24 24" aria-hidden="true">
      {id === 'sprout' && (
        <>
          <path d="M12 22v-9" className="c-stem" />
          <path d="M12 14C12 9 8.5 6.5 4 7c0 4.5 3 7.5 8 7Z" className="c-leaf" />
          <path d="M12 12c0-4 2.5-6.5 7-6.5 0 4-2.5 7-7 6.5Z" className="c-leaf" />
        </>
      )}
      {id === 'star' && <path d="M12 3.2l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6L3.4 9.5l6-.8Z" className="c-gold" />}
      {id === 'bow' && (
        <>
          <path d="M12 12 4.5 7.2c-1.2-.8-2 0-2 1.2v7.2c0 1.2.8 2 2 1.2Z" className="c-rose" />
          <path d="M12 12l7.5-4.8c1.2-.8 2 0 2 1.2v7.2c0 1.2-.8 2-2 1.2Z" className="c-rose" />
          <circle cx="12" cy="12" r="2.6" className="c-rose-dark" />
        </>
      )}
      {id === 'crown' && (
        <>
          <path d="M3.5 18.5 2.5 8l5.2 4.2L12 5l4.3 7.2L21.5 8l-1 10.5Z" className="c-gold" />
          <circle cx="12" cy="14.6" r="1.5" className="c-gem" />
        </>
      )}
      {id === 'glasses' && (
        <g fill="#dff0fa" fillOpacity="0.75" stroke="#4a3b32" strokeWidth="1.8">
          <circle cx="6.8" cy="13" r="4.6" />
          <circle cx="17.2" cy="13" r="4.6" />
          <path d="M11.300 12.3c0.500-0.7 0.9-0.7 1.4 0M2.300 12 1 9.5M21.700 12 23 9.5" fill="none" strokeLinecap="round" />
        </g>
      )}
      {id === 'phones' && (
        <>
          <path d="M4 15v-2a8 8 0 0 1 16 0v2" fill="none" stroke="#3a4150" strokeWidth="2.2" strokeLinecap="round" />
          <rect x="2" y="13" width="5" height="8" rx="2.3" fill="#ef6f6c" stroke="#b94744" strokeWidth="0.9" />
          <rect x="17" y="13" width="5" height="8" rx="2.3" fill="#ef6f6c" stroke="#b94744" strokeWidth="0.9" />
        </>
      )}
      {id === 'wreath' && (
        <>
          <ellipse cx="12" cy="13" rx="9.5" ry="4.6" fill="none" stroke="#5a9a55" strokeWidth="2" />
          {(
            [
              [3, 12, '#f0719a'],
              [7, 16.3, '#f7c64a'],
              [12, 17.6, '#f0719a'],
              [17, 16.3, '#8fa8f0'],
              [21, 12, '#f7c64a'],
            ] as const
          ).map(([x, y, c]) => (
            <g key={x} transform={`translate(${x} ${y})`} fill={c}>
              {[0, 72, 144, 216, 288].map((a) => (
                <circle key={a} cy="-1.5" r="1.2" transform={`rotate(${a})`} />
              ))}
              <circle r="0.9" fill="#fff" />
            </g>
          ))}
        </>
      )}
      {id === 'cap' && (
        <>
          <path d="M6 12v5c3 2.5 9 2.5 12 0v-5Z" fill="#2f3b52" />
          <path d="M12 5 1.5 10.5 12 16l10.500-5.5Z" fill="#44536f" stroke="#2f3b52" strokeWidth="0.9" strokeLinejoin="round" />
          <path d="M12 10.5l7.500 2v5" fill="none" stroke="#f7c64a" strokeWidth="1.3" strokeLinecap="round" />
          <path d="M18.300 17h2.400l0.500 3.5h-3.4Z" fill="#f7c64a" />
        </>
      )}
      {id === 'butterfly' && (
        <>
          <path d="M12 12C10 5 3 3.5 2.5 8s4 6 9.5 5ZM12 12c2-7 9-8.5 9.5-4s-4 6-9.5 5Z" fill="#7c9cf5" stroke="#4d68c4" strokeWidth="0.9" />
          <path d="M12 12.5C8 13 5 15 6 18.5s5.500 1 6-5ZM12 12.5c4 0.5 7 2.5 6 6s-5.5 1-6-5Z" fill="#b9a5f5" stroke="#4d68c4" strokeWidth="0.9" />
          <circle cx="6.3" cy="8.5" r="1.3" fill="#fff" />
          <circle cx="17.7" cy="8.5" r="1.3" fill="#fff" />
          <path d="M12 9v9M12 9c-0.5-2-1.5-3-2.5-3.5M12 9c0.500-2 1.5-3 2.5-3.5" fill="none" stroke="#3a4150" strokeWidth="1.3" strokeLinecap="round" />
        </>
      )}
      {id === 'planet' && (
        <g transform="translate(0.8 1.2) scale(0.9)">
          <circle cx="12" cy="12" r="6.5" fill="#f2a65a" />
          <path d="M6 10c4 1.5 8 1.5 12 0M6.300 14.5c4 1.3 7.5 1.3 11.4 0" fill="none" stroke="#d98238" strokeWidth="1.3" />
          <path d="M6.300 9.3C2.500 11.5 0.5 14 1.5 15.5c1.500 2.2 8 0.5 14-3s9-7 7.5-8.5c-0.9-1-3.5-0.5-6.5 0.6" fill="none" stroke="#8fa8f0" strokeWidth="1.7" strokeLinecap="round" />
        </g>
      )}
      {id === 'beret' && (
        <>
          <path d="M2 14C2 8 8 5 13.5 5.5S23 10 21 14c-1 2-4 2.5-9 2.5S2.500 16.5 2 14Z" fill="#c8434b" />
          <path d="M5 15.5c4 1.5 10 1.5 14.5 0v2c-4 1.5-10.5 1.5-14.5 0Z" fill="#93282f" />
          <path d="M13 5.7c0-1.5 0.5-2.3 1.5-2.8" stroke="#93282f" strokeWidth="1.7" strokeLinecap="round" />
        </>
      )}
      {id === 'wizard' && (
        <>
          <path d="M5.500 18C8 12 9 6 15.5 1.5 14.5 5 16 6 17 8s0.500 6 2 10Z" fill="#5b4bb0" />
          <ellipse cx="12" cy="18.5" rx="10.5" ry="2.8" fill="#463990" />
          <path d="M6.500 16.2c4 1.4 8 1.4 11.8 0" fill="none" stroke="#f7c64a" strokeWidth="1.6" />
          <path d="M12.500 8.5l0.700 1.4 1.5 0.2-1.1 1.1 0.3 1.5-1.4-0.7-1.3 0.7 0.2-1.5-1.1-1.1 1.5-0.2Z" fill="#ffe08a" />
        </>
      )}
      {id === 'galaxy' && (
        <>
          <path d="M2 17C5 6 19 6 22 17" fill="none" stroke="#b9a5f5" strokeWidth="1.1" strokeDasharray="0.5 2" strokeLinecap="round" />
          {(
            [
              [2.5, 15.5, 1.7, '#8fd3f5'],
              [6.5, 9.5, 2.3, '#b9a5f5'],
              [12, 7, 3.6, '#f7c64a'],
              [17.5, 9.5, 2.3, '#f5a3c0'],
              [21.5, 15.5, 1.7, '#8fd3f5'],
            ] as const
          ).map(([x, y, r, c]) => (
            <path key={x} d="M0-1 0.28-0.28 1 0 0.28 0.28 0 1-0.28 0.28-1 0-0.28-0.28Z" transform={`translate(${x} ${y}) scale(${r})`} fill={c} />
          ))}
        </>
      )}
      {id === 'halo' && <ellipse cx="12" cy="12" rx="9" ry="3.6" className="c-halo" />}
    </svg>
  );
}

function Rps({ bond, onBond, react }: Pick<Props, 'bond' | 'onBond' | 'react'>) {
  const [round, setRound] = useState<{ mine: Hand; theirs: Hand; result: 'win' | 'lose' | 'draw'; treat: boolean; n: number } | null>(null);
  const [thinking, setThinking] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const play = (mine: Hand) => {
    if (thinking) return;
    setThinking(true);
    timer.current = window.setTimeout(() => {
      const theirs = HANDS[Math.floor(Math.random() * 3)];
      const result = judge(mine, theirs);
      const r = playedRps(bond, result);
      onBond(r.bond);
      setRound((p) => ({ mine, theirs, result, treat: r.treat, n: (p?.n ?? 0) + 1 }));
      setThinking(false);
      react(result === 'win' ? 'wow' : result === 'lose' ? 'happy' : 'sad');
    }, 520);
  };
  const verdict = round ? (round.result === 'win' ? '你赢了' : round.result === 'lose' ? '我赢啦' : '平手') : '';
  return (
    <>
      <div className={`pet-rps-stage${thinking ? ' is-thinking' : ''}`} aria-live="polite">
        {thinking ? (
          <span className="pet-rps-shake" aria-label="出拳中">
            ✊
          </span>
        ) : round ? (
          <div className="pet-rps-result" key={round.n}>
            <span className="pet-rps-side">
              <span className="pet-rps-hand">{HAND_FACE[round.mine]}</span>
              <span>你</span>
            </span>
            <strong className={`pet-rps-verdict is-${round.result}`}>{verdict}</strong>
            <span className="pet-rps-side">
              <span className="pet-rps-hand">{HAND_FACE[round.theirs]}</span>
              <span>小页</span>
            </span>
          </div>
        ) : (
          <span className="pet-play-hint">石头、剪刀、布——你先出</span>
        )}
      </div>
      {round?.treat && !thinking && <div className="pet-play-note">赢到一份零食</div>}
      {round?.result === 'win' && !round.treat && !thinking && <div className="pet-play-note">今天的零食已经赢满 {WIN_CAP} 份了</div>}
      <div className="pet-play-choices">
        {HANDS.map((h) => (
          <button key={h} type="button" className="pet-chip-btn" disabled={thinking} onClick={() => play(h)}>
            {HAND_NAME[h]}
          </button>
        ))}
      </div>
      <div className="pet-play-foot">
        战绩 {bond.rps.win} 胜 {bond.rps.lose} 负 {bond.rps.draw} 平
      </div>
    </>
  );
}

function Quiz({ bond, album, docId, onBond, onAlbum, onShowTerm, react }: Pick<Props, 'bond' | 'album' | 'docId' | 'onBond' | 'onAlbum' | 'onShowTerm' | 'react'>) {
  const [cards, setCards] = useState<QuizCard[] | null>(null);
  const [state, setState] = useState<'loading' | 'few' | 'error' | 'ready'>('loading');
  const [have, setHave] = useState(0);
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [right, setRight] = useState(0);
  const [missed, setMissed] = useState<QuizTerm[]>([]);
  const [done, setDone] = useState<{ treat: boolean } | null>(null);
  const [seed, setSeed] = useState(0);
  const bondRef = useRef(bond);
  bondRef.current = bond;
  const albumRef = useRef(album);
  albumRef.current = album;

  useEffect(() => {
    let alive = true;
    setState('loading');
    setI(0);
    setPicked(null);
    setRight(0);
    setMissed([]);
    setDone(null);
    if (!docId) {
      setState('few');
      setHave(0);
      return;
    }
    Promise.all([api.listGlossary(docId), api.weakTerms().catch(() => [] as string[])])
      .then(([terms, weak]) => {
        if (!alive) return;
        const pool = quizPool(terms);
        setHave(pool.length);
        const q = buildQuiz(pool, { ...albumRef.current.wrong, ...Object.fromEntries(weak.map((t) => [t, 1])) });
        setCards(q);
        setState(q.length ? 'ready' : 'few');
      })
      .catch(() => alive && setState('error'));
    return () => {
      alive = false;
    };
  }, [docId, seed]);

  if (state === 'loading') return <div className="pet-play-hint">翻术语表中…</div>;
  if (state === 'error') return <div className="pet-play-hint">术语表没读出来，过一会儿再试</div>;
  if (state === 'few' || !cards)
    return (
      <div className="pet-play-hint">
        {docId ? `这篇文档的术语表里只有 ${have} 个可以考的词，至少要 ${QUIZ_MIN} 个。先在侧栏「术语」里攒几个吧。` : '先打开一篇文档，我才有词可以考你。'}
      </div>
    );

  if (done)
    return (
      <>
        <div className="pet-quiz-score">
          <strong>
            {right} / {cards.length}
          </strong>
          <span>{right === cards.length ? '全对，厉害！' : right >= cards.length - 1 ? '差一点就全对了' : right >= cards.length / 2 ? '还不错，再来一轮更稳' : '这些词还生，多看两眼'}</span>
        </div>
        {done.treat && <div className="pet-play-note">奖励一份零食</div>}
        {missed.length > 0 && (
          <div className="pet-missed">
            <span>再看一眼，这几个会排进每日复习</span>
            <dl>
              {missed.map((t) => (
                <div key={t.src}>
                  <dt>{t.src}</dt>
                  <dd>
                    {t.tgt}
                    <button type="button" className="pet-show-term" title="翻到文中出现它的地方" onClick={() => onShowTerm(t)}>
                      带我去看
                    </button>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        <div className="pet-play-choices">
          <button type="button" className="pet-chip-btn primary" onClick={() => setSeed((s) => s + 1)}>
            再来一轮
          </button>
        </div>
      </>
    );

  const card = cards[i];
  const choose = (k: number) => {
    if (picked !== null) return;
    setPicked(k);
    const ok = k === card.answer;
    if (ok) setRight((r) => r + 1);
    else setMissed((m) => [...m, card.term]);
    // a missed term goes into the daily review; only when that cannot be reached is it kept here
    api.termsAnswered(docId, [{ src: card.term.src, right: ok }], studyDay()).catch(() => onAlbum(answered(albumRef.current, card.term.src, ok)));
    react(ok ? 'wow' : 'sad');
  };
  const next = () => {
    if (i + 1 < cards.length) {
      setI(i + 1);
      setPicked(null);
      return;
    }
    const r = quizDone(bondRef.current, right, cards.length);
    onBond(r.bond);
    setDone({ treat: r.treat });
    if (right >= cards.length - 1) react('happy');
  };
  return (
    <>
      <div className="pet-quiz-count">
        第 {i + 1} / {cards.length} 题 · {card.side === 'src' ? '选出译名' : '选出原文'}
      </div>
      <div className="pet-quiz-ask">{card.ask}</div>
      <div className="pet-quiz-options" role="group" aria-label="选项">
        {card.options.map((o, k) => (
          <button
            key={k}
            type="button"
            className={['pet-quiz-option', picked !== null && k === card.answer ? 'is-right' : '', picked === k && k !== card.answer ? 'is-wrong' : ''].filter(Boolean).join(' ')}
            disabled={picked !== null}
            onClick={() => choose(k)}
          >
            {o}
          </button>
        ))}
      </div>
      {picked !== null && (
        <div className="pet-play-choices">
          <span className="pet-play-note">{picked === card.answer ? '答对了' : '记一下正确的那个'}</span>
          <button type="button" className="pet-chip-btn primary" onClick={next} autoFocus>
            {i + 1 < cards.length ? '下一题' : '看成绩'}
          </button>
        </div>
      )}
    </>
  );
}

/** Four terms and their translations, face down: turn two at a time and find the pairs. */
function Pairs({ bond, docId, onBond, react }: Pick<Props, 'bond' | 'docId' | 'onBond' | 'react'>) {
  const [cards, setCards] = useState<PairCard[] | null>(null);
  const [state, setState] = useState<'loading' | 'few' | 'error' | 'ready'>('loading');
  const [up, setUp] = useState<number[]>([]);
  const [found, setFound] = useState<number[]>([]);
  const [turns, setTurns] = useState(0);
  const [done, setDone] = useState<{ treat: boolean } | null>(null);
  const [seed, setSeed] = useState(0);
  const timer = useRef(0);
  const bondRef = useRef(bond);
  bondRef.current = bond;
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    let alive = true;
    window.clearTimeout(timer.current);
    setState('loading');
    setUp([]);
    setFound([]);
    setTurns(0);
    setDone(null);
    if (!docId) {
      setState('few');
      return;
    }
    api
      .listGlossary(docId)
      .then((terms) => {
        if (!alive) return;
        const deal = buildPairs(quizPool(terms));
        setCards(deal?.cards ?? null);
        setState(deal ? 'ready' : 'few');
      })
      .catch(() => alive && setState('error'));
    return () => {
      alive = false;
    };
  }, [docId, seed]);

  if (state === 'loading') return <div className="pet-play-hint">洗牌中…</div>;
  if (state === 'error') return <div className="pet-play-hint">术语表没读出来，过一会儿再试</div>;
  if (state === 'few' || !cards)
    return (
      <div className="pet-play-hint">
        {docId ? `这篇文档的术语表里要有至少 ${PAIRS} 个短一点的词才能发牌。先在侧栏「术语」里攒几个吧。` : '先打开一篇文档，我才有词可以发牌。'}
      </div>
    );

  const flip = (k: number) => {
    if (up.length === 2 || up.includes(k) || found.includes(cards[k].pair)) return;
    const next = [...up, k];
    setUp(next);
    if (next.length < 2) return;
    const n = turns + 1;
    setTurns(n);
    const same = cards[next[0]].pair === cards[next[1]].pair;
    timer.current = window.setTimeout(
      () => {
        setUp([]);
        if (!same) return;
        const all = [...found, cards[k].pair];
        setFound(all);
        if (all.length < PAIRS) {
          react('wow');
          return;
        }
        const r = pairsDone(bondRef.current, n);
        onBond(r.bond);
        setDone({ treat: r.treat });
        react('happy');
      },
      same ? 420 : 1100,
    );
  };
  return (
    <>
      <div className="pet-pairs" role="group" aria-label="牌">
        {cards.map((c, k) => {
          const isFound = found.includes(c.pair);
          const open = isFound || up.includes(k);
          return (
            <button
              key={`${seed}-${k}`}
              type="button"
              className={['pet-pair', open ? 'is-up' : '', isFound ? 'is-found' : ''].filter(Boolean).join(' ')}
              aria-label={open ? c.text : `第 ${k + 1} 张，还没翻开`}
              aria-disabled={isFound}
              onClick={() => flip(k)}
            >
              <span className="pet-pair-back" aria-hidden="true" />
              <span className="pet-pair-face">{open ? c.text : ''}</span>
            </button>
          );
        })}
      </div>
      <div className="pet-play-choices">
        <span className="pet-play-note" aria-live="polite">
          {done ? `${turns} 次就全找到了${done.treat ? '，奖励一份零食' : ''}` : turns ? `翻了 ${turns} 次` : `${PAIR_PAR} 次以内全找到有零食`}
        </span>
        {done && (
          <button type="button" className="pet-chip-btn primary" onClick={() => setSeed((s) => s + 1)}>
            再来一局
          </button>
        )}
      </div>
    </>
  );
}

const REST: { act: ActName; secs: number; title: string; hint: string }[] = [
  { act: 'look', secs: 20, title: '看看远处', hint: '找一个六米以外的东西，看着它，让眼睛松下来。' },
  { act: 'nod', secs: 12, title: '慢慢眨眼', hint: '轻轻闭上，停一下，再睁开，眨十次。' },
  { act: 'sway', secs: 14, title: '歪歪脖子', hint: '头慢慢歪向左边，停一会儿，再换右边。' },
  { act: 'stretch', secs: 14, title: '伸个懒腰', hint: '双手举过头顶，深吸一口气，再放下来。' },
];

/** A minute away from the screen, step by step, with the pet doing the movements along. */
function Rest({ perform, onRested, onClose }: Pick<Props, 'perform' | 'onRested' | 'onClose'>) {
  const [step, setStep] = useState(0);
  const [left, setLeft] = useState(REST[0].secs);
  const [treat, setTreat] = useState(false);
  const act = useRef(perform);
  act.current = perform;
  const rested = useRef(onRested);
  rested.current = onRested;
  const skipped = useRef(0);
  const paid = useRef(false);
  useEffect(() => {
    if (step >= REST.length) {
      if (paid.current) return;
      paid.current = true;
      if (skipped.current < 2) setTreat(rested.current());
      return;
    }
    const s = REST[step];
    const end = Date.now() + s.secs * 1000;
    let last = 0;
    act.current(s.act);
    const timer = window.setInterval(() => {
      const ms = end - Date.now();
      setLeft(Math.max(0, Math.ceil(ms / 1000)));
      const beat = Math.floor((s.secs * 1000 - ms) / 3400);
      if (beat !== last && ms > 1500) {
        last = beat;
        act.current(s.act);
      }
      if (ms <= 0) {
        setStep(step + 1);
        setLeft(REST[step + 1]?.secs ?? 0);
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [step]);
  if (step >= REST.length)
    return (
      <>
        <p className="pet-play-hint">好啦，眼睛是不是亮了一点？{treat ? '陪我歇了一会儿，送你一份零食。' : ''}</p>
        <div className="pet-play-choices">
          <button type="button" className="pet-chip-btn primary" onClick={onClose}>
            继续读
          </button>
        </div>
      </>
    );
  const s = REST[step];
  const C = 2 * Math.PI * 21;
  return (
    <>
      <div className="pet-rest">
        <svg viewBox="0 0 50 50" role="timer" aria-label={`还剩 ${left} 秒`}>
          <circle cx="25" cy="25" r="21" className="pet-goal-track" />
          <circle cx="25" cy="25" r="21" className="pet-goal-arc" strokeDasharray={`${(C * left) / s.secs} ${C}`} transform="rotate(-90 25 25)" />
          <text x="25" y="25.5" textAnchor="middle" dominantBaseline="central">
            {left}
          </text>
        </svg>
        <div aria-live="polite">
          <strong>{s.title}</strong>
          <p>{s.hint}</p>
        </div>
      </div>
      <div className="pet-play-choices">
        <span className="pet-rest-steps" aria-hidden="true">
          {REST.map((x, i) => (
            <i key={x.act} className={i < step ? 'is-done' : i === step ? 'is-now' : ''} />
          ))}
        </span>
        <button
          type="button"
          className="pet-chip-btn"
          onClick={() => {
            skipped.current += 1;
            setStep(step + 1);
            setLeft(REST[step + 1]?.secs ?? 0);
          }}
        >
          跳过这步
        </button>
      </div>
    </>
  );
}

function MarksCard({ album }: Pick<Props, 'album'>) {
  // open at the one found last
  const [id, setId] = useState(() => Object.entries(album.marks).sort((a, b) => (a[1] < b[1] ? 1 : -1))[0]?.[0] ?? MARKS[0].id);
  const m = MARKS.find((x) => x.id === id) ?? MARKS[0];
  const got = album.marks[m.id];
  return (
    <>
      <div className="pet-mark-card">
        <span className={`pet-mark-big${got ? '' : ' is-missing'}`} key={m.id}>
          {got ? <MarkArt id={m.id} /> : <span>?</span>}
        </span>
        <div aria-live="polite">
          <strong>{got ? m.name : '还没找到'}</strong>
          <p>{got ? m.fact : (m.how ?? '专注一轮，或者完成当天的目标，我就去找一张没见过的。')}</p>
          {got && <small>{dayName(got)}捡到</small>}
        </div>
      </div>
      <div className="pet-marks" role="group" aria-label="书签册">
        {MARKS.map((x) => {
          const has = !!album.marks[x.id];
          return (
            <button
              key={x.id}
              type="button"
              className={`pet-mark${has ? '' : ' is-missing'}${x.id === m.id ? ' is-on' : ''}`}
              aria-pressed={x.id === m.id}
              aria-label={has ? x.name : `还没找到${x.how ? `：${x.how}` : ''}`}
              title={has ? x.name : x.how}
              onClick={() => setId(x.id)}
            >
              {has ? <MarkArt id={x.id} /> : <span>{x.how ? '✦' : ''}</span>}
            </button>
          );
        })}
      </div>
      <div className="pet-play-foot">
        {Object.keys(album.marks).length} / {MARKS.length} 张 · 带 ✦ 的要用特别的方法才能拿到
      </div>
    </>
  );
}

/** the last seven days, pages a day */
function Week({ stats }: Pick<Props, 'stats'>) {
  const week = weekOf(stats);
  const goal = goalOf(stats);
  const top = Math.max(goal, ...week.map((d) => d.pages));
  return (
    <div className="pet-week-bars" role="img" aria-label={`最近七天读的页数：${week.map((d) => d.pages).join('、')}`}>
      {week.map((d) => (
        <span key={d.day} className={`pet-week-day ${d.today ? 'is-today' : ''}`} title={`${d.day}：${d.pages} 页`}>
          <i style={{ height: `${Math.max(d.pages > 0 ? 12 : 4, (d.pages / top) * 100)}%` }} className={d.pages >= goal ? 'is-met' : ''} />
          <b>{d.label}</b>
        </span>
      ))}
    </div>
  );
}

function DiaryCard({ album, stats }: Pick<Props, 'album' | 'stats'>) {
  const today = dayOf(Date.now());
  const days = Object.keys(album.days).filter((d) => album.days[d].pages > 0).sort().reverse();
  return (
    <>
      <Week stats={stats} />
      {days.length === 0 ? (
        <p className="pet-play-hint">还是空白的。读上几秒一页，我就开始写。</p>
      ) : (
        <div className="pet-diary" tabIndex={0} role="group" aria-label="日记">
          {days.map((d) => (
            <article key={d}>
              <h4>
                {dayName(d)}
                {d === today && <span>今天</span>}
              </h4>
              <p>{diaryText(d, album.days[d])}</p>
            </article>
          ))}
        </div>
      )}
      <div className="pet-play-foot">认识的第 {daysKnown(album, today)} 天 · 只写在这台电脑的浏览器里</div>
    </>
  );
}

function FortuneCard({ bond, onBond, react }: Pick<Props, 'bond' | 'onBond' | 'react'>) {
  const f = useMemo(() => fortuneOf(bond.day), [bond.day]);
  const [first, setFirst] = useState(false);
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    const r = drewFortune(bond);
    if (r.first) {
      onBond(r.bond);
      setFirst(true);
      react('happy');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <>
      <div className="pet-fortune">
        <span className="pet-fortune-grade">{f.grade}</span>
        <p className="pet-fortune-line">{f.line}</p>
        <dl className="pet-fortune-list">
          <dt>宜</dt>
          <dd>{f.good}</dd>
          <dt>幸运页数</dt>
          <dd>{f.pages} 页</dd>
          <dt>专注</dt>
          <dd>{f.minutes} 分钟</dd>
        </dl>
      </div>
      <div className="pet-play-foot">{first ? '抽签送了一份零食 · 明天再来抽新的' : '一天一签，明天再来抽新的'}</div>
    </>
  );
}

function BondCard({ bond, onBond, album, onAlbum }: Pick<Props, 'bond' | 'onBond' | 'album' | 'onAlbum'>) {
  const lv = levelOf(bond.xp);
  const festival = festivalOf();
  return (
    <>
      <div className="pet-bond-head">
        <strong>Lv.{lv.level}</strong>
        <span>{lv.title}</span>
        <span className="pet-bond-xp">{lv.next === null ? '已满级' : `${bond.xp} / ${lv.next}`}</span>
      </div>
      <div className="pet-bond-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(lv.into * 100)} aria-label="到下一级的进度">
        <i style={{ width: `${Math.round(lv.into * 100)}%` }} />
      </div>
      <p className="pet-play-hint">读一页得一份零食，完成当日目标、专注一轮、玩游戏也有。喂零食涨亲密度，每升一级解锁一个头饰，越往后越要慢慢来。</p>
      <div className="pet-charms" role="radiogroup" aria-label="头饰">
        {LEVELS.map((l, k) => {
          const open = charmUnlocked(bond.xp, l.charm);
          return (
            <button
              key={l.charm}
              type="button"
              role="radio"
              aria-checked={bond.charm === l.charm}
              className={`pet-charm-pick${bond.charm === l.charm ? ' is-on' : ''}`}
              disabled={!open}
              title={open ? l.charmName : `Lv.${k + 1} 解锁`}
              onClick={() => onBond({ ...bond, charm: l.charm })}
            >
              <span className="pet-charm-swatch">{l.charm === 'none' ? <span className="pet-charm-none" /> : <Charm id={l.charm} />}</span>
              <span>{open ? l.charmName : `Lv.${k + 1}`}</span>
            </button>
          );
        })}
      </div>
      <label className="pet-dress">
        <input type="checkbox" checked={album.dress} onChange={(e) => onAlbum({ ...album, dress: e.target.checked })} />
        过节时换上节日装扮{festival ? `（现在是${festival.name}）` : ''}
      </label>
    </>
  );
}

export function PetPlay(props: Props) {
  const { mode, style, onClose, onMode } = props;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [mode]);
  // Esc closes it even after focus has left the card (a button got disabled, a click elsewhere)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && t !== document.body && !ref.current?.contains(t)) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      ref={ref}
      className={`pet-tip pet-play pet-follow is-${mode}`}
      role="dialog"
      aria-label={TITLE[mode]}
      tabIndex={-1}
      style={style}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div className="pet-play-head">
        {NOTEBOOK.includes(mode) ? (
          <div className="pet-tabs" role="tablist" aria-label="小页的本子">
            {NOTEBOOK.map((m) => (
              <button key={m} type="button" role="tab" aria-selected={m === mode} onClick={() => onMode(m)}>
                {TITLE[m]}
              </button>
            ))}
          </div>
        ) : (
          <span>{TITLE[mode]}</span>
        )}
        <button type="button" className="pet-play-close" onClick={onClose} aria-label="关闭" title="关闭">
          <Icon name="close" size={12} />
        </button>
      </div>
      {mode === 'rps' && <Rps {...props} />}
      {mode === 'quiz' && <Quiz {...props} />}
      {mode === 'fortune' && <FortuneCard {...props} />}
      {mode === 'pairs' && <Pairs {...props} />}
      {mode === 'rest' && <Rest {...props} />}
      {mode === 'bond' && <BondCard {...props} />}
      {mode === 'marks' && <MarksCard {...props} />}
      {mode === 'diary' && <DiaryCard {...props} />}
    </div>
  );
}
