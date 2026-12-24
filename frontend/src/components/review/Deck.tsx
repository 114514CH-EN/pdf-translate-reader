import { useCallback, useEffect, useRef, useState, type UIEvent } from 'react';
import { api } from '../../api/client';
import { useDocStore } from '../../stores/doc';
import { studyDay, tellPet, useReviewStore } from '../../stores/review';
import { useViewStore } from '../../stores/view';
import type { Grade, ReviewCard } from '../../types';
import { Icon } from '../Icon';
import { InlineMarkdown } from '../Markdown';
import { Back, Front, KIND_NAME } from './CardFace';
import { Line } from './Line';

export interface Tally {
  right: number;
  hard: number;
  wrong: number;
}

interface Turn {
  card: ReviewCard;
  /** missed earlier in this round: shown once more, no longer counted */
  again: boolean;
}
interface Step {
  queue: Turn[];
  tally: Tally;
  log: Promise<number> | null;
}

export const inDays = (n: number) => (n <= 1 ? '明天' : `${n} 天后`);
/** A long card that is scrolled fades out below the header (review.css). */
export const underHead = (e: UIEvent<HTMLElement>) => e.currentTarget.toggleAttribute('data-down', e.currentTarget.scrollTop > 4);
const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.theme === 'eink';

/** A card that is done flies into the compartment of the day it comes back on. False: there is no
 *  box to be seen (a narrow window), or nothing is to move. */
