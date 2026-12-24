import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { needsSetup } from '../../lib/needsSetup';
import { api } from '../../api/client';
import { keepSky, SKIES, skyAt, skyChoice, type Sky, type SkyChoice } from '../../lib/sky';
import { tellPet, useReviewStore } from '../../stores/review';
import { useViewStore } from '../../stores/view';
import type { ReviewCard } from '../../types';
import { Icon } from '../Icon';
import { AllCards } from './AllCards';
import { Back } from './CardFace';
import { Deck, underHead, type Tally } from './Deck';
import { FormulaForm } from './FormulaForm';
import { worldNow } from './worlds';
import './review.css';
import './scene.css';

const BARE: [SkyChoice, string][] = [
  ['auto', '这个主题的背景'],
  ['plain', '不要背景'],
];
const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];

/** One sheet on the line, where the cards were: the end of a round, or a word to the reader. */
function Sheet({ birds = 0, party, className = 'rv-end', children }: { birds?: number; party?: boolean; className?: string; children: ReactNode }) {
  const { Hold } = worldNow();
  useEffect(() => useReviewStore.getState().setPlay(birds, birds, !!party), [birds, party]);
  return (
    <div className="rv-stage" onScroll={underHead}>
      <div className="rv-deck" style={{ ['--under' as string]: 0 }}>
        <Hold />
        <article className={`rv-sheet ${className}`}>{children}</article>
      </div>
    </div>
  );
}

/** The coming week as small piles of cards (where the window has no room for the box). */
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
    (t: Tally, saved: Promise<unknown> | null) => {
      setEnd(t);
      tellPet('done');
      // the last answer has to have arrived before the numbers are asked for
      void Promise.resolve(saved)
        .catch(() => undefined)
        .then(() => refresh());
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
    useReviewStore.getState().again();
  };

  if (error && !today)
    return (
      <Sheet className="rv-note">
        <p>{error}</p>
        <button type="button" className="btn" onClick={() => void useReviewStore.getState().openToday()}>
          重试
        </button>
      </Sheet>
    );
  if (!today || !cards) return <Sheet className="rv-note">正在拿今天的卡片…</Sheet>;
  if (cards.length && !end) return <Deck key={`${round}:${cards[0].id}:${cards.length}`} cards={cards} quiz={false} onEnd={finish} />;

  const n = end ? end.right + end.hard + end.wrong : today.done;
  const nothing = !end && !today.learning && !today.done;
  return (
    <Sheet birds={n} party={!!end}>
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
    </Sheet>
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
    <Sheet birds={end.right} party>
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
    </Sheet>
  );
}

function Writing({ text }: { text: string }) {
  const { Hold } = worldNow();
  return (
    <div className="rv-stage" onScroll={underHead}>
      <div className="rv-deck" style={{ ['--under' as string]: 0 }}>
        <Hold />
        <article className="rv-card is-writing" aria-busy="true">
          <p className="rv-saying">{text}</p>
          {[62, 88, 74, 40].map((w, i) => (
            <span key={i} className="rv-line" style={{ width: `${w}%`, ['--i' as string]: i }} />
          ))}
        </article>
      </div>
    </div>
  );
}

function Failed({ error, onRetry, onSettings }: { error: string; onRetry: () => void; onSettings: () => void }) {
  const setup = needsSetup(error);
  return (
    <Sheet>
      <h2>{setup ? '先设置阅读助手' : '没有写成'}</h2>
      <p>{error}</p>
      <div className="rv-end-do">
        {setup && (
          <button type="button" className="btn btn-primary" onClick={onSettings}>
            去设置
          </button>
        )}
        <button type="button" className="btn" onClick={onRetry}>
          重试
        </button>
      </div>
    </Sheet>
  );
}

