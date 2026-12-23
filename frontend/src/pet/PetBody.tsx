/**
 * 桌宠的身体。两种：
 *   - 附带的小页：一笔一笔画的，每个部位都会动（PageRig）
 *   - 读者自己的图（png / gif / webp / svg 都行）：贴在一张软网格上，会弯、会弹（LiveArt）
 *
 * 浏览器不让读的图（别的网站的）、没有 WebGL、系统要求减少动态效果时，自己的图退回普通的
 * <img>：各动作的图全部常驻在 DOM 里，只切换显示哪一张，换动作时不会闪一下空白。
 */
import { useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import type { PaperTint } from './appearance';
import { LiveArt } from './LiveArt';
import { PageRig, RIG_CONTENT, type BellyLine, type Face, type Hands } from './PageRig';
import { dropPictures, type Content } from './picture';
import type { SoftBody } from './soft';
import { wantsStill } from './useSoft';

export type PetMood = 'idle' | 'walk' | 'think' | 'talk' | 'listen' | 'sleep';

export type PetBadge = 'alert' | 'unread' | null;

const WHOLE: Content = { left: 0, top: 0, right: 1, bottom: 1 };

export function PetBody({
  host,
  size,
  builtin,
  src,
  poseSrc,
  preload = [],
  mood,
  held,
  dropping,
  badge,
  flip,
  heading,
  tint,
  face,
  hands,
  lines,
  leaf,
  onContent,
  bodyRef,
  hatRef,
  worn,
}: {
  /** the element that moves about: the soft body feels its movement */
  host: RefObject<HTMLElement | null>;
  size: number;
  /** 小页 itself, not a picture */
  builtin: boolean;
  /** 主形象地址；没有时显示空槽位 */
  src?: string;
  /** 当前动作单独的图（没有就用主形象） */
  poseSrc?: string;
  /** 其它动作的图：先加载好，切换时不闪 */
  preload?: string[];
  mood: PetMood;
  /** 被拎着，或者在空中 */
  held: boolean;
  dropping: boolean;
  /** alert：需要处理（比如阅读助手还没配置）；unread：有一条没看的回答 */
  badge?: PetBadge;
  /** 水平翻转（往另一边走） */
  flip?: boolean;
  heading: 'left' | 'right';
  tint: PaperTint;
  face: Face;
  hands: Hands;
  lines: BellyLine[];
  leaf: string;
  /** which part of its box it fills: its feet are put on the floor, its hat on its head */
  onContent: (c: Content) => void;
  bodyRef?: MutableRefObject<SoftBody | null>;
  /** what it wears on its head: moved along with the head */
  hatRef?: RefObject<HTMLElement>;
  worn?: 'head' | 'face';
}) {
  // a dead link or a deleted upload falls back to the main picture, then to the empty slot
  const [broken, setBroken] = useState<Set<string>>(() => new Set());
  /** pictures that can only be shown as they are ('*': all of them) */
  const [plain, setPlain] = useState<Set<string>>(() => new Set());
  const [ready, setReady] = useState('');
  useEffect(() => {
    setBroken(new Set());
    setPlain((p) => (p.has('*') ? new Set(['*']) : new Set()));
  }, [src]);
  const [calm, setCalm] = useState(wantsStill);
  useEffect(() => {
    const look = () => setCalm(wantsStill());
    const seen = new MutationObserver(look);
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    mq.addEventListener('change', look);
    return () => {
      seen.disconnect();
      mq.removeEventListener('change', look);
    };
  }, []);

  const ok = (u?: string) => (u && !broken.has(u) ? u : undefined);
  const state = held ? 'drag' : dropping ? 'drop' : mood;
  // a pose with its own picture plays that picture instead of the generic movement
  const pose = held || dropping ? undefined : ok(poseSrc);
  const image = pose ?? (builtin ? undefined : ok(src));
  const all = Array.from(new Set([builtin ? undefined : src, poseSrc, ...preload].filter((u): u is string => !!u && !broken.has(u))));
  const drawn = builtin && !pose;
  const live = !!image && !calm && !plain.has('*') && !plain.has(image);
  const showLive = live && ready !== '';

  const cb = useRef(onContent);
  cb.current = onContent;
  useEffect(() => {
    if (drawn) cb.current(RIG_CONTENT);
    else if (!live) cb.current(WHOLE);
  }, [drawn, live]);
  const kept = all.join('\n');
  useEffect(() => dropPictures(kept.split('\n')), [kept]);

  return (
    <div
      className={['pet-body', `is-${state}`, image || drawn ? '' : 'is-empty', pose ? 'has-pose' : '', showLive || drawn ? 'is-soft' : '', badge === 'unread' ? 'has-unread' : '']
        .filter(Boolean)
        .join(' ')}
    >
      <div className="pet-shadow" aria-hidden="true" />
      <div className="pet-art">
        {drawn ? (
          <PageRig host={host} size={size} tint={tint} mood={mood} face={face} hands={hands} held={held} heading={heading} lines={lines} leaf={leaf} calm={calm} bodyRef={bodyRef} hatRef={hatRef} worn={worn} />
        ) : image ? (
          <>
            {live && (
              <LiveArt
                host={host}
                src={image}
                size={size}
                flip={!!flip}
                mood={mood}
                held={held}
                own={!!pose}
                bodyRef={bodyRef}
                hatRef={hatRef}
                onReady={(u, c) => {
                  setReady(u);
                  cb.current(c);
                }}
                onFail={(u) => {
                  setPlain((p) => new Set(p).add(u));
                  setReady('');
                }}
              />
            )}
            {!showLive &&
              all.map((u) => (
                <img
                  key={u}
                  className={`pet-img ${flip ? 'is-flipped' : ''}`}
                  src={u}
                  alt=""
                  draggable={false}
                  hidden={u !== image}
                  onError={() => setBroken((b) => new Set(b).add(u))}
                />
              ))}
          </>
        ) : (
          <span className="pet-slot" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </span>
        )}
      </div>
      {badge === 'alert' && <span className="pet-alert" aria-hidden="true">!</span>}
      {badge === 'unread' && <span className="pet-unread" aria-hidden="true" />}
      {mood === 'think' && !held && (
        <span className="pet-think" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      )}
      {mood === 'sleep' && !held && (
        <span className="pet-zzz" aria-hidden="true">
          <i>z</i>
          <i>z</i>
          <i>Z</i>
        </span>
      )}
      {mood === 'listen' && !held && <span className="pet-ear" aria-hidden="true">♪</span>}
    </div>
  );
}