function flyToBox(id: number, day: number): boolean {
  const card = document.querySelector<HTMLElement>('.rv-card');
  const slot = document.querySelector<HTMLElement>(`.rv-box [data-slot="${Math.min(8, day)}"]`);
  const room = card?.closest('.rv');
  if (!card || !slot || !room || !slot.offsetParent || calm()) return false;
  const a = card.getBoundingClientRect();
  const b = slot.getBoundingClientRect();
  const h = Math.min(a.height, 240);
  const ghost = document.createElement('div');
  ghost.className = 'rv-ghost';
  Object.assign(ghost.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${h}px` });
  room.appendChild(ghost);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + 26 - (a.top + h / 2);
  const small = (b.width * 0.8) / a.width;
  const done = () => {
    ghost.remove();
    const s = useReviewStore.getState();
    // (undone while it was in the air: then it is not there any more)
    if (s.landed.some((x) => x.id === id && x.flying)) s.land(id, day, false);
  };
  ghost.animate(
    [
      { transform: 'none' },
      { transform: `translate(${dx * 0.42}px, ${dy * 0.12 - 26}px) rotate(7deg) scale(0.5)`, offset: 0.4 },
      { transform: `translate(${dx}px, ${dy - 74}px) rotate(-4deg) scale(${small * 1.25})`, offset: 0.8 },
      { transform: `translate(${dx}px, ${dy}px) scale(${small})` },
    ],
    { duration: 640, easing: 'cubic-bezier(0.45, 0.05, 0.5, 1)' },
  ).onfinish = done;
  return true;
}

/** Leave the window and stand at the place in the document a card came from. */
export function goToSource(card: ReviewCard) {
  if (!card.doc_id || !card.page_no) return;
  useReviewStore.getState().close();
  const page = card.page_no;
  const id = String(card.doc_id);
  const view = useViewStore.getState();
  view.setHomeOpen(false);
  if (String(useDocStore.getState().activeId) === id) {
    view.jumpPage(page);
    return;
  }
  void useDocStore
    .getState()
    .openDocument(id)
    .then(() => window.setTimeout(() => useViewStore.getState().jumpPage(page), 500));
}

/**
 * A stack of cards. The answer unfolds below the question, which stays where it is. A card
 * that was known leaves the stack; one that was not goes back underneath and comes round again.
 */
export function Deck({ cards, quiz, onEnd }: { cards: ReviewCard[]; quiz: boolean; onEnd: (t: Tally, saved: Promise<unknown> | null) => void }) {
  const [queue, setQueue] = useState<Turn[]>(() => cards.map((card) => ({ card, again: false })));
  const [tally, setTally] = useState<Tally>({ right: 0, hard: 0, wrong: 0 });
  const [shown, setShown] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [leaving, setLeaving] = useState<'' | 'out' | 'under' | 'gone'>('');
  const [steps, setSteps] = useState<Step[]>([]);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const turn = queue[0] as Turn | undefined;
  const card = turn?.card;
  const total = cards.length;
  const left = queue.filter((t) => !t.again).length;
  const choice = card?.kind === 'quiz' && !!card.options?.length;

  const answer = useCallback(
    (g: Grade) => {
      if (!turn || leaving) return;
      const missed = g === 1;
      let log: Promise<number> | null = null;
      let next = tally;
      if (!turn.again) {
        next = { right: tally.right + (g === 3 ? 1 : 0), hard: tally.hard + (g === 2 ? 1 : 0), wrong: tally.wrong + (missed ? 1 : 0) };
        log = api.gradeCard(turn.card.id, g, studyDay()).then((r) => r.log_id);
        log.catch((e: unknown) => useViewStore.getState().toast(`这一张没有记上：${e instanceof Error ? e.message : String(e)}`, 'error'));
        setTally(next);
      }
      if (!choice) tellPet(missed ? 'wrong' : 'right');
      setSteps((s) => [...s.slice(-19), { queue, tally, log }]);
      const rest = queue.slice(1);
      // a question is not asked twice in a row: its answer has just been read
      const after = missed && !(quiz || choice) ? [...rest.slice(0, 5), { card: turn.card, again: true }, ...rest.slice(5)] : rest;
      const go = () => {
        setLeaving('');
        setShown(false);
        setPicked(null);
        setQueue(after);
        if (!after.length) onEnd(next, log);
      };
      const comesAgain = after.length > rest.length;
      // a question answered right at first is kept with its page and does not come back
      const kept = turn.card.kind === 'quiz' && turn.card.state !== 'on' && !missed;
      const day = comesAgain || kept || (quiz && !missed) ? 0 : turn.again || missed ? 1 : (turn.card.next?.[String(g) as '2' | '3'] ?? 0);
      const flies = day > 0 && flyToBox(turn.card.id, day);
      if (day > 0) useReviewStore.getState().land(turn.card.id, day, flies);
      if (calm()) {
        go();
        return;
      }
      setLeaving(flies ? 'gone' : comesAgain ? 'under' : 'out');
      timer.current = window.setTimeout(go, flies ? 70 : 230);
    },
    [turn, leaving, tally, queue, quiz, choice, onEnd],
  );
  const pick = useCallback(
    (k: number) => {
      if (!card || picked !== null || shown) return;
      setPicked(k);
      setShown(true);
      tellPet(k === card.answer ? 'right' : 'wrong');
    },
    [card, picked, shown],
  );
  const reveal = useCallback(() => {
    if (!choice) setShown(true);
  }, [choice]);
  const undo = useCallback(() => {
    const last = steps[steps.length - 1];
    if (!last || leaving) return;
    setSteps((s) => s.slice(0, -1));
    setQueue(last.queue);
    setTally(last.tally);
    setShown(false);
    setPicked(null);
    if (last.queue[0]) useReviewStore.getState().unland(last.queue[0].card.id);
    void last.log?.then((id) => api.undoGrade(id)).catch(() => undefined);
  }, [steps, leaving]);

  const act = useRef({ answer, pick, reveal, undo });
  act.current = { answer, pick, reveal, undo };
  const state = useRef({ shown, choice, picked, card });
  state.current = { shown, choice, picked, card };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select')) return;
      if (useViewStore.getState().settingsOpen) return;
      const s = state.current;
      if (!s.card) return;
      const space = e.key === ' ' || e.key === 'Enter';
      // on another button these two press that button
      if (space && e.target instanceof HTMLElement && e.target.closest('button:not(.rv-go)')) return;
      const n = Number(e.key);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') act.current.undo();
      else if (e.ctrlKey || e.metaKey || e.altKey) return;
      else if (s.choice && !s.shown && n >= 1 && n <= (s.card.options?.length ?? 0)) act.current.pick(n - 1);
      else if (s.choice && s.shown && space) act.current.answer(s.picked === s.card.answer ? 3 : 1);
      else if (!s.shown && space) act.current.reveal();
      else if (s.shown && !s.choice && n >= 1 && n <= 3) act.current.answer(n as Grade);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const from = card?.doc_title ?? null;
  useEffect(() => useReviewStore.getState().show(from), [from]);

  if (!card || !turn) return null;
  const nth = Math.min(total, total - left + (turn.again ? 0 : 1));
  return (
    <>
      <div className="rv-stage" onScroll={underHead}>
        <div className="rv-deck" style={{ ['--under' as string]: Math.min(4, queue.length - 1) }}>
          <Line birds={quiz ? tally.right : total - queue.length} />
          {Array.from({ length: Math.min(4, queue.length - 1) }, (_, i) => (
            <span key={i} className="rv-under" style={{ ['--i' as string]: i + 1 }} aria-hidden="true" />
          ))}
          <article className={`rv-card${leaving ? ` is-${leaving}` : ''}${shown ? ' is-shown' : ''}`} key={`${card.id}:${turn.again}`} aria-label={`${KIND_NAME[card.kind]}卡片`}>
            <header className="rv-from">
              <span className="rv-kind">
                {KIND_NAME[card.kind]}
                <span className="rv-count" aria-live="polite">
                  {turn.again ? '再看一眼刚才忘的' : `第 ${nth} 张，共 ${total} 张`}
                </span>
              </span>
              {card.doc_title && (
                <button type="button" className="rv-source" title={card.page_no ? `翻到原文第 ${card.page_no} 页` : undefined} disabled={!card.page_no} onClick={() => goToSource(card)}>
                  <span className="rv-source-title">{card.doc_title}</span>
                  {card.page_no && <span>{`第 ${card.page_no} 页`}</span>}
                </button>
              )}
            </header>
            <div className="rv-content rv-front">
              <Front card={card} shown={shown} />
              {choice && (
                <div className="rv-options" role="group" aria-label="选项">
                  {card.options!.map((o, k) => (
                    <button
                      key={k}
                      type="button"
                      className={shown && k === card.answer ? 'is-right' : picked === k ? 'is-wrong' : ''}
                      disabled={shown}
                      onClick={() => pick(k)}
                    >
                      <i>{shown && k === card.answer ? <Icon name="check" size={13} /> : picked === k ? <Icon name="close" size={13} /> : k + 1}</i>
                      <span>
                        <InlineMarkdown text={o} />
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="rv-fold" aria-hidden={!shown}>
              <div>
                <div className="rv-content rv-back">{shown && <Back card={card} />}</div>
              </div>
            </div>
          </article>
        </div>
      </div>
      <footer className="rv-foot">
        <button type="button" className="btn btn-sm rv-undo" disabled={!steps.length} title="撤销上一张（Ctrl+Z）" onClick={undo}>
          撤销
        </button>
        {choice ? (
          shown ? (
            <button type="button" className="rv-go" autoFocus onClick={() => answer(picked === card.answer ? 3 : 1)}>
              {queue.length > 1 ? '下一张' : '看结果'}
              <small>{picked === card.answer ? '答对了' : '明天再问你一次'}</small>
            </button>
          ) : (
            <span className="rv-say">选一个</span>
          )
        ) : !shown ? (
          <button type="button" className="rv-go" autoFocus onClick={reveal}>
            看答案
            <small>空格</small>
          </button>
        ) : (
          <div className="rv-grades" role="group" aria-label="记得怎么样">
            {(
              [
                [1, '忘了'],
                [2, '有点模糊'],
                [3, '记得'],
              ] as [Grade, string][]
            )
              .filter(([g]) => !quiz || g !== 2)
              .map(([g, text]) => (
                <button key={g} type="button" className={`g-${g}`} onClick={() => answer(g)}>
                  {quiz ? (g === 1 ? '没答对' : '答对了') : text}
                  <small>
                    {turn.again ? (g === 1 ? '再来一次' : '过') : quiz ? (g === 1 ? '明天再问' : '留在这一页') : card.next ? inDays(card.next[String(g) as '1' | '2' | '3']) : ''}
                  </small>
                </button>
              ))}
          </div>
        )}
        <span className="rv-foot-gap" />
      </footer>
    </>
  );
}
