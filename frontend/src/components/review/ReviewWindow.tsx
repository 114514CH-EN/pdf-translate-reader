import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { tellPet, useReviewStore } from '../../stores/review';
import { useViewStore } from '../../stores/view';
import type { ReviewCard } from '../../types';
import { Icon } from '../Icon';
import { AllCards } from './AllCards';
import { Back } from './CardFace';
import { Deck, type Tally } from './Deck';
import { FormulaForm } from './FormulaForm';
import './review.css';

const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];

/** The coming week as small piles of cards. */
function Ahead() {
  const ahead = useReviewStore((s) => s.today?.ahead);
  if (!ahead?.some((d) => d.n)) return null;
  const most = Math.max(10, ...ahead.map((d) => d.n)); // one sheet each, up to ten
  return (
    <div className="rv-ahead" role="group" aria-label="接下来七天">
      {ahead.map((d, i) => (
        <div key={d.day}>
          <span className="rv-pile" aria-hidden="true">
            {Array.from({ length: d.n ? Math.max(1, Math.round((d.n / most) * 10)) : 0 }, (_, k) => (
              <i key={k} />
            ))}
          </span>
          <b>{d.n || ''}</b>
          <small>{i === 0 ? '明天' : `周${WEEKDAY[new Date(`${d.day}T12:00`).getDay()]}`}</small>
        </div>
      ))}
    </div>
  );
}

function Today() {
  const today = useReviewStore((s) => s.today);
  const round = useReviewStore((s) => s.round);
  const error = useReviewStore((s) => s.error);
  const refresh = useReviewStore((s) => s.refresh);
  const openAll = useReviewStore((s) => s.openAll);
  const close = useReviewStore((s) => s.close);
  // the round being done: a refresh for the counts must not swap the cards under the reader's hands
  const [cards, setCards] = useState<ReviewCard[] | null>(null);
  const [end, setEnd] = useState<Tally | null>(null);
  const started = useRef(-1);
  useEffect(() => {
    if (started.current === round || !today) return;
    started.current = round;
    setCards(today.cards);
    setEnd(null);
  }, [round, today]);
  const finish = useCallback(
    (t: Tally) => {
      setEnd(t);
      tellPet('done');
      void refresh();
    },
    [refresh],
  );
  const more = async () => {
    await refresh(10);
    const got = useReviewStore.getState().today?.cards ?? [];
    if (!got.length) {
      useViewStore.getState().toast('没有更多可以排进来的了：去读几页，或者划几句', 'info');
      return;
    }
    setCards(got);
    setEnd(null);
  };

  if (error && !today)
    return (
      <div className="rv-note">
        <p>{error}</p>
        <button type="button" className="btn" onClick={() => void useReviewStore.getState().openToday()}>
          重试
        </button>
      </div>
    );
  if (!today || !cards) return <div className="rv-note">正在拿今天的卡片…</div>;
  if (cards.length && !end) return <Deck key={`${round}:${cards[0].id}:${cards.length}`} cards={cards} quiz={false} onEnd={finish} />;

  const n = end ? end.right + end.hard + end.wrong : today.done;
  const nothing = !end && !today.learning && !today.done;
  return (
    <div className="rv-end">
      {nothing ? (
        <>
          <h2>还没有可以复习的卡片</h2>
          <p>复习的内容来自你读过的东西，下面几种会自己排进来：</p>
          <ul>
            <li>文档的术语：在侧栏「术语库」里点「提取术语」，或者自己加</li>
            <li>你划过的句子，尤其是写了笔记的</li>
            <li>「本页自测」里答错的题</li>
            <li>公式卡：选中一个公式，点「做成公式卡」</li>
          </ul>
        </>
      ) : (
        <>
          <h2>{end ? `这一轮 ${n} 张，做完了` : today.done ? '今天的已经做完了' : '今天没有到期的卡片'}</h2>
          <p>
            {end
              ? end.wrong
                ? `一次就记得 ${end.right} 张；忘了的 ${end.wrong} 张明天再见一面。`
                : end.hard
                  ? `记得 ${end.right} 张，有点模糊 ${end.hard} 张。下次会隔得更久。`
                  : '全都记得。下次会隔得更久。'
              : `一共在记 ${today.learning} 张，快忘的时候会再拿出来。`}
            {today.streak > 1 && <span>{` 已经连续 ${today.streak} 天了。`}</span>}
          </p>
          <Ahead />
        </>
      )}
      <div className="rv-end-do">
        {!nothing && (
          <button type="button" className="btn" onClick={() => void more()}>
            再来 10 张
          </button>
        )}
        {!nothing && (
          <button type="button" className="btn" onClick={openAll}>
            看全部卡片
          </button>
        )}
        <button type="button" className="btn btn-primary" autoFocus onClick={close}>
          回去读书
        </button>
      </div>
    </div>
  );
}

