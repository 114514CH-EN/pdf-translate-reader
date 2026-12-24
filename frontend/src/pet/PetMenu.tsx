/**
 * What opens on a right click: one card with the things done most as tiles, and two pages
 * behind it (playing, and how it behaves).
 */
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { Icon } from '../components/Icon';
import { clock, FOCUS_CHOICES, GOAL_CHOICES, goalOf, summary, type FocusState, type Stats } from './companion';
import { levelOf, type Bond } from './play';
import type { PlayMode } from './PetPlay';
import type { Presence } from './options';
import type { PhysicsSettings } from './physics';


interface Item {
  icon: string;
  label: string;
  title?: string;
  note?: string;
  off?: boolean;
  stay?: boolean;
  run: () => void;
}

export interface PetMenuProps {
  menuRef: RefObject<HTMLDivElement>;
  style: CSSProperties;
  onClose: () => void;
  stats: Stats;
  onGoal: (goal: number) => void;
  onSettings: () => void;
  bond: Bond;
  mood: string;
  marks: string;
  focus: FocusState | null;
  now: number;
  onFocus: (minutes: number) => void;
  onStopFocus: () => void;
  canAsk: boolean;
  hasDoc: boolean;
  asleep: boolean;
  chatOpen: boolean;
  ballOut: boolean;
  aloud: boolean;
  presence: Presence;
  onPresence: (p: Presence) => void;
  tips: boolean;
  onTips: (on: boolean) => void;
  climbs: boolean;
  onClimbs: (on: boolean) => void;
  physics: PhysicsSettings;
  onPhysics: (p: PhysicsSettings) => void;
  onChat: () => void;
  onRead: () => void;
  onPage: () => void;
  onQuizPage: () => void;
  /** cards due today; null: not known yet */
  due: number | null;
  reviewed: number;
  onReview: () => void;
  onFeed: () => void;
  onBall: () => void;
  onPlay: (m: PlayMode) => void;
  onTrick: () => void;
  onSleep: () => void;
  onDress: () => void;
}