function Made() {
  const { cards, writing, error, page } = useReviewStore();
  const putCards = useReviewStore((s) => s.putCards);
  const close = useReviewStore((s) => s.close);
  const openSettings = useViewStore((s) => s.openSettings);
  const [editing, setEditing] = useState<number | null>(null);
  const { Hold } = worldNow();
  if (writing) return <Writing text={`正在写第 ${page} 页的公式卡…`} />;
  if (error) return <Failed error={error} onRetry={() => void useReviewStore.getState().makeFormula()} onSettings={() => openSettings('assistant')} />;
  if (!cards.length)
    return (
      <Sheet>
        <h2>没有留下卡片</h2>
        <div className="rv-end-do">
          <button type="button" className="btn btn-primary" autoFocus onClick={close}>
            回去读书
          </button>
        </div>
      </Sheet>
    );
  return (
    <>
      <div className="rv-stage" onScroll={underHead}>
        {cards.map((c, i) => (
          <div className="rv-deck" key={c.id} style={{ ['--under' as string]: 0 }}>
            {i === 0 && <Hold />}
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
                    <span className="rv-kind">
                      公式
                      {i === 0 && <span className="rv-count">{cards.length > 1 ? `做好了 ${cards.length} 张，先对一遍` : '做好了，先对一遍'}</span>}
                    </span>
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

/** The time, and what it looks like outside at that time. */
function useSky(choice: SkyChoice): { now: Date; sky: Sky } {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 20_000);
    return () => window.clearInterval(t);
  }, []);
  return useMemo(() => ({ now, sky: skyAt(now, choice) }), [now, choice]);
}

/** 背景: the time as it is, one time of day for good, or no view at all. */
function SkyMenu({ choice, hours, night, open, setOpen, onPick }: { choice: SkyChoice; hours: boolean; night: boolean; open: boolean; setOpen: (v: boolean) => void; onPick: (c: SkyChoice) => void }) {
  const box = useRef<HTMLDivElement>(null);
  // (where the hour makes no difference, a chosen one counts as “with a view”)
  const now = hours || choice === 'plain' ? choice : 'auto';
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [open, setOpen]);
  return (
    <div className="rv-sky" ref={box}>
      <button type="button" className="icon-btn" title="背景" aria-label="背景" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={night ? 'moon' : 'sun'} size={18} />
      </button>
      {open && (
        <div className="menu" role="menu">
          {(hours ? SKIES : BARE).map(([k, name]) => (
            <button
              key={k}
              type="button"
              role="menuitemradio"
              aria-checked={now === k}
              className="menu-item"
              onClick={() => {
                onPick(k);
                setOpen(false);
              }}
            >
              <span>{name}</span>
              {now === k && <Icon name="check" size={14} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ReviewWindow() {
  const view = useReviewStore((s) => s.view);
  return view ? <Room /> : null;
}

function Room() {
  const view = useReviewStore((s) => s.view);
  const page = useReviewStore((s) => s.page);
  const today = useReviewStore((s) => s.today);
  const close = useReviewStore((s) => s.close);
  const openToday = useReviewStore((s) => s.openToday);
  const openAll = useReviewStore((s) => s.openAll);
  const landed = useReviewStore((s) => s.landed.length);
  const [choice, setChoice] = useState(skyChoice);
  const [menu, setMenu] = useState(false);
  const menuOpen = useRef(false);
  menuOpen.current = menu;
  const { id, hours, Back, Desk } = worldNow();
  const plain = choice === 'plain';
  const { now, sky } = useSky(choice);
  const night = hours ? sky.hour === 'night' || sky.hour === 'dusk' : document.documentElement.dataset.scheme === 'dark';
  const lit = (today?.done ?? 0) + landed;
  const box = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLElement | null>(null);

  useEffect(() => {
    back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.documentElement.dataset.review = '1';
    const onKey = (e: KeyboardEvent) => {
      if (useViewStore.getState().settingsOpen) return;
      const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, select');
      if (e.key === 'Escape') {
        if (typing) (e.target as HTMLElement).blur();
        else if (menuOpen.current) setMenu(false);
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
  }, [close]);

  const tabs = view === 'today' || view === 'all';
  return (
    <div className="rv" role="dialog" aria-modal="true" aria-label={tabs ? '复习' : view === 'quiz' ? '本页自测' : '公式卡'} ref={box} data-world={id} data-hour={sky.hour} data-season={sky.season} data-plain={plain || undefined}>
      {!plain && (
        <div className="sc" aria-hidden="true">
          <Back now={now} sky={sky} lit={lit} />
        </div>
      )}
      <Desk now={now} sky={sky} lit={lit} />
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
        <SkyMenu
          choice={choice}
          hours={hours}
          night={night}
          open={menu}
          setOpen={setMenu}
          onPick={(c) => {
            keepSky(c);
            setChoice(c);
          }}
        />
        <button type="button" className="icon-btn rv-close" title="关闭（Esc）" aria-label="关闭" onClick={close}>
          <Icon name="close" size={18} />
        </button>
      </header>
      <div className={`rv-body${view === 'all' ? ' is-all' : ''}`}>
        {view === 'today' && <Today />}
        {view === 'all' && <AllCards />}
        {view === 'quiz' && <Quiz />}
        {view === 'made' && <Made />}
      </div>
    </div>
  );
}