function Quiz() {
  const { cards, round, writing, error, page } = useReviewStore();
  const newQuiz = useReviewStore((s) => s.newQuiz);
  const close = useReviewStore((s) => s.close);
  const openSettings = useViewStore((s) => s.openSettings);
  const [end, setEnd] = useState<Tally | null>(null);
  const [lap, setLap] = useState(0);
  useEffect(() => setEnd(null), [round]);
  const finish = useCallback((t: Tally) => {
    setEnd(t);
    tellPet('done');
  }, []);
  if (writing) return <Writing text={`正在读第 ${page} 页，出几道题…`} />;
  if (error) return <Failed error={error} onRetry={() => void newQuiz()} onSettings={() => openSettings('assistant')} />;
  if (!cards.length) return null;
  if (!end) return <Deck key={`${round}:${lap}`} cards={cards} quiz onEnd={finish} />;
  const n = end.right + end.wrong + end.hard;
  return (
    <div className="rv-end">
      <h2>
        {`${n} 道题，答对 ${end.right} 道`}
      </h2>
      <p>
        <span>{end.wrong ? `没答对的 ${end.wrong} 道会排进每日复习，明天再问你。` : '这一页可以放心往后读了。'}</span>
        题目都留在这一页，随时能再做，不用再花钱。
      </p>
      <div className="rv-end-do">
        <button
          type="button"
          className="btn"
          onClick={() => {
            setLap((v) => v + 1);
            setEnd(null);
          }}
        >
          再做一遍
        </button>
        <button type="button" className="btn" title="调用一次阅读助手的模型" onClick={() => void newQuiz()}>
          出几道新的
        </button>
        <button type="button" className="btn btn-primary" autoFocus onClick={close}>
          回去读书
        </button>
      </div>
    </div>
  );
}

function Writing({ text }: { text: string }) {
  return (
    <div className="rv-stage">
      <div className="rv-count">{text}</div>
      <div className="rv-deck" style={{ ['--under' as string]: 0 }}>
        <article className="rv-card is-writing" aria-busy="true">
          {[62, 88, 74, 40].map((w, i) => (
            <span key={i} className="rv-line" style={{ width: `${w}%`, ['--i' as string]: i }} />
          ))}
        </article>
      </div>
    </div>
  );
}

function Failed({ error, onRetry, onSettings }: { error: string; onRetry: () => void; onSettings: () => void }) {
  const setup = error.includes('尚未配置') || error.includes('还没有填写');
  return (
    <div className="rv-end">
      <h2>{setup ? '先配置阅读助手' : '没有写成'}</h2>
      <p>{error}</p>
      <div className="rv-end-do">
        {setup && (
          <button type="button" className="btn btn-primary" onClick={onSettings}>
            去配置
          </button>
        )}
        <button type="button" className="btn" onClick={onRetry}>
          重试
        </button>
      </div>
    </div>
  );
}