export function PetMenu(p: PetMenuProps) {
  const [page, setPage] = useState<'home' | 'play' | 'more'>('home');
  const { menuRef } = p;
  const first = useRef(true);
  useEffect(() => {
    // another page of the card: the keyboard goes on from its first item
    menuRef.current?.querySelector<HTMLButtonElement>(first.current ? '.pet-tile:not(:disabled)' : '.pet-menu-back')?.focus({ preventScroll: true });
    first.current = false;
  }, [page, menuRef]);

  const act = (fn: () => void) => () => {
    p.onClose();
    fn();
  };
  const tiles = (items: Item[], label: string) => (
    <div className="pet-tiles" role="group" aria-label={label}>
      {items.map((it) => (
        <button key={it.label} type="button" role="menuitem" className="pet-tile" disabled={it.off} title={it.title} onClick={it.stay ? it.run : act(it.run)}>
          <Icon name={it.icon} size={19} />
          <span>{it.label}</span>
          {it.note && <i>{it.note}</i>}
        </button>
      ))}
    </div>
  );
  const toggle = (on: boolean, text: string, note: string, set: (on: boolean) => void, off = false) => (
    <button type="button" role="menuitemcheckbox" aria-checked={on} className="pet-switch" disabled={off} onClick={() => set(!on)}>
      <span>
        {text}
        <small>{note}</small>
      </span>
      <i aria-hidden="true" />
    </button>
  );

  const goal = goalOf(p.stats);
  const done = Math.min(1, p.stats.pages.length / goal);
  const R = 15;
  const C = 2 * Math.PI * R;
  const lv = levelOf(p.bond.xp);

  return (
    <div
      ref={menuRef}
      className="pet-menu"
      role="menu"
      aria-label="小页"
      style={p.style}
      onKeyDown={(e) => {
        const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(i + step + items.length) % items.length]?.focus();
      }}
    >
      {page !== 'home' && (
        <button type="button" className="pet-menu-back" onClick={() => setPage('home')}>
          <Icon name="prev" size={14} />
          {page === 'play' ? '玩一会' : '更多'}
        </button>
      )}

      {page === 'home' && (
        <>
          <div className="pet-menu-top">
            <button
              type="button"
              className="pet-goal"
              title={`今天的目标：${goal} 页（点一下换一个：${GOAL_CHOICES.join(' / ')}）`}
              onClick={() => {
                const i = GOAL_CHOICES.indexOf(goal as (typeof GOAL_CHOICES)[number]);
                p.onGoal(GOAL_CHOICES[(i + 1) % GOAL_CHOICES.length]);
              }}
            >
              <svg width="38" height="38" viewBox="0 0 38 38" aria-hidden="true">
                <circle cx="19" cy="19" r={R} className="pet-goal-track" />
                <circle cx="19" cy="19" r={R} className={`pet-goal-arc ${done >= 1 ? 'is-met' : ''}`} strokeDasharray={`${C * done} ${C}`} transform="rotate(-90 19 19)" />
              </svg>
              <span>
                {Math.min(p.stats.pages.length, 999)}
                <small>/{goal}</small>
              </span>
            </button>
            <button type="button" className="pet-menu-bond" title="亲密度：喂零食会涨，升级解锁头饰" onClick={act(() => p.onPlay('bond'))}>
              <span>
                Lv.{lv.level} {lv.title}
              </span>
              <span className="pet-bond-bar" aria-hidden="true">
                <i style={{ width: `${Math.round(lv.into * 100)}%` }} />
              </span>
              <small title="读过的页数（停留几秒才算）、阅读时间、连续阅读的天数——只记在这个浏览器里">
                {summary(p.stats)}
              </small>
            </button>
          </div>
          <button type="button" role="menuitem" className="pet-review-row" onClick={act(p.onReview)} title="术语、公式、划过的句子和答错的题，快忘的时候再看一眼">
            <Icon name="cards" size={17} />
            <span>今日复习</span>
            <b>{p.due ? `${p.due} 张` : p.reviewed ? '做完了' : ''}</b>
          </button>
          {tiles(
            [
              { icon: 'chat', label: p.chatOpen ? '收起对话' : '问一问', title: '打开对话', run: p.onChat },
              { icon: 'speaker', label: p.aloud ? '停止朗读' : '读给我听', title: '用电脑里的语音从这一页读起，不调用 AI', off: !p.hasDoc, run: p.onRead },
              { icon: 'rows', label: '总结本页', off: !p.canAsk, run: p.onPage },
              { icon: 'help', label: '本页自测', off: !p.canAsk, run: p.onQuizPage },
              { icon: 'cookie', label: '喂零食', note: String(p.bond.treats), title: '喂一份零食，涨亲密度（一天最多喂 6 份）', off: p.asleep, run: p.onFeed },
              { icon: 'ball', label: '玩一会', title: '扔球、猜拳、考术语、翻牌、今日签', stay: true, run: () => setPage('play') },
              { icon: 'notebook', label: '它的本子', note: p.marks, title: '书签和日记', run: () => p.onPlay('marks') },
              { icon: 'shirt', label: '换装', run: p.onDress },
            ],
            '小页能做的',
          )}
          <div className="pet-menu-row" role="group" aria-label="专注计时">
            <Icon name="timer" size={15} />
            {p.focus ? (
              <>
                <span className="pet-menu-row-label">
                  {p.focus.phase === 'focus' ? '专注中' : '休息中'} {clock(p.focus.endsAt - p.now)}
                </span>
                <button type="button" role="menuitem" className="pet-menu-chip" onClick={act(p.onStopFocus)}>
                  {p.focus.phase === 'focus' ? '结束专注' : '跳过休息'}
                </button>
              </>
            ) : (
              <>
                <span className="pet-menu-row-label" title="这段时间小页在旁边看书，不走动、不搭话">
                  专注
                </span>
                {FOCUS_CHOICES.map((m) => (
                  <button key={m} type="button" role="menuitem" className="pet-menu-chip" aria-label={`专注 ${m} 分钟`} onClick={act(() => p.onFocus(m))}>
                    {m} 分
                  </button>
                ))}
              </>
            )}
          </div>
          <div className="pet-menu-foot">
            <div className="pet-seg" role="group" aria-label="小页在哪">
              {(
                [
                  ['normal', '自由', '到处走动，会搭话'],
                  ['quiet', '安静', '待着不动，不搭话'],
                  ['hidden', '藏起来', '缩到角落，划词时出来'],
                ] as const
              ).map(([id, text, title]) => (
                <button key={id} type="button" role="menuitemradio" aria-checked={p.presence === id} title={title} onClick={act(() => p.onPresence(id))}>
                  {text}
                </button>
              ))}
            </div>
            <button type="button" className="icon-btn" title="更多" aria-label="更多" onClick={() => setPage('more')}>
              <Icon name="sliders" size={16} />
            </button>
          </div>
        </>
      )}

      {page === 'play' &&
        tiles(
          [
            { icon: 'ball', label: p.ballOut ? '收起球' : '扔球', title: '把球拖起来扔出去，小页会追过去踢回来', run: p.onBall },
            { icon: 'hand', label: '猜拳', run: () => p.onPlay('rps') },
            { icon: 'help', label: '考术语', title: '从这篇文档的术语表里出选择题，不调用 AI', run: () => p.onPlay('quiz') },
            { icon: 'cards', label: '翻牌', title: '把术语和译名配成对，不调用 AI', run: () => p.onPlay('pairs') },
            { icon: 'slip', label: '今日签', run: () => p.onPlay('fortune') },
            { icon: 'eye', label: '歇眼', title: '跟着小页活动一分钟：看远处、眨眼、歪脖子、伸懒腰', run: () => p.onPlay('rest') },
            { icon: 'sparkle', label: '表演一个', off: p.asleep, run: p.onTrick },
            { icon: 'moon', label: p.asleep ? '叫醒它' : '睡一会', run: p.onSleep },
          ],
          '玩一会',
        )}

      {page === 'more' && (
        <div className="pet-switches">
          {toggle(p.climbs, '爬到书页上', '自己找不挡字的地方站；你扔到哪它就站哪', p.onClimbs)}
          {toggle(p.tips, '主动提示', '看到公式、表格或大段文字时问你要不要讲讲', p.onTips)}
          {toggle(p.physics.bounce || p.physics.inertia, '物理效果', '弹跳、惯性、拎起来会晃', (on) => p.onPhysics({ ...p.physics, bounce: on, inertia: on }))}
          {toggle(p.physics.poke, '能被鼠标撞开', '鼠标很快划过它时', (on) => p.onPhysics({ ...p.physics, poke: on }), !p.physics.bounce)}
          <div className="pet-menu-row">
            <span className="pet-menu-row-label">重力</span>
            {(
              [
                ['earth', '地球'],
                ['moon', '月球'],
                ['feather', '羽毛'],
              ] as const
            ).map(([id, text]) => (
              <button
                key={id}
                type="button"
                role="menuitemradio"
                aria-checked={p.physics.gravity === id}
                className="pet-menu-chip"
                disabled={!p.physics.bounce}
                onClick={() => p.onPhysics({ ...p.physics, gravity: id })}
              >
                {text}
              </button>
            ))}
          </div>
          <button type="button" role="menuitem" className="pet-menu-all" onClick={act(p.onSettings)}>
            小页的全部设置
          </button>
          <div className="pet-menu-mood">它现在的心情：{p.mood}</div>
        </div>
      )}
    </div>
  );
}