function Made() {
  const { cards, writing, error, page } = useReviewStore();
  const putCards = useReviewStore((s) => s.putCards);
  const close = useReviewStore((s) => s.close);
  const openSettings = useViewStore((s) => s.openSettings);
  const [editing, setEditing] = useState<number | null>(null);
  if (writing) return <Writing text={`正在写第 ${page} 页的公式卡…`} />;
  if (error) return <Failed error={error} onRetry={() => void useReviewStore.getState().makeFormula()} onSettings={() => openSettings('assistant')} />;
  if (!cards.length)
    return (
      <div className="rv-end">
        <h2>没有留下卡片</h2>
        <div className="rv-end-do">
          <button type="button" className="btn btn-primary" autoFocus onClick={close}>
            回去读书
          </button>
        </div>
      </div>
    );
  return (
    <>
      <div className="rv-stage">
        <div className="rv-count">{cards.length > 1 ? `做好了 ${cards.length} 张，先对一遍` : '做好了，先对一遍'}</div>
        {cards.map((c) => (
          <div className="rv-deck" key={c.id} style={{ ['--under' as string]: 0 }}>
            <article className="rv-card is-shown">
              {editing === c.id ? (
                <FormulaForm
                  card={c}
                  onCancel={() => setEditing(null)}
                  onSaved={(x) => {
                    putCards(cards.map((y) => (y.id === x.id ? x : y)));
                    setEditing(null);
                  }}
                />
              ) : (
                <>
                  <header className="rv-from">
                    <span>公式</span>
                    <span className="rv-from-do">
                      <button type="button" className="link-btn" onClick={() => setEditing(c.id)}>
                        改内容
                      </button>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() =>
                          void api
                            .deleteCard(c.id)
                            .then(() => putCards(cards.filter((x) => x.id !== c.id)))
                            .catch((e: unknown) => useViewStore.getState().toast(e instanceof Error ? e.message : String(e), 'error'))
                        }
                      >
                        不要这张
                      </button>
                    </span>
                  </header>
                  <div className="rv-content rv-front">
                    <h3 className="rv-word">{c.name}</h3>
                  </div>
                  <div className="rv-content rv-back">
                    <Back card={c} />
                  </div>
                </>
              )}
            </article>
          </div>
        ))}
      </div>
      <footer className="rv-foot">
        <span className="rv-foot-gap" />
        <button type="button" className="rv-go" autoFocus onClick={close}>
          留下
          <small>会排进每日复习</small>
        </button>
        <span className="rv-foot-gap" />
      </footer>
    </>
  );
}

export function ReviewWindow() {
  const view = useReviewStore((s) => s.view);
  const page = useReviewStore((s) => s.page);
  const today = useReviewStore((s) => s.today);
  const close = useReviewStore((s) => s.close);
  const openToday = useReviewStore((s) => s.openToday);
  const openAll = useReviewStore((s) => s.openAll);
  const box = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!view) return;
    back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.documentElement.dataset.review = '1';
    const onKey = (e: KeyboardEvent) => {
      if (useViewStore.getState().settingsOpen) return;
      const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, select');
      if (e.key === 'Escape') {
        if (typing) (e.target as HTMLElement).blur();
        else close();
        e.stopPropagation();
      } else if (e.key === 'Tab') {
        // stay inside the window
        const all = Array.from(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, textarea') ?? []).filter((el) => el.offsetParent);
        if (!all.length) return;
        const i = all.indexOf(document.activeElement as HTMLElement);
        const to = e.shiftKey ? (i <= 0 ? all.length - 1 : i - 1) : i === all.length - 1 ? 0 : i + 1;
        if (i < 0 || to === 0 || (e.shiftKey && i === 0)) {
          e.preventDefault();
          all[to].focus();
        }
      } else if (!typing) e.stopPropagation(); // the arrows and letters of the reader below are not meant
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      delete document.documentElement.dataset.review;
      back.current?.focus?.({ preventScroll: true });
    };
  }, [view, close]);

  if (!view) return null;
  const tabs = view === 'today' || view === 'all';
  return (
    <div className="rv" role="dialog" aria-modal="true" aria-label={tabs ? '复习' : view === 'quiz' ? '本页自测' : '公式卡'} ref={box}>
      <header className="rv-head">
        {tabs ? (
          <div className="rv-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={view === 'today'} onClick={() => view !== 'today' && void openToday()}>
              今天
            </button>
            <button type="button" role="tab" aria-selected={view === 'all'} onClick={openAll}>
              全部卡片
            </button>
          </div>
        ) : (
          <h1>{view === 'quiz' ? `第 ${page} 页自测` : '公式卡'}</h1>
        )}
        {tabs && !!today && today.streak > 1 && <span className="rv-streak">{`连续 ${today.streak} 天`}</span>}
        <button type="button" className="icon-btn rv-close" title="关闭（Esc）" aria-label="关闭" onClick={close}>
          <Icon name="close" size={18} />
        </button>
      </header>
      <div className={`rv-body${view === 'all' ? '' : ' is-round'}`}>
        {view === 'today' && <Today />}
        {view === 'all' && <AllCards />}
        {view === 'quiz' && <Quiz />}
        {view === 'made' && <Made />}
      </div>
    </div>
  );
}
