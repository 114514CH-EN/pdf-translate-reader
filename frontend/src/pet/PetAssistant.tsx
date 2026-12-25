/**
 * 桌宠版阅读助手：小页。它趴在窗口下沿，会走动、被拖着甩、被划词叫醒，
 * 用它头顶的对话气泡回答问题。对话能力全部来自 useChatStore —— 和后端
 * /api/documents/{id}/chat 的 SSE 流式没有一行区别，这里只是换了个身体。
 *
 * 它还会：按走路方向转身；很久没动静就睡着，你划词 / 打字时竖起耳朵；
 * 气泡关着时答完了会跳一跳提醒你；右键有菜单；可以设成安静或者藏到角落；
 * 在一页停留一会儿，看到公式 / 表格 / 大段文字时主动问要不要讲讲；
 * 专注时捧着书一起看，会找书签、写日记、带你歇眼睛，过节换装扮。
 *
 * 它住在书页里：能站在页面、插图、表格的上沿，跟着滚动走（usePerch.ts）；选中的文字
 * 可以拖给它；它会把文档读出来，并站到正在读的那一段旁边（useAloud.ts）。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';
import { Icon } from '../components/Icon';
import { InlineMarkdown, Markdown } from '../components/Markdown';
import { useChatStore } from '../stores/chat';
import { useDocStore } from '../stores/doc';
import { useHighlightStore } from '../stores/highlights';
import { useSettingsStore } from '../stores/settings';
import { SCAN_DONE, useScanStore } from '../stores/scan';
import { useTranslationStore } from '../stores/translation';
import { useViewStore } from '../stores/view';
import type { AssistantMode, Block } from '../types';
import {
  BREAK_MIN,
  addFocus,
  addMinute,
  clock,
  dayOf,
  loadFocus,
  loadStats,
  recordPage,
  saveFocus,
  saveStats,
  startBreak,
  startFocus,
  type FocusState,
  type Stats,
} from './companion';
import { drawMark, earned, giveMark, greeting, loadAlbum, logDay, markOf, MARKS, readPage, saveAlbum, type Album } from './album';
import { festivalOf } from './festival';
import { blockEl, edgeOf, findLedges, floorSpots, freeSpot, under, type Edge, type Ledge } from './ledges';
import { CardFan, FestivalArt, LittleBook, MarkArt } from './MarkArt';
import { ACT_MS, MOOD_NAME, moodOf, perform, trick, type ActName, type Mood } from './moods';
import { TINTS, type BellyLine, type Face, type Hands } from './PageRig';
import { PetBody, type PetBadge, type PetMood } from './PetBody';
import { CatchCard, VoiceBar, type Caught } from './PetCards';
import { PetMenu } from './PetMenu';
import type { Content } from './picture';
import type { SoftBody } from './soft';
import { useAloud, type AloudEnd } from './useAloud';
import { usePerch } from './usePerch';
import { LANGUAGE } from './voice';
import { useLibraryStore } from '../stores/library';
import { REVIEW_EVENT, studyDay, useReviewStore, type ReviewNews } from '../stores/review';
import {
  PAGE_URL,
  PET_SIZE_MAX,
  PET_SIZE_MIN,
  POSE_SLOTS,
  loadAppearance,
  looksLikeImageUrl,
  saveAppearance,
  uploadedUrl,
  wearBuiltin,
  wearMine,
  type Appearance,
  type Facing,
  type PaperTint,
  type PoseSlot,
} from './appearance';
import { PET_SUMMON_EVENT } from './mode';
import { CLIMB_KEY, loadPetOptions, PET_CHANGED_EVENT, PET_DRESS_EVENT, PET_SET_EVENT, PRESENCE_KEY, TIPS_KEY, type PetOptions, type Presence } from './options';
import { loadPhysics, PHYSICS_EVENT, savePhysics, step, swing, upright, VelocityTracker, type Body, type PhysicsSettings } from './physics';
import { BALL, PetBall, type BallHandle } from './PetBall';
import { Charm, PetPlay, type PlayMode } from './PetPlay';
import { feed, FULL, gain, KICK, LEVELS, levelOf, loadBond, pick, saveBond, TIRED, today, YUM, type Bond } from './play';
import './pet.css';

/** distance of the pet's feet from the bottom of the window — above the status bar */
const GROUND = 32;
const BUBBLE_MAX_W = 416;
const POS_KEY = 'pdftr.pet.pos';
const NEWS_KEY = 'pdftr.pet.news';
const OFFERED_KEY = 'pdftr.pet.offered';

/** no pointer / key / wheel for this long and the pet dozes off */
const SLEEP_AFTER_MS = 3 * 60 * 1000;
/** how long to stay on a page before the pet offers help with it */
const TIP_DWELL_MS = 8000;
/** at least this long between two offers (grows each time one is turned down) */
const TIP_COOLDOWN_MS = 150 * 1000;
const TIP_SHOW_MS = 16000;
/** on one page this long before it brings up today's cards */
const REVIEW_OFFER_MS = 14000;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

function readStore<T>(key: string, parse: (raw: string) => T | undefined, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw != null) {
      const v = parse(raw);
      if (v !== undefined) return v;
    }
  } catch {
    /* first run, or storage blocked */
  }
  return fallback;
}

function writeStore(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* not remembered */
  }
}

function readRatio(): number {
  return readStore(
    POS_KEY,
    (raw) => {
      const v = JSON.parse(raw) as { ratio?: unknown };
      return typeof v.ratio === 'number' && Number.isFinite(v.ratio) ? clamp(v.ratio, 0, 1) : undefined;
    },
    0.66,
  );
}

/** A stored question looks like "> quote\n\nquestion". */
function splitQuote(content: string): { quote: string; text: string } {
  const m = /^> ([\s\S]*?)\n\n([\s\S]*)$/.exec(content);
  return m ? { quote: m[1], text: m[2] } : { quote: '', text: content };
}

const short = (t: string, n = 18) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

const isSvg = (f: File) => f.type === 'image/svg+xml' || /\.svg$/i.test(f.name);

/** What the pet offers for a page, decided from the blocks already loaded for it. */
const DIZZY = ['晕……', '轻一点嘛', '哎哟！', '转、转起来了……'];
const SHAKEN = ['别、别摇啦……', '晕了晕了', '要吐了……'];
const BUMPED = ['哎呀！', '谁撞我？', '呜哇——'];
const PURR = ['嘿嘿', '好舒服～', '再摸摸', '(*ˊᗜˋ*)'];
/** its perch has been scrolled away */
const SLIPPED = ['哎——', '抓不住了！', '等等我——', '哇啊啊'];
const SEATED = ['这儿视野不错', '站稳了', '我就待这儿啦'];
/** minutes of reading before it suggests a break */
const BREAK_AFTER_MIN = 45;

interface TipOffer {
  text: string;
  ask: string;
  mode: AssistantMode;
}
/** what the little offer over its head leads to: a question to the assistant, or something it does itself */
type Tip = { text: string; page: number } & ({ ask: string; mode: AssistantMode; run?: undefined } | { run: () => void; cards?: boolean });

function offerFor(pageNo: number, blocks: Block[]): TipOffer | null {
  const formulaBlocks = blocks.filter((b) => b.type === 'formula').length;
  const inlineMath = blocks.reduce((n, b) => n + (b.type === 'formula' ? 0 : b.meta?.math?.length ?? 0), 0);
  const tables = blocks.filter((b) => b.type === 'table').length;
  const chars = blocks
    .filter((b) => b.type === 'paragraph' || b.type === 'list' || b.type === 'heading')
    .reduce((n, b) => n + (b.text?.length ?? 0), 0);

  if (formulaBlocks >= 1 || inlineMath >= 4) {
    const n = formulaBlocks || inlineMath;
    return {
      text: formulaBlocks ? `这页有 ${n} 个公式，要我讲讲吗？` : `这页有好几处公式（${n} 处），要我讲讲吗？`,
      ask: `讲讲第 ${pageNo} 页的公式：每个公式在说什么、各个符号是什么意思，以及它在这里怎么用。`,
      mode: 'ask',
    };
  }
  if (tables >= 1) {
    return {
      text: tables > 1 ? `这页有 ${tables} 张表，要我帮你读一下重点吗？` : '这页有张表，要我帮你读一下重点吗？',
      ask: `帮我读一下第 ${pageNo} 页的表格：每一列是什么意思，有哪些值得注意的数字或规律。`,
      mode: 'ask',
    };
  }
  if (chars > 1600) {
    return { text: '这页字挺多的，要我先帮你总结一下吗？', ask: '总结本页', mode: 'page' };
  }
  return null;
}

export function PetAssistant() {
  const docId = useDocStore((s) => s.activeId);
  const manyDocs = useDocStore((s) => s.documents.length > 1);
  const docTitle = useDocStore((s) => s.documents.find((d) => String(d.id) === String(s.activeId))?.title);

  const summaryMd = useChatStore((s) => s.summaryMd);
  const questions = useChatStore((s) => s.questions);
  const notConfigured = useChatStore((s) => s.notConfigured);
  const messages = useChatStore((s) => s.messages);
  const loading = useChatStore((s) => s.loading);
  const streaming = useChatStore((s) => s.streaming);
  const streamingText = useChatStore((s) => s.streamingText);
  const streamingSources = useChatStore((s) => s.streamingSources);
  const streamingReasoning = useChatStore((s) => s.streamingReasoning);
  const loadFor = useChatStore((s) => s.loadFor);
  const send = useChatStore((s) => s.send);
  const regenerate = useChatStore((s) => s.regenerate);
  const stop = useChatStore((s) => s.stopStreaming);
  const clear = useChatStore((s) => s.clearHistory);
  const refreshSummary = useChatStore((s) => s.refreshSummary);

  const currentPage = useViewStore((s) => s.currentPage);
  const requestPageNav = useViewStore((s) => s.requestPageNav);
  const openSettings = useViewStore((s) => s.openSettings);
  const toast = useViewStore((s) => s.toast);
  const copyFromTranslation = useSettingsStore((s) => s.copyAssistantFromTranslation);
  const translates = useSettingsStore((s) => s.settings.api.configured);

  const [pos, setPos] = useState({ x: 0, y: GROUND });
  const posRef = useRef(pos);
  const [placed, setPlaced] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [walking, setWalking] = useState(false);
  /** which way it is heading — the picture is flipped to match */
  const [heading, setHeading] = useState<'left' | 'right'>('left');

  const [open, setOpenState] = useState(false);
  const openRef = useRef(open);
  const [history, setHistory] = useState(false);
  const [picking, setPicking] = useState(false);
  const [appearance, setAppearance] = useState<Appearance>(() => loadAppearance());
  const [urlDraft, setUrlDraft] = useState(() => {
    const a = loadAppearance();
    return a.kind === 'url' ? a.url : '';
  });
  const [uploading, setUploading] = useState(false);
  const [stripping, setStripping] = useState(false);
  const [poseBusy, setPoseBusy] = useState<PoseSlot | null>(null);
  const [input, setInput] = useState('');
  const [composing, setComposing] = useState(false);

  const [presence, setPresenceState] = useState<Presence>(() => loadPetOptions().presence);
  const presenceRef = useRef(presence);
  const [climbs, setClimbsState] = useState(() => loadPetOptions().climbs);
  const climbsRef = useRef(climbs);
  climbsRef.current = climbs;
  const [focus, setFocusState] = useState<FocusState | null>(() => loadFocus());
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const focusPhase = focus?.phase ?? null;
  const [tipsOn, setTipsOnState] = useState(() => loadPetOptions().tips);
  /** null = awake; idle = dozed off by itself (any activity wakes it); manual = told to sleep (wakes when clicked) */
  const [sleep, setSleepState] = useState<null | 'idle' | 'manual'>(null);
  const sleepRef = useRef(sleep);
  const [listening, setListening] = useState(false);
  const [typing, setTyping] = useState(false);
  const [unread, setUnread] = useState(false);
  const [menu, setMenu] = useState(false);
  const [tip, setTip] = useState<Tip | null>(null);
  const [settling, setSettling] = useState(false);
  /** thrown / falling under the physics simulation (see physics.ts) */
  const [flying, setFlying] = useState(false);
  /** the pet's element: while dragged or flying its position is written straight to the DOM */
  const rootRef = useRef<HTMLDivElement>(null);
  /** a short line the pet says by itself (no buttons), gone after a few seconds */
  const [say, setSay] = useState<string | null>(null);
  const sayTimer = useRef(0);
  const speak = useCallback((text: string, ms = 4200) => {
    window.clearTimeout(sayTimer.current);
    setSay(text);
    sayTimer.current = window.setTimeout(() => setSay(null), ms);
  }, []);
  // ---- its notebook (pet/album.ts): bookmarks, the diary, terms answered wrong ----
  const [album, setAlbumState] = useState<Album>(() => {
    const log = loadStats();
    return loadAlbum(Date.now(), [log.lastRead, ...Object.keys(log.week ?? {})]);
  });
  const albumRef = useRef(album);
  const putAlbum = useCallback((next: Album) => {
    if (next === albumRef.current) return;
    albumRef.current = next;
    setAlbumState(next);
    saveAlbum(next);
  }, []);
  /** a bookmark it has just found, held up for a moment */
  const [found, setFound] = useState<{ id: string; n: number } | null>(null);
  const foundTimer = useRef(0);
  const holdUp = useCallback((id: string) => {
    window.clearTimeout(foundTimer.current);
    setFound((f) => ({ id, n: (f?.n ?? 0) + 1 }));
    foundTimer.current = window.setTimeout(() => setFound(null), 4200);
  }, []);
  useEffect(() => () => window.clearTimeout(foundTimer.current), []);
  // ---- its face and its body ----
  /** a passing feeling; without one the face follows the mood */
  const [feeling, setFeeling] = useState<Face | null>(null);
  const feelTimer = useRef(0);
  const feel = useCallback((f: Face, ms = 2400) => {
    window.clearTimeout(feelTimer.current);
    setFeeling(f);
    feelTimer.current = window.setTimeout(() => setFeeling(null), ms);
  }, []);
  const [waving, setWaving] = useState(false);
  const waveTimer = useRef(0);
  const wave = useCallback((ms = 3200) => {
    window.clearTimeout(waveTimer.current);
    setWaving(true);
    waveTimer.current = window.setTimeout(() => setWaving(false), ms);
  }, []);
  useEffect(
    () => () => {
      window.clearTimeout(feelTimer.current);
      window.clearTimeout(waveTimer.current);
    },
    [],
  );
  /** little effects over its head: hearts when stroked, stars when it hits something hard */
  const [fx, setFx] = useState<{ kind: 'hearts' | 'stars' | 'fest'; n: number } | null>(null);
  const fxTimer = useRef(0);
  const burst = useCallback((kind: 'hearts' | 'stars' | 'fest', ms = 1500, face?: Face) => {
    window.clearTimeout(fxTimer.current);
    feel(face ?? (kind === 'stars' ? 'excited' : 'happy'), ms + 900);
    setFx((f) => ({ kind, n: (f?.n ?? 0) + 1 }));
    fxTimer.current = window.setTimeout(() => setFx(null), ms);
  }, [feel]);
  useEffect(() => () => {
    window.clearTimeout(sayTimer.current);
    window.clearTimeout(fxTimer.current);
  }, []);
  const softRef = useRef<SoftBody | null>(null);
  const hatRef = useRef<HTMLSpanElement>(null);
  /** which part of its box it fills: a cut-out often floats in a wide margin */
  const [content, setContent] = useState<Content>({ left: 0, top: 0, right: 1, bottom: 1 });
  /** landing squash: alternates a/b so the animation restarts on every bounce */
  const [landing, setLanding] = useState<'' | 'a' | 'b'>('');
  const [hitSide, setHitSide] = useState<'floor' | 'wall'>('floor');
  const [physics, setPhysicsState] = useState<PhysicsSettings>(() => loadPhysics());
  const physicsRef = useRef(physics);
  physicsRef.current = physics;
  useEffect(() => {
    const on = (e: Event) => setPhysicsState((e as CustomEvent<PhysicsSettings>).detail ?? loadPhysics());
    window.addEventListener(PHYSICS_EVENT, on);
    return () => window.removeEventListener(PHYSICS_EVENT, on);
  }, []);

  const setOpen = useCallback((next: boolean | ((o: boolean) => boolean)) => {
    setOpenState((o) => {
      const v = typeof next === 'function' ? next(o) : next;
      openRef.current = v;
      return v;
    });
  }, []);
  const setSleep = useCallback((v: null | 'idle' | 'manual') => {
    sleepRef.current = v;
    setSleepState(v);
  }, []);

  const size = appearance.size;
  const builtin = appearance.kind === 'builtin';
  // handlers and effects read the current edge length through a ref
  const sizeRef = useRef(size);
  /** how high it stands, from its feet to the top of its head */
  const tall = Math.max(24, size * (content.bottom - content.top));
  const tallRef = useRef(tall);
  tallRef.current = tall;
  useEffect(() => {
    sizeRef.current = size;
  }, [size]);
  const maxX = useCallback(() => Math.max(0, window.innerWidth - sizeRef.current - 14), []);
  const fileRef = useRef<HTMLInputElement>(null);
  const poseFileRef = useRef<HTMLInputElement>(null);
  const poseTarget = useRef<PoseSlot | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const hitRef = useRef<HTMLDivElement>(null);

  /** Keep the ref in step with the state synchronously — pointerup needs the final x. */
  const place = useCallback((next: { x: number; y: number }) => {
    posRef.current = next;
    setPos(next);
  }, []);

  /**
   * Move without a React render: 60 moves a second while dragged or flying would
   * re-render the whole assistant (chat history included) every frame. The state
   * catches up with `place` when the movement ends; renders in between read posRef.
   */
  /** where it stood when the things over it were last rendered */
  const hungAt = useRef({ x: 0, y: GROUND });
  const moveFast = useCallback((next: { x: number; y: number }, angle?: number | null) => {
    posRef.current = next;
    const el = rootRef.current;
    if (!el) return;
    el.style.left = `${next.x}px`;
    el.style.bottom = `${next.y}px`;
    // null: the rotation is someone else's business (the pendulum while dragged)
    if (angle !== null) el.style.transform = angle ? `rotate(${angle.toFixed(1)}deg)` : '';
    // its words and its open card go along; the next render puts them where they belong
    const { x, y } = hungAt.current;
    for (const f of Array.from(document.querySelectorAll<HTMLElement>('.pet-follow'))) f.style.translate = `${(next.x - x).toFixed(1)}px ${(y - next.y).toFixed(1)}px`;
  }, []);
  /** back to normal after a drag or a flight: no rotation, default pivot */
  const resetPose = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    el.style.transition = '';
    el.style.transform = '';
    el.style.transformOrigin = '';
  }, []);

  const throwRef = useRef<(vx: number, vy: number, angle?: number, spin?: number, past?: boolean) => void>(() => undefined);
  const simRef = useRef(0); // requestAnimationFrame id of the running simulation
  const squash = useCallback((power = 0.7) => {
    softRef.current?.knock(power);
    setHitSide('floor');
    rootRef.current?.style.removeProperty('--hit');
    setLanding((l) => (l === 'a' ? 'b' : 'a'));
    window.setTimeout(() => setLanding(''), 320);
  }, []);
  /** showing a term or reading aloud: what it says then must not be talked over */
  const onDuty = useRef(false);
  /** when a scroll last took its perch away */
  const slippedAt = useRef(0);
  // ---- standing on the page (pet/usePerch.ts) ----
  const { perch, perched, leaping, leave, settle, leapOnto, leapDown, stroll } = usePerch({
    posRef,
    sizeRef,
    tallRef,
    simRef,
    place,
    moveFast,
    setHeading,
    setWalking,
    setFlying,
    land: squash,
    fall: () => {
      feel('startled', 1600);
      slippedAt.current = Date.now();
      if (focusRef.current?.phase !== 'focus' && Math.random() < 0.4 && presenceRef.current === 'normal' && !openRef.current && !onDuty.current) speak(pick(SLIPPED), 1500);
      throwRef.current((Math.random() - 0.5) * 160, 60, 0, (Math.random() - 0.5) * 200, true);
    },
    floor: GROUND,
  });

  // growing the pet near the right edge would push it off screen
  const lastSize = useRef(size);
  useEffect(() => {
    if (lastSize.current === size) return;
    lastSize.current = size;
    if (perch.current) return; // it goes on standing where it is
    place({ x: Math.min(posRef.current.x, maxX()), y: GROUND });
  }, [size, maxX, perch, place]);

  const setPresence = useCallback(
    (p: Presence) => {
      presenceRef.current = p;
      setPresenceState(p);
      writeStore(PRESENCE_KEY, p);
      window.dispatchEvent(new Event(PET_CHANGED_EVENT));
      setTip(null);
      // the hidden pet lives in the corner; when it comes out it stands there
      if (p === 'hidden') {
        setOpen(false);
        leave();
        place({ x: maxX(), y: GROUND });
      }
    },
    [leave, maxX, place, setOpen],
  );
  const setTipsOn = (on: boolean) => {
    setTipsOnState(on);
    writeStore(TIPS_KEY, on ? 'on' : 'off');
    window.dispatchEvent(new Event(PET_CHANGED_EVENT));
    if (!on) setTip(null);
  };

  const setClimbs = (on: boolean) => {
    setClimbsState(on);
    writeStore(CLIMB_KEY, on ? 'on' : 'off');
    window.dispatchEvent(new Event(PET_CHANGED_EVENT));
    if (!on && perch.current) leapDown(posRef.current.x);
  };

  const applyAppearance = (next: Appearance) => {
    setAppearance(next);
    saveAppearance(next);
  };

  const applyUrl = () => {
    const url = urlDraft.trim();
    if (!url) return;
    if (!looksLikeImageUrl(url)) {
      toast('这看起来不像图片地址，请填以 .png / .jpg / .gif / .webp / .svg 结尾的直链', 'error');
      return;
    }
    applyAppearance({ ...appearance, kind: 'url', url });
    toast('形象已换成这个网址的图片', 'success');
  };

  const errorDetail = async (res: Response): Promise<string> => {
    const detail = (await res.json().catch(() => null)) as { detail?: string } | null;
    return detail?.detail ?? `HTTP ${res.status}`;
  };

  /** 让服务端把已导入形象的背景去掉（动图逐帧处理，动画保留） */
  const stripStored = async (slot?: PoseSlot): Promise<{ animated: boolean }> => {
    const res = await fetch(`/api/pet/avatar/strip${slot ? `?slot=${slot}` : ''}`, { method: 'POST' });
    if (!res.ok) throw new Error(await errorDetail(res));
    return (await res.json()) as { animated: boolean };
  };

  const putFile = async (file: File, slot?: PoseSlot) => {
    const form = new FormData();
    form.append('file', file);
    const up = await fetch(`/api/pet/avatar${slot ? `?slot=${slot}` : ''}`, { method: 'POST', body: form });
    if (!up.ok) throw new Error(await errorDetail(up));
    // SVG is vector art: there is no background to strip
    return isSvg(file) ? null : stripStored(slot);
  };

  const uploadFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const info = await putFile(file);
      applyAppearance({
        ...appearance,
        kind: 'upload',
        url: uploadedUrl(Date.now()),
        name: file.name || 'avatar.png',
      });
      toast(
        info ? (info.animated ? '形象已更新，背景已去掉（动画保留）' : '形象已更新，背景已去掉') : '形象已更新',
        'success',
      );
    } catch (e) {
      toast(`导入失败：${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setUploading(false);
    }
  };

  const uploadPose = async (slot: PoseSlot, file: File | undefined) => {
    if (!file) return;
    setPoseBusy(slot);
    try {
      await putFile(file, slot);
      applyAppearance({ ...appearance, poses: { ...appearance.poses, [slot]: uploadedUrl(Date.now(), slot) } });
      toast(`「${POSE_SLOTS.find((p) => p.slot === slot)?.label}」的图已导入`, 'success');
    } catch (e) {
      toast(`导入失败：${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setPoseBusy(null);
    }
  };

  const clearPose = async (slot: PoseSlot) => {
    const poses = { ...appearance.poses };
    delete poses[slot];
    applyAppearance({ ...appearance, poses });
    try {
      await fetch(`/api/pet/avatar?slot=${slot}`, { method: 'DELETE' });
    } catch {
      /* replaced by the next import anyway */
    }
  };

  /** 对已经导入的形象再跑一次去背景（阈值不变，方便重试） */
  const stripCurrent = async () => {
    if (appearance.kind !== 'upload') return;
    setStripping(true);
    try {
      const info = await stripStored();
      applyAppearance({ ...appearance, url: uploadedUrl(Date.now()) });
      toast(info.animated ? '背景已去掉，动画保留' : '背景已去掉', 'success');
    } catch (e) {
      toast(`去背景失败：${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setStripping(false);
    }
  };

  /** 小页 and the reader's own pictures: changing over loses neither */
  const wear = (own: boolean) => {
    applyAppearance(own ? wearMine(appearance) : wearBuiltin(appearance));
    feel('happy');
  };
  const [sureDrop, setSureDrop] = useState(false);
  const dropMine = async () => {
    setSureDrop(false);
    const uploaded = (builtin ? appearance.mine?.kind : appearance.kind) === 'upload';
    const { mine: _gone, ...rest } = wearBuiltin(appearance);
    applyAppearance(rest);
    setUrlDraft('');
    if (!uploaded) return;
    try {
      await fetch('/api/pet/avatar', { method: 'DELETE' });
    } catch {
      /* the server copies are gone with the next upload anyway */
    }
  };

  const [vw, setVw] = useState(() => window.innerWidth);
  const [vh, setVh] = useState(() => window.innerHeight);
  const bodyRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ offX: number; offY: number; startX: number; startY: number; lastX: number; moved: boolean } | null>(null);
  const tracker = useRef(new VelocityTracker());
  const stopSim = useCallback(() => {
    if (simRef.current) cancelAnimationFrame(simRef.current);
    simRef.current = 0;
  }, []);
  useEffect(() => stopSim, [stopSim]);

  // ---- where the pet stands ----
  useEffect(() => {
    place({ x: presenceRef.current === 'hidden' ? maxX() : Math.round(readRatio() * maxX()), y: GROUND });
    setPlaced(true);
  }, [place, maxX]);

  useEffect(() => {
    const onResize = () => {
      setVw(window.innerWidth);
      setVh(window.innerHeight);
      setMenu(false);
      if (perch.current) return; // it moves with what it stands on
      const x = presenceRef.current === 'hidden' ? maxX() : Math.min(posRef.current.x, maxX());
      place({ x, y: Math.min(posRef.current.y, window.innerHeight - sizeRef.current - GROUND) });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [place, maxX, perch]);

  const wake = useCallback(() => {
    if (sleepRef.current) setSleep(null);
  }, [setSleep]);

  // ---- drag it around, let go and it falls back to the bottom edge ----
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    haltWalk();
    setMenu(false);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (simRef.current) {
      // caught in mid-air
      stopSim();
      setFlying(false);
      place(posRef.current);
      resetPose();
      setLanding('');
    }
    window.clearTimeout(settleTimer.current);
    tracker.current.reset();
    tracker.current.add(e.clientX, e.clientY);
    const rect = e.currentTarget.getBoundingClientRect();
    dragRef.current = {
      offX: e.clientX - rect.left,
      offY: e.clientY - rect.top,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      moved: false,
    };
    hang.current = { theta: 0, omega: 0, handVx: 0, lastX: e.clientX, lastT: performance.now(), raf: 0, flips: 0, dir: 0, flipT: 0, dizzy: false };
  };

  // ---- while dragged it hangs from the pointer and swings (physics.swing) ----
  const hang = useRef({ theta: 0, omega: 0, handVx: 0, lastX: 0, lastT: 0, raf: 0, flips: 0, dir: 0, flipT: 0, dizzy: false });
  const settleTimer = useRef(0);
  const startSwing = () => {
    const el = rootRef.current;
    const d = dragRef.current;
    if (!el || !d || !(physicsRef.current.bounce || physicsRef.current.inertia)) return;
    el.style.transition = 'none';
    el.style.transformOrigin = `${d.offX}px ${d.offY}px`; // it turns around the point it is held by
    let last = performance.now();
    const frame = (now: number) => {
      const h = hang.current;
      if (!dragRef.current) return;
      let dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      if (now - h.lastT > 60) h.handVx *= 0.6; // the hand stopped: no new samples arrive
      while (dt > 0) {
        const s = Math.min(dt, 1 / 120);
        [h.theta, h.omega] = swing(h.theta, h.omega, h.handVx, s);
        dt -= s;
      }
      el.style.transform = `rotate(${h.theta.toFixed(1)}deg)`;
      h.raf = requestAnimationFrame(frame);
    };
    hang.current.raf = requestAnimationFrame(frame);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY) > 3) {
      d.moved = true;
      leave();
      setDragging(true);
      setWalking(false);
      setTip(null);
      wake();
      if (presenceRef.current === 'hidden') {
        setPresence('normal');
        toast('小页出来了（右键它可以再藏起来）', 'info');
      }
    }
    if (!d.moved) return;
    if (!hang.current.raf) startSwing();
    {
      // how fast the hand moves sideways (drives the swing), and whether it is being shaken
      const h = hang.current;
      const now = performance.now();
      const dtm = Math.max(now - h.lastT, 1);
      const v = ((e.clientX - h.lastX) / dtm) * 1000;
      h.handVx = h.handVx * 0.6 + v * 0.4;
      h.lastX = e.clientX;
      h.lastT = now;
      const dir = Math.abs(v) > 900 ? Math.sign(v) : 0;
      if (dir && dir !== h.dir) {
        if (now - h.flipT > 1300) h.flips = 0;
        h.flips += 1;
        h.flipT = now;
        h.dir = dir;
        if (h.flips >= 6 && !h.dizzy) {
          h.dizzy = true; // shaken hard: it gets dizzy
          burst('stars', 1800, 'dizzy');
          if (!openRef.current) speak(SHAKEN[Math.floor(Math.random() * SHAKEN.length)], 2200);
        }
      }
    }
    tracker.current.add(e.clientX, e.clientY);
    const dx = e.clientX - d.lastX;
    if (Math.abs(dx) > 2) {
      setHeading(dx < 0 ? 'left' : 'right');
      d.lastX = e.clientX;
    }
    const x = clamp(e.clientX - d.offX, 8, maxX());
    const top = clamp(e.clientY - d.offY, 8, window.innerHeight - sizeRef.current - GROUND);
    moveFast({ x, y: window.innerHeight - sizeRef.current - top }, hang.current.raf ? null : undefined);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!d) return;
    cancelAnimationFrame(hang.current.raf);
    hang.current.raf = 0;
    setDragging(false);
    if (!d.moved) {
      wake();
      setTip(null);
      setOpen((o) => !o);
      return;
    }
    const limit = maxX();
    const ph = physicsRef.current;
    place(posRef.current); // the drag moved the element directly: let the state catch up
    if (ph.bounce || ph.inertia) {
      const v = ph.inertia ? tracker.current.velocity() : { vx: 0, vy: 0 };
      const h = hang.current;
      if (Math.abs(h.theta) > 0.5) {
        // from here on it turns around its middle instead of the point it was held by:
        // shift it so that it does not jump on screen when the pivot changes
        const size = sizeRef.current;
        const ox = d.offX - size * 0.5;
        const oy = d.offY - size * 0.55;
        const r = (h.theta * Math.PI) / 180;
        const dx = ox - (ox * Math.cos(r) - oy * Math.sin(r));
        const dy = oy - (ox * Math.sin(r) + oy * Math.cos(r));
        posRef.current = { x: posRef.current.x + dx, y: posRef.current.y - dy };
      }
      // it leaves the hand at the angle it was hanging at, still swinging; a throw adds spin
      throwPet(v.vx, v.vy, h.theta, h.omega + (ph.inertia ? v.vx * 0.22 : 0) + (h.dizzy ? 240 : 0));
      return;
    }
    resetPose();
    writeStore(POS_KEY, JSON.stringify({ ratio: limit > 0 ? posRef.current.x / limit : 0 }));
    if (posRef.current.y > GROUND + 2) {
      const cx = posRef.current.x + sizeRef.current / 2;
      const seen = climbsRef.current ? findLedges(GROUND, tallRef.current / 2).flatMap((l) => ((e) => (e ? [{ l, e }] : []))(edgeOf(l, GROUND, tallRef.current / 2))) : [];
      const to = under(seen, cx, posRef.current.y);
      setDropping(true);
      place({ x: posRef.current.x, y: to ? to.e.y : GROUND });
      window.setTimeout(() => {
        setDropping(false);
        if (to) settle(to.l, (cx - to.e.left) / to.e.width, 'hand');
      }, 520);
    }
  };

  /** let go: gravity, bounces, spin and the speed of the hand (physics.ts) */
  const throwPet = (vx: number, vy: number, angle = 0, spin = 0, past = false) => {
    leave();
    // what it can land on: everything in sight, unless it has just slipped off (`past`)
    const ledges = past || !climbsRef.current ? [] : findLedges(GROUND, tallRef.current / 2);
    let on: Ledge | null = null;
    const el = rootRef.current;
    const body: Body = { x: posRef.current.x, y: posRef.current.y, vx, vy, a: angle, w: Math.max(-900, Math.min(900, spin)), t: 0 };
    if (body.y <= GROUND + 1 && Math.hypot(vx, vy) < 40 && Math.abs(angle) < 2) {
      resetPose();
      place({ x: body.x, y: GROUND });
      savePos();
      return;
    }
    stopSim();
    window.clearTimeout(settleTimer.current);
    if (el) {
      el.style.transition = 'none';
      el.style.transformOrigin = '50% 55%'; // in the air and on the floor it turns around its middle
    }
    setFlying(true);
    let last = performance.now();
    let flip: 'a' | 'b' = 'a';
    let dizzy = false;
    const frame = (now: number) => {
      const edges: { l: Ledge; e: Edge }[] = [];
      for (const l of ledges) {
        const e = edgeOf(l, GROUND, tallRef.current / 2);
        if (e) edges.push({ l, e });
      }
      const world = {
        minX: 8,
        maxX: maxX(),
        ground: GROUND,
        ceiling: Math.max(GROUND, window.innerHeight - sizeRef.current - 8),
        radius: sizeRef.current / 2,
      };
      let dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      let res = { landed: 0, wall: 0, ceiling: 0, done: false };
      // small fixed steps: a fast fall never tunnels through the floor
      while (dt > 0) {
        const h = Math.min(dt, 1 / 120);
        const below = under(edges, body.x + sizeRef.current / 2, body.y);
        world.ground = below ? below.e.y : GROUND;
        on = below?.l ?? null;
        const r = step(body, world, h, physicsRef.current);
        res = { landed: Math.max(res.landed, r.landed), wall: Math.max(res.wall, r.wall), ceiling: Math.max(res.ceiling, r.ceiling), done: r.done };
        dt -= h;
        if (r.done) break;
      }
      if (Math.abs(body.vx) > 60) setHeading(body.vx < 0 ? 'left' : 'right');
      const hit = Math.max(res.landed, res.ceiling);
      if (hit > 200 || res.wall > 260) {
        softRef.current?.knock(Math.min(1, hit / 1500));
        // squash as hard as it hit: flat on the floor, thin against a wall
        flip = flip === 'a' ? 'b' : 'a';
        const power = Math.min(1, Math.max(hit, res.wall) / 1800);
        el?.style.setProperty('--hit', power.toFixed(2));
        setLanding(flip);
        setHitSide(res.wall > hit ? 'wall' : 'floor');
      }
      if ((res.landed > 1500 || res.wall > 1100 || res.ceiling > 1300) && !dizzy) {
        // a really hard landing, a wall at full speed, a bump on the head: seeing stars
        dizzy = true;
        burst('stars', 1800, 'dizzy');
        speak(DIZZY[Math.floor(Math.random() * DIZZY.length)], 2200);
      }
      moveFast({ x: body.x, y: body.y }, body.a % 360);
      if (res.done) {
        simRef.current = 0;
        place({ x: body.x, y: body.y });
        setFlying(false);
        window.setTimeout(() => setLanding(''), 320);
        const e = on && edgeOf(on, GROUND, tallRef.current / 2);
        if (on && e && body.y > GROUND + 2) {
          settle(on, (body.x + sizeRef.current / 2 - e.left) / e.width, 'hand');
          if (!openRef.current && presenceRef.current === 'normal' && Math.random() < 0.5) speak(pick(SEATED), 1900);
        } else savePos();
        // whatever way up it ended, it gets back on its feet (the short way round, with a wobble)
        const rest = upright(body.a);
        if (el && Math.abs(body.a - rest) > 1.5) {
          el.style.transition = 'transform 0.5s cubic-bezier(0.3, 1.6, 0.5, 1)';
          el.style.transform = `rotate(${(body.a % 360) + (rest - body.a)}deg)`;
          settleTimer.current = window.setTimeout(resetPose, 540);
        } else {
          resetPose();
        }
        return;
      }
      simRef.current = requestAnimationFrame(frame);
    };
    simRef.current = requestAnimationFrame(frame);
  };

  throwRef.current = throwPet;

  const savePos = () => {
    const limit = maxX();
    writeStore(POS_KEY, JSON.stringify({ ratio: limit > 0 ? posRef.current.x / limit : 0 }));
  };

  /** where on the bottom edge to go: where it covers no text; `near`: the closest such place */
  const floorX = useCallback(
    (near?: number): number => {
      const limit = maxX();
      const spots = floorSpots(sizeRef.current, tallRef.current, GROUND).filter((s) => s.x <= limit);
      if (near !== undefined) return spots.length ? spots.reduce((a, b) => (Math.abs(b.x - near) - b.w * 12 < Math.abs(a.x - near) - a.w * 12 ? b : a)).x : clamp(near, 14, limit);
      const from = posRef.current.x;
      // not on the spot, unless it is the only good one
      const far = spots.filter((s) => Math.abs(s.x - from) > 70);
      const pool = far.some((s) => s.w > 1) || !spots.some((s) => s.w > 1) ? far : spots;
      if (!pool.length) return 14 + Math.random() * Math.max(0, limit - 14); // text everywhere
      let r = Math.random() * pool.reduce((n, s) => n + s.w ** 2, 0);
      for (const s of pool) {
        r -= s.w ** 2;
        if (r <= 0) return s.x;
      }
      return pool[pool.length - 1].x;
    },
    [maxX],
  );
  const walkTimer = useRef(0);
  /** Interrupted on its way: it stops where it is on the screen, not where it was going. */
  const haltWalk = useCallback(() => {
    if (!walkTimer.current) return;
    window.clearTimeout(walkTimer.current);
    walkTimer.current = 0;
    const el = rootRef.current;
    if (el) {
      const { left } = el.getBoundingClientRect();
      el.style.transition = 'none';
      place({ x: left, y: GROUND });
      moveFast({ x: left, y: GROUND }, null);
      el.style.removeProperty('transition-duration');
      window.setTimeout(() => (el.style.transition = ''), 60);
    }
    setWalking(false);
  }, [moveFast, place]);
  useEffect(() => () => window.clearTimeout(walkTimer.current), []);

  // ---- wandering: along the bottom edge, and up onto the page where it covers no text ----
  const wander = useCallback(() => {
    const from = posRef.current.x;
    // not while someone edits the page, nor right after a scroll has thrown it off
    const nimble =
      climbsRef.current &&
      (physicsRef.current.bounce || physicsRef.current.inertia) &&
      !useViewStore.getState().editMode &&
      Date.now() - slippedAt.current > 90_000;
    const on = perch.current;
    if (on) {
      if (on.by === 'duty') return;
      // where the reader put it, it stays; where it climbed by itself, it gets bored one day
      if (on.by === 'hand' || Math.random() < 0.6) {
        stroll();
        return;
      }
    }
    if (nimble && Math.random() < (on ? 0.5 : 0.38)) {
      const spot = freeSpot(sizeRef.current, tallRef.current, GROUND, posRef.current);
      if (spot) {
        leapOnto(spot.ledge, spot.f, 'self');
        return;
      }
    }
    if (on) {
      leapDown(floorX(from));
      return;
    }
    const to = floorX();
    if (Math.abs(to - from) < 24) return; // it stands well where it is
    // at its own pace: a short way takes a moment, across the window takes a while
    const secs = clamp(Math.abs(to - from) / (sizeRef.current * 1.5), 0.6, 7);
    rootRef.current?.style.setProperty('transition-duration', `${secs}s`);
    setHeading(to < from ? 'left' : 'right');
    setWalking(true);
    place({ x: to, y: GROUND });
    window.clearTimeout(walkTimer.current);
    walkTimer.current = window.setTimeout(() => {
      walkTimer.current = 0;
      rootRef.current?.style.removeProperty('transition-duration');
      setWalking(false);
    }, secs * 1000 + 50);
  }, [floorX, place, perch, stroll, leapOnto, leapDown]);

  const quietFocus = focusPhase === 'focus';
  const [play, setPlay] = useState<PlayMode | null>(null);
  const [ballOut, setBallOut] = useState(false);
  /** text being dragged: it holds out its hands */
  const [offered, setOffered] = useState<Caught | null>(null);
  /** text it has caught */
  const [caught, setCaught] = useState<Caught | null>(null);
  /** showing something on the page: which way it points */
  const [guiding, setGuiding] = useState(false);
  const [aloudOn, setAloudOn] = useState(false);
  const reviewing = useReviewStore((s) => s.view !== null);
  /** the home page lies over the document: nothing is being read, and there is no page to talk about */
  const atHome = useViewStore((s) => s.homeOpen);
  const occupied = !!offered || !!caught || guiding || aloudOn || reviewing;
  const canWander = placed && !open && !dragging && !dropping && !flying && !menu && !tip && presence === 'normal' && !sleep && !quietFocus && !play && !ballOut && !occupied;
  useEffect(() => {
    if (!canWander) {
      haltWalk();
      return;
    }
    let timer = 0;
    const tick = () => {
      if (!document.hidden) wander();
      timer = window.setTimeout(tick, 12000 + Math.random() * 16000);
    };
    timer = window.setTimeout(tick, 7000 + Math.random() * 9000);
    return () => window.clearTimeout(timer);
  }, [canWander, haltWalk, wander]);

  const lastActivity = useRef(Date.now());
  const tipsOnRef = useRef(tipsOn);
  tipsOnRef.current = tipsOn && !reviewing; // (its remarks would lie on the card one is thinking about)

  const pettedAt = useRef(0);
  const cheeredAt = useRef(0);
  const pageAt = useRef(Date.now());
  // ---- a fast swipe of the pointer straight through it knocks it away (设置里「可以被鼠标撞开」) ----
  // Watched on the window: the browser reports a fast pointer about once per frame, so a
  // quick swipe may never produce two events over the pet itself. What counts is whether
  // the path between two reports crossed it.
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const k = knock.current;
      const now = performance.now();
      const dt = now - k.t;
      const px = k.x;
      const py = k.y;
      k.x = e.clientX;
      k.y = e.clientY;
      k.t = now;
      if (e.buttons !== 0 || dt <= 0 || dt > 60 || now < k.cool) return;
      const ph = physicsRef.current;
      if (!ph.poke || !ph.bounce || dragRef.current || simRef.current) return;
      if (presenceRef.current !== 'normal' || openRef.current || sleepRef.current || focusRef.current) return;
      const vx = ((e.clientX - px) / dt) * 1000;
      const vy = ((e.clientY - py) / dt) * 1000;
      if (Math.hypot(vx, vy) < 2100) return;
      const size = sizeRef.current;
      const left = posRef.current.x + size * 0.15;
      const right = posRef.current.x + size * 0.85;
      const top = window.innerHeight - posRef.current.y - size * 0.9;
      const bottom = window.innerHeight - posRef.current.y;
      let through = false;
      for (let i = 0; i <= 8 && !through; i++) {
        const x = px + ((e.clientX - px) * i) / 8;
        const y = py + ((e.clientY - py) * i) / 8;
        through = x >= left && x <= right && y >= top && y <= bottom;
      }
      if (!through) return;
      k.cool = now + 2500;
      stroke.current.cool = now + 2500; // that was not petting
      stroke.current.flips = 0;
      wake();
      throwRef.current(vx * 0.42, Math.max(320, -vy * 0.42 + 260), 0, vx * 0.3);
      if (Math.random() < 0.5) speak(BUMPED[Math.floor(Math.random() * BUMPED.length)], 1800);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, [speak, wake]);

  // ---- the wheel over the pet scrolls what is behind it ----
  // It rides along with the page, so it often ends up under the pointer in the middle of a
  // scroll. The first step is handed on; for the rest of the gesture the pointer goes through it.
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    let timer = 0;
    const back = () => {
      delete el.dataset.through;
      window.removeEventListener('wheel', later, true);
    };
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(back, 260);
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || dragRef.current) return;
      el.dataset.through = '1';
      window.addEventListener('wheel', later, { capture: true, passive: true });
      later();
      const behind = document.elementFromPoint(e.clientX, e.clientY);
      const pane = behind?.closest<HTMLElement>('.pdf-pane, .translation-pane');
      if (!behind || !pane) return;
      const { deltaX, deltaY, deltaMode, clientX, clientY } = e;
      // 翻页 listens to the wheel itself; elsewhere an event made here scrolls nothing
      if (pane.closest('.is-paged')) behind.dispatchEvent(new WheelEvent('wheel', { deltaX, deltaY, deltaMode, clientX, clientY, bubbles: true, cancelable: true }));
      else pane.scrollBy({ left: deltaX, top: deltaMode === 1 ? deltaY * 33 : deltaY });
    };
    el.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      window.clearTimeout(timer);
      back();
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  // ---- stroking: rub the pointer back and forth over it (no button pressed) ----
  const stroke = useRef({ x: 0, dir: 0, flips: 0, t0: 0, cool: 0 });
  const knock = useRef({ x: 0, y: 0, t: 0, cool: 0 });
  const onStroke = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.buttons !== 0 || dragRef.current || simRef.current || presenceRef.current !== 'normal') return;
    const st = stroke.current;
    const now = performance.now();
    if (now < st.cool) return;
    if (now - st.t0 > 1400) {
      st.flips = 0;
      st.dir = 0;
      st.t0 = now;
      st.x = e.clientX;
      return;
    }
    const dx = e.clientX - st.x;
    if (Math.abs(dx) < 6) return;
    const dir = dx > 0 ? 1 : -1;
    if (st.dir && dir !== st.dir) st.flips += 1;
    st.dir = dir;
    st.x = e.clientX;
    if (st.flips >= 3) {
      st.flips = 0;
      st.cool = now + 3500;
      pettedAt.current = Date.now();
      wake();
      burst(festivalOf() && albumRef.current.dress ? 'fest' : 'hearts');
      if (!openRef.current) speak(PURR[Math.floor(Math.random() * PURR.length)], 1800);
    }
  };

  // ---- a translation that finishes: it tells you (when its bubble is closed) ----
  const job = useTranslationStore((st) => st.job);
  const lastJob = useRef<{ id: string; status: string } | null>(null);
  useEffect(() => {
    const prev = lastJob.current;
    lastJob.current = job ? { id: job.id, status: job.status } : null;
    if (!prev || (prev.status !== 'running' && prev.status !== 'pending')) return;
    const finished = !job || job.id !== prev.id || job.status === 'done';
    if (!finished || (job && job.id === prev.id && job.status !== 'done')) return;
    if (presenceRef.current === 'hidden' || openRef.current) return;
    wake();
    squash();
    cheeredAt.current = Date.now();
    if (presenceRef.current === 'normal') speak('翻译好了，可以看啦 ✓');
  }, [job, speak, squash, wake]);

  // ---- a scanned document it has finished reading ----
  const scanning = useScanStore((st) => (st.status?.state === 'running' && !st.status.queued ? st.status : null));
  useEffect(() => {
    const on = (e: Event) => {
      if (presenceRef.current === 'hidden' || openRef.current) return;
      wake();
      squash();
      cheeredAt.current = Date.now();
      const { pages } = (e as CustomEvent<{ pages: number }>).detail;
      if (presenceRef.current === 'normal') speak(pages > 1 ? `${pages} 页扫描页，我都看过啦 ✓` : '这页扫描页，我看过啦 ✓');
    };
    window.addEventListener(SCAN_DONE, on);
    return () => window.removeEventListener(SCAN_DONE, on);
  }, [speak, squash, wake]);

  // ---- a long stretch of reading: suggest a break (part of 主动提示) ----
  const readingSince = useRef(Date.now());
  const inviteRest = useRef<(text: string) => void>(() => undefined);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now - lastActivity.current > 5 * 60_000) {
        readingSince.current = now; // away for a while: that was the break
        return;
      }
      if (now - readingSince.current < BREAK_AFTER_MIN * 60_000) return;
      readingSince.current = now;
      if (!tipsOnRef.current || presenceRef.current !== 'normal' || openRef.current || sleepRef.current) return;
      if (focusRef.current) return; // the focus timer has its own breaks
      inviteRest.current(`已经读了 ${BREAK_AFTER_MIN} 分钟了，跟我歇一分钟眼睛吗？`);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // ---- study companion: a focus timer and a small reading log (pet/companion.ts) ----
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [stats, setStatsState] = useState<Stats>(() => loadStats());
  const statsRef = useRef(stats);
  const setFocus = useCallback((f: FocusState | null) => {
    focusRef.current = f;
    setFocusState(f);
    saveFocus(f);
    setClockNow(Date.now());
  }, []);
  const putStats = useCallback((next: Stats) => {
    statsRef.current = next;
    setStatsState(next);
    saveStats(next);
  }, []);
  // ---- changed in 设置 → 小页 ----
  const fromSettings = useRef((_: Partial<PetOptions>) => {});
  fromSettings.current = (p) => {
    if (p.presence && p.presence !== presence) setPresence(p.presence);
    if (p.tips !== undefined && p.tips !== tipsOn) setTipsOn(p.tips);
    if (p.climbs !== undefined && p.climbs !== climbs) setClimbs(p.climbs);
    if (p.goal) putStats({ ...statsRef.current, goal: p.goal });
  };
  const dressUp = useRef(() => {});
  dressUp.current = () => {
    if (presence === 'hidden') setPresence('normal');
    wake();
    setOpen(true);
    setPicking(true);
  };
  useEffect(() => {
    const onSet = (e: Event) => fromSettings.current((e as CustomEvent<Partial<PetOptions>>).detail);
    const onDress = () => dressUp.current();
    window.addEventListener(PET_SET_EVENT, onSet);
    window.addEventListener(PET_DRESS_EVENT, onDress);
    return () => {
      window.removeEventListener(PET_SET_EVENT, onSet);
      window.removeEventListener(PET_DRESS_EVENT, onDress);
    };
  }, []);
  // ---- treats and the bond (pet/play.ts): reading earns treats, feeding them raises the bond ----
  const [bond, setBondState] = useState<Bond>(() => loadBond());
  const bondRef = useRef(bond);
  const putBond = useCallback((next: Bond) => {
    bondRef.current = next;
    setBondState(next);
    saveBond(next);
  }, []);
  const earn = useCallback((add: { xp?: number; treats?: number }) => putBond(gain(today(bondRef.current), add)), [putBond]);
  const hop = squash;
  const beginFocus = useCallback(
    (minutes: number) => {
      setFocus(startFocus(minutes));
      setTip(null);
      wake();
      speak(`开始专注 ${minutes} 分钟，这段时间我不打扰你`, 3600);
    },
    [setFocus, speak, wake],
  );
  const focusOn = focus !== null;
  useEffect(() => {
    if (!focusOn) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setClockNow(now);
      const f = focusRef.current;
      if (!f || now < f.endsAt) return;
      wake();
      hop();
      if (f.phase === 'focus') {
        putStats(addFocus(statsRef.current, now));
        earn({ treats: 2 });
        const drawn = drawMark(albumRef.current, now);
        putAlbum(logDay(drawn?.album ?? albumRef.current, statsRef.current));
        if (drawn) holdUp(drawn.id);
        setFocus(startBreak(now));
        readingSince.current = now + BREAK_MIN * 60_000; // the break counts as the rest
        cheeredAt.current = now;
        burst('stars');
        speak(
          `专注了 ${f.minutes} 分钟，歇 ${BREAK_MIN} 分钟吧。奖你两份零食${drawn ? `，我看书时还发现了一张「${markOf(drawn.id)?.name}」书签` : ''}`,
          8000,
        );
        window.setTimeout(() => {
          if (focusRef.current?.phase === 'break') inviteRest.current('趁休息，跟我歇一分钟眼睛吗？');
        }, 8400);
      } else {
        setFocus(null);
        speak('休息结束。右键我可以再开一轮专注', 9000);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [focusOn, burst, earn, holdUp, hop, putAlbum, putStats, setFocus, speak, wake]);

  // a page counts as read after a few seconds on it; minutes count while the reader is active
  useEffect(() => {
    if (!docId || atHome) return;
    const timer = window.setTimeout(() => {
      if (document.hidden) return;
      const now = Date.now();
      const doc = useDocStore.getState().documents.find((d) => String(d.id) === String(docId));
      const title = (doc?.title ?? '').replace(/\.pdf$/i, '');
      // 翻页: a spread, or short pages in the e-book, show more than one page at a time
      const { pageCount, alsoShown } = useViewStore.getState();
      let read = readPage(albumRef.current, String(docId), currentPage, pageCount, title, now);
      let r = recordPage(statsRef.current, docId, currentPage, now);
      for (const p of alsoShown) {
        const more = readPage(read.album, String(docId), p, pageCount, title, now);
        read = { album: more.album, finished: read.finished || more.finished };
        const next = recordPage(r.stats, docId, p, now);
        r = { stats: next.stats, goal: r.goal ?? next.goal, milestone: r.milestone ?? next.milestone, streakDay: r.streakDay ?? next.streakDay };
      }
      const pagesRead = r.stats.pages.length - (r.stats.day === statsRef.current.day ? statsRef.current.pages.length : 0);
      if (r.stats !== statsRef.current) {
        putStats(r.stats);
        earn({ treats: Math.max(pagesRead, 1) + (r.goal ? 3 : 0) });
      }
      let next = logDay(read.album, statsRef.current, title);
      const ids = earned(next, {
        streak: statsRef.current.streak,
        hour: new Date(now).getHours(),
        finished: read.finished,
        festival: !!festivalOf(now)?.main,
        quizRight: bondRef.current.quiz.right,
      });
      for (const id of ids) next = giveMark(next, id, now) ?? next;
      const drawn = r.goal ? drawMark(next, now) : null;
      if (drawn) {
        next = drawn.album;
        ids.push(drawn.id);
      }
      putAlbum(next);
      const line = read.finished
        ? `《${short(title)}》读完了！真厉害`
        : r.goal
          ? `今天的 ${r.goal} 页读完了，目标达成！多给三份零食`
          : r.milestone
            ? `今天已经读了 ${r.milestone} 页！`
            : r.streakDay
              ? `连续第 ${r.streakDay} 天来读书了，继续保持`
              : '';
      const names = ids.map((id) => `「${markOf(id)?.name}」`).join('');
      const text = [line, names && `${line ? '还' : ''}捡到了${names}书签`].filter(Boolean).join('，');
      if (!text) return;
      const quiet = focusRef.current?.phase === 'focus'; // nothing jumps about during a focus round
      if (!quiet && (read.finished || r.goal || r.milestone || ids.length)) {
        cheeredAt.current = now;
        wake();
        burst(ids.length ? 'stars' : 'hearts');
        if (read.finished || r.goal || ids.length) hop();
        if (ids.length) holdUp(ids[ids.length - 1]);
      }
      if (presenceRef.current === 'normal' && !quiet && !openRef.current && tipsOnRef.current) speak(text, ids.length ? 6000 : 5000);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [docId, currentPage, burst, earn, holdUp, hop, putAlbum, putStats, speak, wake, atHome]);
  // the first words of the day
  useEffect(() => {
    const hello = () => {
      const now = Date.now();
      const today = dayOf(now);
      if (albumRef.current.hello === today || document.hidden || now - lastActivity.current > 60_000) return;
      if (presenceRef.current !== 'normal' || openRef.current || sleepRef.current || focusRef.current || !tipsOnRef.current) return;
      const fest = festivalOf(now);
      const text = greeting(albumRef.current, now, fest?.main ? fest.hello : undefined);
      putAlbum({ ...albumRef.current, hello: today });
      if (fest && albumRef.current.dress) burst('fest');
      wave();
      speak(text, 6000);
    };
    const first = window.setTimeout(hello, 2600);
    const timer = window.setInterval(hello, 60_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [burst, putAlbum, speak, wave]);
  // once: what it has learnt, or nobody would think of trying
  useEffect(() => {
    if (readStore(NEWS_KEY, (r) => r === '1' || undefined, false)) return;
    let tries = 0;
    const tell = () => {
      tries += 1;
      if (tries > 40) window.clearInterval(timer);
      if (!tipsOnRef.current || presenceRef.current !== 'normal' || openRef.current || sleepRef.current || focusRef.current || document.hidden) return;
      if (!useDocStore.getState().activeId || Date.now() - lastActivity.current > 30_000) return;
      window.clearInterval(timer);
      writeStore(NEWS_KEY, '1');
      wave();
      speak('把我拎到页面或插图上试试，我能站住了。选中的文字也可以拖给我', 9000);
    };
    const timer = window.setInterval(tell, 15_000);
    return () => window.clearInterval(timer);
  }, [speak, wave]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!useDocStore.getState().activeId || document.hidden) return;
      if (Date.now() - lastActivity.current > 90_000) return;
      putStats(addMinute(statsRef.current));
      putAlbum(logDay(albumRef.current, statsRef.current));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [putAlbum, putStats]);

  // ---- moods: now and then it does something on its own (pet/moods.ts) ----
  const [act, setAct] = useState<{ name: ActName; n: number } | null>(null);
  const [emote, setEmote] = useState<{ text: string; n: number } | null>(null);
  const lastAct = useRef<ActName | undefined>(undefined);
  const actTimers = useRef<number[]>([]);
  const currentMood = useCallback(
    (): Mood =>
      moodOf({
        hour: new Date().getHours(),
        idleMs: Date.now() - lastActivity.current,
        pagesToday: statsRef.current.pages.length,
        pettedAgo: Date.now() - pettedAt.current,
        cheeredAgo: Date.now() - cheeredAt.current,
        pageAgo: Date.now() - pageAt.current,
      }),
    [],
  );
  const [moodNow, setMoodNow] = useState<Mood>('calm');
  useEffect(() => {
    const timer = window.setInterval(() => !document.hidden && setMoodNow(currentMood()), 12_000);
    return () => window.clearInterval(timer);
  }, [currentMood]);
  const express = useCallback(
    (asked: boolean) => {
      const mood = currentMood();
      setMoodNow(mood);
      const p = asked ? trick(Math.random, lastAct.current) : perform(mood, Math.random, lastAct.current);
      lastAct.current = p.act;
      for (const t of actTimers.current) window.clearTimeout(t);
      setAct((a) => ({ name: p.act, n: (a?.n ?? 0) + 1 }));
      setEmote((e) => ({ text: p.emote, n: (e?.n ?? 0) + 1 }));
      actTimers.current = [
        window.setTimeout(() => setAct(null), ACT_MS[p.act] + 60),
        window.setTimeout(() => setEmote(null), Math.max(1800, ACT_MS[p.act])),
      ];
      if (p.line && !openRef.current && tipsOnRef.current) speak(p.line, 3600);
    },
    [currentMood, speak],
  );
  useEffect(() => () => actTimers.current.forEach((t) => window.clearTimeout(t)), []);
  /** one movement, nothing said */
  const doAct = useCallback((name: ActName) => {
    for (const t of actTimers.current) window.clearTimeout(t);
    setEmote(null);
    setAct((a) => ({ name, n: (a?.n ?? 0) + 1 }));
    actTimers.current = [window.setTimeout(() => setAct(null), ACT_MS[name] + 60)];
  }, []);

  // ---- playing (pet/play.ts): treats, a ball, and the little game cards ----
  const emoteNow = useCallback((text: string, ms = 1900) => {
    setEmote((e) => ({ text, n: (e?.n ?? 0) + 1 }));
    actTimers.current.push(window.setTimeout(() => setEmote(null), ms));
  }, []);
  const [treatFx, setTreatFx] = useState(0);
  /** a game can raise the level too: the new charm goes on, and a notice says so (the card covers its words) */
  const putPlayBond = useCallback(
    (next: Bond) => {
      const up = levelOf(next.xp).level;
      const was = levelOf(bondRef.current.xp).level;
      putBond(up > was && next.charm === 'none' ? { ...next, charm: LEVELS[up - 1].charm } : next);
      if (up > was) {
        burst('stars');
        toast(`亲密度升到 Lv.${up}「${LEVELS[up - 1].title}」，解锁了头饰「${LEVELS[up - 1].charmName}」`, 'success');
      }
    },
    [burst, putBond, toast],
  );
  // the speech bubble is hidden while the chat is open: say it as a notice instead
  const tell = useCallback(
    (text: string, ms: number, kind: 'info' | 'success' = 'info') => {
      if (openRef.current) toast(text, kind);
      else speak(text, ms);
    },
    [speak, toast],
  );
  const feedPet = useCallback(() => {
    wake();
    const r = feed(bondRef.current);
    if (!r.ok) {
      tell(r.why === 'empty' ? '零食吃完了。读一页就有一份，专注和玩游戏也能赚' : pick(FULL), 4600);
      return;
    }
    const up = r.levelUp;
    // a new level puts its charm on straight away, unless one was already chosen
    putBond(up && r.bond.charm === 'none' ? { ...r.bond, charm: LEVELS[up - 1].charm } : r.bond);
    setTreatFx((n) => n + 1);
    window.setTimeout(() => {
      burst('hearts');
      hop();
      emoteNow(pick(YUM));
    }, 420);
    if (up) {
      window.setTimeout(() => {
        burst('stars');
        tell(`亲密度升到 Lv.${up}「${LEVELS[up - 1].title}」，解锁了头饰「${LEVELS[up - 1].charmName}」`, 7000, 'success');
      }, 1500);
    }
  }, [burst, emoteNow, hop, putBond, tell, wake]);
  const reactPlay = useCallback(
    (how: 'happy' | 'wow' | 'sad') => {
      if (how === 'happy') {
        burst('hearts');
        hop();
      } else if (how === 'wow') burst('stars');
      else emoteNow(pick(['唔…', '哎呀', '(・_・;)']));
    },
    [burst, emoteNow, hop],
  );
  const openPlay = useCallback(
    (m: PlayMode) => {
      wake();
      setOpen(false);
      setTip(null);
      setSay(null);
      setPlay(m);
    },
    [setOpen, wake],
  );

  const closePlay = useCallback(() => setPlay(null), []);
  inviteRest.current = (text) => {
    if (!tipsOnRef.current || presenceRef.current !== 'normal' || openRef.current || sleepRef.current || play) return;
    setTip({ text, page: useViewStore.getState().currentPage, run: () => openPlay('rest') });
  };
  const rested = useCallback(() => {
    readingSince.current = Date.now();
    hop();
    const day = dayOf(Date.now());
    if (albumRef.current.rested === day) return false;
    putAlbum({ ...albumRef.current, rested: day });
    earn({ treats: 1 });
    return true;
  }, [earn, hop, putAlbum]);
  const ballRef = useRef<BallHandle>(null);
  const kicks = useRef(0);
  const chaseTimers = useRef<number[]>([]);
  const canChase = placed && !open && !dragging && !dropping && !flying && !menu && presence === 'normal' && !sleep && !quietFocus && !play && !occupied;
  const canChaseRef = useRef(canChase);
  canChaseRef.current = canChase;
  const stopChase = useCallback(() => {
    for (const t of chaseTimers.current) window.clearTimeout(t);
    chaseTimers.current = [];
    rootRef.current?.style.removeProperty('transition-duration');
  }, []);
  const chase = useCallback(
    (bx: number, byHand: boolean) => {
      stopChase();
      if (byHand) kicks.current = 0;
      if (!canChaseRef.current) return;
      if (kicks.current >= 5) {
        if (kicks.current === 5) speak(pick(TIRED), 3600);
        kicks.current += 1;
        return;
      }
      const go = window.setTimeout(() => {
        if (!canChaseRef.current || !ballRef.current?.resting()) return;
        if (perch.current) {
          const at = clamp(ballRef.current.x() + (posRef.current.x < ballRef.current.x() ? -sizeRef.current - 30 : 40), 8, maxX());
          leapDown(at); // free again when it has landed, and then it goes for the ball
          return;
        }
        const size = sizeRef.current;
        const from = posRef.current.x;
        const centre = bx + BALL / 2;
        const side = from + size / 2 < centre ? -1 : 1; // stop on the side it came from
        const to = clamp(centre - size / 2 + side * size * 0.32, 0, maxX());
        const secs = clamp(Math.abs(to - from) / 300, 0.3, 2.4);
        rootRef.current?.style.setProperty('transition-duration', `${secs}s`);
        setHeading(to < from ? 'left' : 'right');
        setWalking(true);
        place({ x: to, y: GROUND });
        const arrive = window.setTimeout(() => {
          setWalking(false);
          rootRef.current?.style.removeProperty('transition-duration');
          const ball = ballRef.current;
          if (!ball || !ball.resting() || !canChaseRef.current) return;
          // kick it away from itself, unless a wall is right there
          let dir = -side;
          const room = dir > 0 ? window.innerWidth - ball.x() : ball.x();
          if (room < 150) dir = -dir;
          setHeading(dir < 0 ? 'left' : 'right');
          hop();
          ball.kick(dir * (280 + Math.random() * 420), 640 + Math.random() * 420);
          kicks.current += 1;
          if (kicks.current % 2 === 1) emoteNow(pick(KICK), 1400);
        }, secs * 1000 + 90);
        chaseTimers.current.push(arrive);
      }, 420);
      chaseTimers.current.push(go);
    },
    [emoteNow, hop, leapDown, maxX, perch, place, speak, stopChase],
  );
  useEffect(() => stopChase, [stopChase]);
  // free again (menu closed, woke up…) with the ball lying there: go and get it
  useEffect(() => {
    if (!canChase || !ballOut) {
      stopChase();
      setWalking(false);
      return;
    }
    const b = ballRef.current;
    if (b?.resting()) chase(b.x(), false);
  }, [canChase, ballOut, chase, stopChase]);
  const tossBall = useCallback(() => {
    wake();
    kicks.current = 0;
    setBallOut((v) => !v);
  }, [wake]);
  useEffect(() => {
    if (open || sleep) setPlay(null);
  }, [open, sleep]);
  useEffect(() => {
    pageAt.current = Date.now();
  }, [docId, currentPage]);
  const canExpress = placed && !open && !dragging && !dropping && !flying && !menu && !tip && presence === 'normal' && !sleep && !quietFocus && !walking && play !== 'rest' && !occupied;
  const canExpressRef = useRef(canExpress);
  canExpressRef.current = canExpress;
  useEffect(() => {
    if (presence !== 'normal') return;
    let timer = 0;
    const tick = () => {
      if (!document.hidden && canExpressRef.current) express(false);
      timer = window.setTimeout(tick, 38_000 + Math.random() * 42_000);
    };
    timer = window.setTimeout(tick, 20_000 + Math.random() * 20_000);
    return () => window.clearTimeout(timer);
  }, [presence, express]);

  // ---- dozing off when nothing happens, waking on any activity ----
  useEffect(() => {
    let last = 0;
    const onActivity = () => {
      const now = Date.now();
      if (now - last < 500) return;
      last = now;
      lastActivity.current = now;
      if (sleepRef.current === 'idle') setSleep(null);
    };
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;
    for (const ev of events) window.addEventListener(ev, onActivity, { passive: true });
    const timer = window.setInterval(() => {
      if (sleepRef.current || openRef.current || useChatStore.getState().streaming) return;
      if (focusRef.current?.phase === 'focus') return; // it is reading too
      if (Date.now() - lastActivity.current > SLEEP_AFTER_MS) {
        setSleep('idle');
        setTip(null);
      }
    }, 10000);
    return () => {
      for (const ev of events) window.removeEventListener(ev, onActivity);
      window.clearInterval(timer);
    };
  }, [setSleep]);

  // ---- ears up while the reader selects text (outside the bubble) ----
  useEffect(() => {
    const onSel = () => {
      const sel = window.getSelection();
      const text = sel?.toString().trim() ?? '';
      const node = sel?.anchorNode;
      const el = node instanceof Element ? node : node?.parentElement;
      setListening(!!text && !el?.closest('.pet-bubble, .pet-tip, .pet-menu'));
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, []);
  useEffect(() => {
    if (!typing) return;
    const t = window.setTimeout(() => setTyping(false), 1400);
    return () => window.clearTimeout(t);
  }, [typing, input]);

  // ---- summoning: the sidebar button, 划词, a new question ----
  useEffect(() => {
    const onSummon = () => {
      haltWalk();
      setSleep(null);
      setTip(null);
      setOpen(true);
      setWalking(false);
    };
    window.addEventListener(PET_SUMMON_EVENT, onSummon);
    return () => window.removeEventListener(PET_SUMMON_EVENT, onSummon);
  }, [haltWalk, setOpen, setSleep]);

  useEffect(() => {
    if (docId) void loadFor(docId);
    else useChatStore.getState().reset();
  }, [docId, loadFor]);

  useEffect(() => {
    if (streaming) {
      setSleep(null);
      setTip(null);
      setOpen(true);
    }
  }, [streaming, setOpen, setSleep]);

  // an answer that finished while the bubble was closed: badge + hop until it is opened
  const wasStreaming = useRef(streaming);
  useEffect(() => {
    if (wasStreaming.current && !streaming && !openRef.current) {
      const all = useChatStore.getState().messages;
      const last = all[all.length - 1];
      if (last?.role === 'assistant' && !last.error) setUnread(true);
    }
    wasStreaming.current = streaming;
  }, [streaming]);
  useEffect(() => {
    if (open) setUnread(false);
  }, [open]);
  useEffect(() => {
    setUnread(false);
  }, [docId]);

  // no assistant set up yet: say so once, not again with every document (the badge stays)
  const askedSetup = useRef(false);
  useEffect(() => {
    if (!notConfigured || askedSetup.current) return;
    askedSetup.current = true;
    setOpen(true);
  }, [notConfigured, setOpen]);

  useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, streamingText, streaming]);

  // ---- Esc: close the menu, then the 换装 panel, then the bubble ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (useViewStore.getState().settingsOpen) return;
      if (menu) {
        setMenu(false);
        hitRef.current?.focus();
        e.preventDefault();
        return;
      }
      if (tip) {
        setTip(null);
        e.preventDefault();
        return;
      }
      if (!openRef.current) return;
      // Esc in another field (the search box) belongs to that field
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t?.closest('input, textarea, select, [contenteditable="true"]') && !t.closest('.pet-bubble')) return;
      e.preventDefault();
      if (picking) setPicking(false);
      else setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu, tip, picking, setOpen]);

  // ---- right-click menu ----
  const openMenu = () => {
    setTip(null);
    setMoodNow(currentMood());
    setMenu(true);
  };
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    const onScroll = () => setMenu(false);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('wheel', onScroll, { passive: true });
    window.addEventListener('blur', onScroll);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('wheel', onScroll);
      window.removeEventListener('blur', onScroll);
    };
  }, [menu]);

  // ---- offering help with the page the reader stopped on ----
  const tipped = useRef(new Set<string>());
  const lastTipAt = useRef(0);
  const turnedDown = useRef(0);
  useEffect(() => {
    setTip((t) => (t && (atHome || t.page !== currentPage) ? null : t));
    if (!docId || atHome || !tipsOn || reviewing || presence !== 'normal' || focusPhase === 'focus') return;
    const key = `${docId}:${currentPage}`;
    if (tipped.current.has(key)) return;
    const timer = window.setTimeout(() => {
      const chat = useChatStore.getState();
      if (openRef.current || chat.streaming || chat.notConfigured || sleepRef.current || document.hidden) return;
      if (Date.now() - lastTipAt.current < TIP_COOLDOWN_MS * (1 + turnedDown.current)) return;
      const page = useTranslationStore.getState().pages[currentPage];
      if (!page?.loaded) return;
      tipped.current.add(key);
      const offer = offerFor(currentPage, page.blocks);
      if (!offer) return;
      lastTipAt.current = Date.now();
      setTip({ ...offer, page: currentPage });
    }, TIP_DWELL_MS);
    return () => window.clearTimeout(timer);
  }, [docId, currentPage, atHome, tipsOn, reviewing, presence, focusPhase]);
  useEffect(() => {
    if (!tip) return;
    setSay(null); // an offer comes before whatever it was just chatting about
    const t = window.setTimeout(() => setTip(null), TIP_SHOW_MS);
    return () => window.clearTimeout(t);
  }, [tip]);

  const acceptTip = () => {
    if (!tip) return;
    setTip(null);
    if (tip.run) {
      tip.run();
      return;
    }
    turnedDown.current = 0;
    const { ask, mode, page } = tip;
    setOpen(true);
    void send(ask, page, { mode });
  };
  const declineTip = () => {
    if (!tip?.run) turnedDown.current = Math.min(turnedDown.current + 1, 4);
    setTip(null);
  };

  // ---- 复习 (stores/review.ts): it stands on the cards and watches; once a day it asks whether you will ----
  const reviewToday = useReviewStore((s) => s.today);
  const watchTimer = useRef(0);
  const onReview = useRef<(what: ReviewNews) => void>(() => undefined);
  onReview.current = (what) => {
    const free = presenceRef.current === 'normal';
    if (what === 'open') {
      setOpen(false);
      setPlay(null);
      setTip(null);
      setMenu(false);
      setSay(null);
      voice.stop();
      if (!free) return;
      wake();
      onDuty.current = true;
    } else if (what === 'close') {
      window.clearTimeout(watchTimer.current);
      onDuty.current = false;
      if (perch.current?.by === 'duty') leapDown(floorX(posRef.current.x));
    } else if (!free) return;
    else if (what === 'right') {
      if (Math.random() < 0.4) emoteNow(pick(['嗯！', '对！', '✓', '记住了']));
    } else if (what === 'wrong') emoteNow(pick(['再看一眼', '没事', '唔…']));
    else {
      // the stack is about to be put away: down to the floor first, and then it is pleased
      const cheer = () => {
        burst('stars');
        hop();
        const day = studyDay();
        if (albumRef.current.reviewed !== day) {
          putAlbum({ ...albumRef.current, reviewed: day });
          earn({ treats: 1 });
          speak('做完啦！奖励一份零食', 4200);
        } else speak(pick(['又一轮，厉害', '今天很用功嘛']), 3200);
      };
      if (perch.current?.by === 'duty') leapDown(floorX(posRef.current.x), cheer);
      else cheer();
    }
  };
  useEffect(() => {
    const on = (e: Event) => onReview.current((e as CustomEvent<ReviewNews>).detail);
    window.addEventListener(REVIEW_EVENT, on);
    return () => {
      window.removeEventListener(REVIEW_EVENT, on);
      window.clearTimeout(watchTimer.current);
    };
  }, []);
  // onto the stack of cards, and again when another stack is put there
  const round = useReviewStore((s) => `${s.view}:${s.round}:${s.writing}`);
  useEffect(() => {
    if (!reviewing || presenceRef.current !== 'normal') return;
    let tries = 0;
    // the list of all cards: nothing to stand on, but not in front of the things on the sill either
    const stepAside = () => {
      // (still falling off the cards: where it comes down is not known yet)
      if (rootRef.current?.classList.contains('is-flying') && tries < 40) {
        tries += 1;
        watchTimer.current = window.setTimeout(stepAside, 200);
        return;
      }
      const from = posRef.current.x;
      const to = floorX(from);
      if (perch.current || dragRef.current || Math.abs(to - from) < 24) return;
      const secs = clamp(Math.abs(to - from) / 260, 0.4, 2.6);
      rootRef.current?.style.setProperty('transition-duration', `${secs}s`);
      setHeading(to < from ? 'left' : 'right');
      setWalking(true);
      place({ x: to, y: GROUND });
      watchTimer.current = window.setTimeout(() => {
        setWalking(false);
        rootRef.current?.style.removeProperty('transition-duration');
      }, secs * 1000);
    };
    const go = () => {
      tries += 1;
      const el = document.querySelector<HTMLElement>('.rv-deck');
      if (!el) {
        if (tries < 14) watchTimer.current = window.setTimeout(go, 150);
        else stepAside();
        return;
      }
      if (!climbsRef.current || dragRef.current || !(physicsRef.current.bounce || physicsRef.current.inertia)) return;
      // (another stack may be hung up in its place while the pet is on it, or on its way)
      const ledge: Ledge = {
        get el() {
          return el.isConnected ? el : (document.querySelector<HTMLElement>('.rv-deck') ?? el);
        },
        kind: 'card',
        fx0: 0,
        fx1: 1,
        fy: 0,
      };
      const e = edgeOf(ledge, GROUND, tallRef.current * 0.7);
      if (e) leapOnto(ledge, (e.x1 - sizeRef.current * 0.6 - e.left) / e.width, 'duty', () => setHeading('left'));
    };
    window.clearTimeout(watchTimer.current);
    watchTimer.current = window.setTimeout(go, 260);
    return () => {
      window.clearTimeout(watchTimer.current);
      setWalking(false);
    };
  }, [reviewing, round, leapOnto, floorX, perch, place]);
  const askedToday = useRef(readStore(OFFERED_KEY, (r) => r, ''));
  const dueNow = reviewToday?.cards.length ?? 0;
  useEffect(() => {
    if (!dueNow || reviewing || !tipsOn || presence !== 'normal' || focusPhase === 'focus') return;
    if (askedToday.current === studyDay() || albumRef.current.reviewed === studyDay()) return;
    // after hello, once the reader has settled down
    const timer = window.setTimeout(() => {
      if (openRef.current || sleepRef.current || document.hidden || onDuty.current || useChatStore.getState().streaming) return;
      askedToday.current = studyDay();
      writeStore(OFFERED_KEY, askedToday.current);
      lastTipAt.current = Date.now();
      setTip({
        text: `今天有 ${dueNow} 张卡片，${Math.max(1, Math.round((dueNow * 12) / 60))} 分钟左右。现在过一遍？`,
        page: useViewStore.getState().currentPage,
        cards: true,
        run: () => void useReviewStore.getState().openToday(),
      });
    }, REVIEW_OFFER_MS);
    return () => window.clearTimeout(timer);
  }, [dueNow, reviewing, tipsOn, presence, focusPhase, currentPage]);
  // terms an older version kept in the browser only: handed over to the review, once
  useEffect(() => {
    const words = Object.keys(albumRef.current.wrong);
    if (!words.length) return;
    api
      .termsAnswered(null, words.map((src) => ({ src, right: false })), studyDay())
      .then(() => putAlbum({ ...albumRef.current, wrong: {} }))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- showing something on the page: it goes there itself, the block lights up ----
  const guideTimer = useRef(0);
  /** Stand by a block of text. In the other pane when both are open: it must not stand on what is being read. */
  const readingNow = useRef(false);
  const standBy = useCallback(
    (id: string, pane: 'src' | 'tgt', by: 'show' | 'read'): boolean => {
      if (presenceRef.current !== 'normal' || !climbsRef.current || dragRef.current) return false;
      if (!(physicsRef.current.bounce || physicsRef.current.inertia)) return false;
      const el = blockEl(id, by === 'read' ? (pane === 'src' ? 'tgt' : 'src') : pane);
      if (!el) return false;
      const ledge: Ledge = { el, kind: 'text', fx0: 0, fx1: 1, fy: 0 };
      const e = edgeOf(ledge, GROUND, tallRef.current / 2);
      if (!e) return false;
      const cx = Math.max(e.x0 + sizeRef.current * 0.3, e.x1 - sizeRef.current * 0.42);
      leapOnto(ledge, (cx - e.left) / e.width, 'duty', () => {
        setHeading('left');
        // the reading ended while it was in the air: nothing to stand by any more
        if (by === 'read' && !readingNow.current) window.setTimeout(() => leapDown(floorX(posRef.current.x)), 80);
      });
      return true;
    },
    [floorX, leapDown, leapOnto],
  );
  /** Where a term stands in the document: go there, and say what it is. */
  const showTerm = useCallback(
    async (src: string, tgt: string) => {
      if (!docId) return;
      setPlay(null);
      setTip(null);
      wake();
      try {
        const { results } = await api.search(docId, src);
        const hit = results.find((h) => h.field === 'src' && h.type === 'paragraph') ?? results[0];
        if (!hit) {
          speak(`正文里没找到「${src}」，它可能只在术语表里`, 4600);
          return;
        }
        setGuiding(true);
        onDuty.current = true;
        const { jumpPage, flashBlock, panes } = useViewStore.getState();
        const pane = panes === 'both' ? hit.field : panes;
        jumpPage(hit.page_no, Math.max(0, hit.y - 0.3));
        window.clearTimeout(guideTimer.current);
        let tries = 0;
        const go = () => {
          tries += 1;
          const el = blockEl(String(hit.block_id), pane);
          if (!el && tries < 16) {
            guideTimer.current = window.setTimeout(go, 160);
            return;
          }
          flashBlock(String(hit.block_id));
          standBy(String(hit.block_id), pane, 'show');
          speak(`看，「${src}」在这儿，译作「${tgt}」`, 7000);
          guideTimer.current = window.setTimeout(() => {
            setGuiding(false);
            if (perch.current?.by === 'duty') leapDown(floorX(posRef.current.x));
          }, 9000);
        };
        guideTimer.current = window.setTimeout(go, 620);
      } catch {
        setGuiding(false);
        speak('没查到，过一会儿再试', 3000);
      }
    },
    [docId, floorX, leapDown, perch, speak, standBy, wake],
  );
  useEffect(() => () => window.clearTimeout(guideTimer.current), []);
  // a place found in another handout (components/library): it goes there first and waits beside it
  const onShow = useRef<(at: { block: string; pane: 'src' | 'tgt' }) => void>(() => undefined);
  onShow.current = ({ block, pane }) => {
    if (presenceRef.current !== 'normal' || dragRef.current || openRef.current) return;
    wake();
    setTip(null);
    window.clearTimeout(guideTimer.current);
    guideTimer.current = window.setTimeout(() => {
      const { panes } = useViewStore.getState();
      if (!standBy(block, panes === 'both' ? pane : panes, 'show')) return;
      setGuiding(true);
      onDuty.current = true;
      speak(pick(['在这儿！', '找到啦，就是这段', '看这里']), 3200);
      guideTimer.current = window.setTimeout(() => {
        setGuiding(false);
        if (perch.current?.by === 'duty') leapDown(floorX(posRef.current.x));
      }, 6000);
    }, 350);
  };
  useEffect(() => {
    const on = (e: Event) => onShow.current((e as CustomEvent<{ block: string; pane: 'src' | 'tgt' }>).detail);
    window.addEventListener('pdftr:show-block', on);
    return () => window.removeEventListener('pdftr:show-block', on);
  }, []);

  // ---- reading aloud (pet/useAloud.ts) ----
  const [voiceSetup, setVoiceSetup] = useState(false);
  const standTimer = useRef(0);
  const onAloudEnd = (e: AloudEnd) => {
    window.clearTimeout(standTimer.current);
    readingNow.current = false;
    if (perch.current?.by === 'duty') leapDown(floorX(posRef.current.x));
    if (e.why === 'done') {
      feel('happy');
      speak('读完啦', 2600);
    } else if (e.why === 'error') speak('这个声音出了点问题，换一个试试', 4600);
    else if (e.why === 'empty') speak(e.which === 'tgt' ? '这一页还没有译文，先翻译，或者让我读原文' : '这一页没有我能读的文字', 5200);
    else if (e.why === 'no-voice') {
      const name = LANGUAGE[e.lang] ?? '这种语言';
      const last = lastAloud.current;
      if (e.online)
        setTip({
          text: `电脑里没有装${name}语音。用浏览器的在线语音读吗？读的文字会发给浏览器厂商。`,
          page: useViewStore.getState().currentPage,
          run: () => {
            voice.setPrefs({ ...voice.prefs, online: true });
            last?.();
          },
        });
      else speak(`电脑里没有装${name}语音，可以在系统设置的「语音」里添加`, 7000);
    }
  };
  const voice = useAloud(docId ? String(docId) : null, {
    end: onAloudEnd,
    passage: (p, which) => {
      if (!p.id) return;
      readingNow.current = true;
      const id = p.id;
      const { panes, paged, mode, editMode } = useViewStore.getState();
      const pane = panes === 'both' ? which : panes;
      window.clearTimeout(standTimer.current);
      let tries = 0;
      const follow = () => {
        tries += 1;
        const el = blockEl(id, pane);
        const box = el?.closest<HTMLElement>('.pdf-pane, .translation-pane');
        const turned = paged && !editMode;
        if (turned && mode !== 'page') useViewStore.getState().flashBlock(id); // the e-book turns to it
        if (!el || !box) {
          if (tries === 1) useViewStore.getState().requestPageNav(p.page);
          if (tries < 12) standTimer.current = window.setTimeout(follow, 200);
          return;
        }
        const r = el.getBoundingClientRect();
        const b = box.getBoundingClientRect();
        if (turned) {
          if (mode === 'page' && (r.bottom < b.top || r.top > b.bottom)) useViewStore.getState().requestPageNav(p.page);
        } else if (r.top < b.top + tallRef.current * 0.9 || r.bottom > b.bottom - 60) {
          // a third of the way down: what comes next can be seen too
          box.scrollBy({ top: r.top - b.top - Math.min(b.height * 0.3, Math.max(90, b.height - r.height - 70)), behavior: 'smooth' });
        }
        standTimer.current = window.setTimeout(() => standBy(id, pane, 'read'), 520);
      };
      follow();
    },
  });
  useEffect(() => () => window.clearTimeout(standTimer.current), []);
  const lastAloud = useRef<(() => void) | null>(null);
  const { aloud } = voice;
  useEffect(() => {
    setAloudOn(!!aloud);
    onDuty.current = !!aloud;
  }, [aloud]);
  useEffect(() => {
    if (!guiding && !aloudOn && !reviewing) onDuty.current = false;
  }, [guiding, aloudOn, reviewing]);
  const startAloud = () => {
    if (aloud) {
      voice.stop();
      return;
    }
    if (!docId) return;
    wake();
    setOpen(false);
    setTip(null);
    lastAloud.current = () => void voice.readFrom(String(docId), useViewStore.getState().currentPage);
    lastAloud.current();
  };

  // ---- text handed over: select some, drag it here ----
  useEffect(() => {
    const onStart = (e: DragEvent) => {
      const sel = window.getSelection();
      const text = sel && !sel.isCollapsed ? sel.toString().replace(/\s+/g, ' ').trim() : '';
      const node = sel?.anchorNode;
      const el = node instanceof Element ? node : node?.parentElement;
      if (!text || !el?.closest('.pdf-pane, .translation-pane') || !(e.target instanceof Node)) return;
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
      const page = Number(el.closest<HTMLElement>('[data-page-no]')?.dataset.pageNo) || useViewStore.getState().currentPage;
      setTip(null);
      setSay(null);
      setCaught(null);
      setOpen(false);
      setPlay(null);
      wake();
      setOffered({ text: text.slice(0, 3000), page });
    };
    const onEnd = () => setOffered(null);
    document.addEventListener('dragstart', onStart);
    document.addEventListener('dragend', onEnd);
    return () => {
      document.removeEventListener('dragstart', onStart);
      document.removeEventListener('dragend', onEnd);
    };
  }, [setOpen, wake]);
  useEffect(() => setCaught(null), [docId]);
  useEffect(() => {
    if (open || play || aloudOn) setCaught(null);
  }, [open, play, aloudOn]);
  const catchText = () => {
    if (!offered) return;
    window.getSelection()?.removeAllRanges();
    setCaught(offered);
    setOffered(null);
    squash(0.8);
    feel('happy', 1800);
    emoteNow('接住了', 1300);
  };
  const askAbout = (label: string, askMode: AssistantMode) => {
    if (!caught) return;
    const { text, page } = caught;
    setCaught(null);
    setOpen(true);
    void send(label, page, { mode: askMode, quote: text });
  };
  const noteDown = async () => {
    if (!caught || !docId) return;
    const { text, page } = caught;
    setCaught(null);
    try {
      await api.createNote({ doc_id: String(docId), page_no: page, content: text });
      window.dispatchEvent(new Event('pdftr:notes-changed'));
      doAct('nod');
      speak(`记在第 ${page} 页的笔记里了`, 2800);
    } catch (e) {
      toast(`添加笔记失败：${e instanceof Error ? e.message : String(e)}`, 'error');
    }
  };

  // ---- small signs that it is paying attention ----
  useEffect(
    () =>
      useHighlightStore.subscribe((now, was) => {
        // one more than before in the same document, not a list that has just been loaded
        if (now.items.length !== was.items.length + 1 || !was.items.length === !now.items.length) return;
        if (canExpressRef.current) {
          doAct('nod');
          emoteNow('✎', 1400);
        }
      }),
    [doAct, emoteNow],
  );
  // it climbed there by itself, and now someone wants to read or select right next to it: it makes room
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || perch.current?.by !== 'self' || dragRef.current) return;
      if (!(e.target instanceof Element) || !e.target.closest('.pdf-pane, .translation-pane')) return;
      const left = posRef.current.x;
      const feet = window.innerHeight - posRef.current.y;
      const near = 46;
      if (e.clientX < left - near || e.clientX > left + sizeRef.current + near || e.clientY < feet - tallRef.current - near || e.clientY > feet + near) return;
      leapDown(floorX(left + (e.clientX < left + sizeRef.current / 2 ? 150 : -150)));
    };
    window.addEventListener('pointerdown', onDown, { passive: true });
    return () => window.removeEventListener('pointerdown', onDown);
  }, [floorX, leapDown, perch]);

  // ---- hidden in the corner: it comes out whenever the bubble opens ----
  const tucked = presence === 'hidden' && !open && !dragging && !menu && !offered && !caught && !aloud;
  const wasTucked = useRef(tucked);
  useEffect(() => {
    if (wasTucked.current === tucked) return;
    wasTucked.current = tucked;
    setSettling(true);
    const t = window.setTimeout(() => setSettling(false), 480);
    return () => window.clearTimeout(t);
  }, [tucked]);
  const shown = tucked
    ? { x: maxX(), y: -Math.round(tall * 0.52) }
    : dragging || flying || perched
      ? posRef.current // moved directly in the DOM (moveFast): never render an older position over it
      : pos;

  const mood: PetMood = dragging || dropping || flying
    ? 'idle'
    : voice.sounding
      ? 'talk'
    : streaming
      ? streamingText
        ? 'talk'
        : 'think'
      : sleep
        ? 'sleep'
        : walking
          ? 'walk'
          : listening || typing || offered
            ? 'listen'
            : 'idle';

  const faces: Facing = appearance.faces;
  const flip = faces !== 'front' && heading !== faces;
  const poseSrc = mood !== 'idle' ? appearance.poses[mood as PoseSlot] : undefined;
  const preload = Object.values(appearance.poses).filter((u): u is string => !!u);
  const held = dragging || (flying && !landing && !leaping);
  const face: Face = feeling ?? (leaping ? 'excited' : moodNow === 'sleepy' || moodNow === 'bored' || moodNow === 'curious' ? moodNow : 'calm');
  const page = useTranslationStore((s) => s.pages[currentPage]);
  const lines = useMemo<BellyLine[]>(() => {
    const kind = { heading: 'h', formula: 'f', image: 'i', table: 'i', paragraph: 'p', list: 'p', code: 'p' } as const;
    const seen = (page?.blocks ?? []).filter((b) => (b.text?.length ?? 0) > 3 || b.type === 'image' || b.type === 'table').slice(0, 3);
    return seen.length ? seen.map((b) => kind[b.type] ?? 'p') : ['h', 'p', 'p'];
  }, [page]);
  const badge: PetBadge = open ? null : notConfigured ? 'alert' : unread ? 'unread' : null;

  // ---- bubble geometry: above the pet, nudged back inside the window ----
  const bubbleW = Math.min(BUBBLE_MAX_W, Math.max(260, vw - 24));
  const bubbleLeft = clamp(pos.x + size / 2 - bubbleW / 2, 10, Math.max(10, vw - bubbleW - 10));
  // standing high up on a page there is more room under its feet than over its head
  const overHead = vh - (pos.y + tall);
  const bubbleUnder = overHead < 330 && pos.y > overHead + 40;
  const bubbleBottom = clamp(pos.y + tall + 12, 14, Math.max(14, vh - 200));
  const bubbleMaxH = bubbleUnder ? Math.min(460, pos.y - 26) : Math.max(150, Math.min(460, vh - bubbleBottom - 20));
  const tailX = clamp(pos.x + size / 2 - bubbleLeft, 18, bubbleW - 18);

  const tipW = Math.min(250, vw - 20);
  const tipLeft = clamp(shown.x + size / 2 - tipW / 2, 10, Math.max(10, vw - tipW - 10));
  // the little tag over its head: the focus countdown, or how far a translation has got
  const jobRunning = !!job && (job.status === 'running' || job.status === 'pending') && job.total > 0;
  const pill = tucked
    ? null
    : focus
      ? { kind: focus.phase, text: `${focus.phase === 'focus' ? '专注' : '休息'} ${clock(focus.endsAt - clockNow)}` }
      : jobRunning
        ? { kind: 'job', text: `翻译 ${Math.min(99, Math.floor((job.done / job.total) * 100))}%` }
        : scanning
          ? { kind: 'job', text: `识字 ${scanning.done}/${scanning.total}` }
          : null;

  const MENU_W = Math.min(276, vw - 16);
  const playW = Math.min(play === 'marks' || play === 'diary' || play === 'bond' ? 300 : 264, vw - 20);
  const playLeft = clamp(shown.x + size / 2 - playW / 2, 10, Math.max(10, vw - playW - 10));
  const festival = album.dress ? festivalOf() : null;
  /** 小页 has a face one knows the place of: glasses and headphones go where they belong */
  const onFace = builtin && !festival && !poseSrc && (bond.charm === 'glasses' || bond.charm === 'phones');
  // what is over its head comes first, words above that: the pill, or its hat
  const hat = festival ? size * 0.17 + 5 : onFace ? 2 : bond.charm !== 'none' ? size * 0.13 + 3 : 0;
  const tipBottom = clamp(shown.y + tall + (pill ? 30 : 10) + hat, 14, Math.max(14, vh - 120));
  /** a card over its head, or under its feet when there is no room for one that high */
  const roomOver = vh - (shown.y + tall + (pill ? 30 : 10) + hat);
  const cardAt = (need: number): React.CSSProperties =>
    roomOver < need && shown.y > roomOver
      ? { top: vh - shown.y + 10, maxHeight: shown.y - 20 }
      : { bottom: tipBottom, maxHeight: Math.max(160, vh - tipBottom - 12) };
  // the reading controls stay put at the bottom of the text while it hops from passage to
  // passage: a button that runs away cannot be pressed
  const VOICE_W = 244;
  const split = aloud ? document.querySelector('.split')?.getBoundingClientRect() : undefined;
  const dockX = clamp((split ? split.left + split.width / 2 : vw / 2) - VOICE_W / 2, 10, Math.max(10, vw - VOICE_W - 10));
  const inItsWay = !perched && !leaping && shown.x + size > dockX - 10 && shown.x < dockX + VOICE_W + 10;
  const voiceAt: React.CSSProperties = { left: dockX, bottom: inItsWay ? tipBottom : GROUND + 12 };
  const reading = (quietFocus || !!aloud) && !dragging && !dropping && !flying && !tucked && !sleep;
  const hands: Hands = offered || leaping ? 'catch' : reading ? 'book' : guiding && perched === 'duty' ? 'point' : waving ? 'wave' : null;

  const MENU_H = Math.min(356, vh - 16); // its tallest page
  // over its head; when there is no room for that, beside it — never on top of it
  const headY = vh - (shown.y + tall);
  const menuBeside = headY - MENU_H - hat < 14;
  const besideRight = shown.x + size + MENU_W + 12 < vw;
  const menuLeft = menuBeside ? clamp(besideRight ? shown.x + size + 4 : shown.x - MENU_W - 4, 8, Math.max(8, vw - MENU_W - 8)) : clamp(shown.x + size / 2 - MENU_W / 2, 8, Math.max(8, vw - MENU_W - 8));
  const menuBottom = menuBeside ? clamp(shown.y, 8, Math.max(8, vh - MENU_H - 8)) : vh - headY + hat + 8;

  const doSend = async (text: string) => {
    const msg = text.trim();
    if (!msg || streaming || !docId) return;
    setInput('');
    setHistory(false);
    await send(msg, useViewStore.getState().currentPage);
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制', 'success');
    } catch {
      toast('复制失败：浏览器不允许访问剪贴板', 'error');
    }
  };

  const shownMessages = history ? messages : messages.slice(-2);
  const lastAssistant = messages.map((m) => m.role).lastIndexOf('assistant');
  const canAsk = !!docId && !atHome && !streaming && !notConfigured;

  const setupCard = (
    <div className="pet-setup">
      <p>小页还没接上 AI。它和翻译分开设置：可以用一个更擅长讲解的模型，用量也分开统计。</p>
      <div className="pet-setup-actions">
        <button type="button" className="btn btn-primary btn-xs" onClick={() => openSettings('assistant')}>
          去设置
        </button>
        {translates && (
          <button type="button" className="btn btn-xs" title="服务商、Key 和模型先用翻译的那一份，之后可以单独改" onClick={() => void copyFromTranslation().then(() => refreshSummary())}>
            和翻译用一样的
          </button>
        )}
      </div>
    </div>
  );

  useLayoutEffect(() => {
    hungAt.current = { x: shown.x, y: shown.y };
    for (const f of Array.from(document.querySelectorAll<HTMLElement>('.pet-follow'))) f.style.translate = '';
  });

  const label = offered ? '小页 · 松手，把文字交给它' : sleep ? '小页 · 在睡觉，点一下叫醒' : unread ? '小页 · 有一条新回答，点击查看' : '小页 · 阅读助手，点击展开对话，右键更多';

  return (
    <>
      <div
        className={[
          'pet',
          walking ? 'is-walking' : '',
          dragging ? 'is-dragging' : '',
          dropping ? 'is-dropping' : '',
          flying ? 'is-flying' : '',
          landing ? `is-land-${landing} is-hit-${hitSide}` : '',
          act && !dragging && !flying ? `is-act-${act.name}` : '',
          presence === 'quiet' && !open ? 'is-quiet' : '',
          tucked ? 'is-tucked' : '',
          settling && !tucked ? 'is-untucking' : '',
          perched ? 'is-perched' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={{
          left: shown.x,
          bottom: shown.y,
          width: size,
          height: size,
          visibility: placed ? 'visible' : 'hidden',
          ['--head' as string]: `${Math.round(size * content.top + size * (1 - content.bottom))}px`,
        }}
        ref={rootRef}
        onPointerMove={onStroke}
      >
        {pill && (
          <div className={`pet-pill is-${pill.kind}`} style={hat ? { marginBottom: hat } : undefined} role={pill.kind === 'job' ? undefined : 'timer'} aria-label={pill.text}>
            {pill.text}
          </div>
        )}
        {(festival || bond.charm !== 'none') && !tucked && (
          <span className={`pet-charm${onFace ? ' is-on-face' : ''}`} ref={hatRef} aria-hidden="true">
            {festival ? <FestivalArt id={festival.id} /> : <Charm id={bond.charm} />}
          </span>
        )}
        {found && !tucked && (
          <span className={`pet-found${shown.x + size + 60 > vw ? ' is-left' : ''}`} key={`found-${found.n}`} aria-hidden="true">
            <MarkArt id={found.id} />
          </span>
        )}
        {treatFx > 0 && (
          <span className="pet-treat" key={`treat-${treatFx}`} aria-hidden="true">
            <svg viewBox="0 0 20 20">
              <circle cx="10" cy="10" r="8.5" className="pet-treat-dough" />
              <circle cx="7" cy="7.5" r="1.4" className="pet-treat-chip" />
              <circle cx="12.5" cy="6.5" r="1.1" className="pet-treat-chip" />
              <circle cx="13" cy="12" r="1.5" className="pet-treat-chip" />
              <circle cx="7.5" cy="13" r="1.2" className="pet-treat-chip" />
            </svg>
          </span>
        )}
        {emote && !dragging && !flying && (
          <span className="pet-emote" key={`emote-${emote.n}`} aria-hidden="true">
            {emote.text}
          </span>
        )}
        {fx && (
          <div className={`pet-fx is-${fx.kind}`} key={`fx-${fx.n}`} aria-hidden="true">
            {(fx.kind === 'hearts' ? ['♥', '♥', '♥'] : fx.kind === 'fest' ? (festivalOf()?.fx ?? ['✦', '✧', '✦']) : ['✦', '✧', '✦']).map((c, i) => (
              <span key={i} style={{ ['--i' as string]: i }}>
                {c}
              </span>
            ))}
          </div>
        )}
        {offered && (
          <div
            className="pet-net"
            onDragEnter={(e) => e.preventDefault()}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
            }}
            onDrop={(e) => {
              e.preventDefault();
              catchText();
            }}
          >
            <span>给我</span>
          </div>
        )}
        <div
          ref={hitRef}
          className="pet-hit"
          role="button"
          tabIndex={0}
          title={label}
          aria-label={label}
          aria-expanded={open}
          aria-haspopup="menu"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onContextMenu={(e) => {
            e.preventDefault();
            openMenu();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              wake();
              setOpen((o) => !o);
            } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
              e.preventDefault();
              openMenu();
            }
          }}
        >
          {/* what can be grabbed is its body, not the empty margin of the picture */}
          <span
            className="pet-grip"
            style={{
              left: `${Math.max(0, content.left - 0.02) * 100}%`,
              right: `${Math.max(0, 1 - content.right - 0.02) * 100}%`,
              top: `calc(var(--head, 0px) - 5px)`,
            }}
          />
          <PetBody
            host={rootRef}
            size={size}
            builtin={builtin}
            src={builtin ? undefined : appearance.url}
            poseSrc={poseSrc}
            preload={preload}
            mood={mood}
            held={held}
            dropping={dropping}
            badge={badge}
            flip={flip}
            heading={heading}
            tint={appearance.tint}
            face={face}
            hands={hands}
            lines={lines}
            leaf={`${docId ?? ''}:${currentPage}`}
            onContent={setContent}
            bodyRef={softRef}
            hatRef={hatRef}
            worn={onFace ? 'face' : 'head'}
          />
        </div>
        {reading && !tip?.run && <LittleBook />}
        {tip && 'cards' in tip && tip.cards && !open && !tucked && <CardFan />}
      </div>

      {say && !open && !tucked && !play && !caught && (
        <div className="pet-tip pet-say pet-follow" role="status" style={{ left: clamp(shown.x + size / 2, 70, Math.max(70, vw - 70)), maxWidth: tipW, ...(aloud && inItsWay ? { bottom: tipBottom + 48 } : cardAt(48)) }}>
          {say}
        </div>
      )}

      {play && !open && (
        <PetPlay
          mode={play}
          bond={bond}
          docId={docId ? String(docId) : null}
          style={{ left: playLeft, width: playW, ...cardAt(300) }}
          onBond={putPlayBond}
          album={album}
          onAlbum={putAlbum}
          onMode={setPlay}
          perform={doAct}
          onRested={rested}
          onShowTerm={(t) => void showTerm(t.src, t.tgt)}
          stats={stats}
          onClose={closePlay}
          react={reactPlay}
        />
      )}

      {caught && !open && (
        <CatchCard
          caught={caught}
          style={{ left: clamp(shown.x + size / 2 - 145, 10, Math.max(10, vw - 300)), width: Math.min(290, vw - 20), ...cardAt(150) }}
          canAsk={canAsk}
          onExplain={() => askAbout('解释这段内容', 'explain')}
          onTranslate={() => askAbout('翻译并解释术语', 'translate')}
          onRead={() => {
            const { text, page: at } = caught;
            lastAloud.current = () => void voice.readText(text, at);
            lastAloud.current();
          }}
          onNote={() => void noteDown()}
          onClose={() => setCaught(null)}
        />
      )}

      {aloud && !open && !tucked && (
        <VoiceBar
          aloud={aloud}
          style={{ width: VOICE_W, ...voiceAt }}
          prefs={voice.prefs}
          voices={voice.voices}
          setup={voiceSetup}
          onSetup={setVoiceSetup}
          onPrefs={voice.setPrefs}
          onPause={voice.toggle}
          onSkip={voice.skip}
          onStop={voice.stop}
        />
      )}
      {/* the passage being read, in every view, whatever draws it */}
      {voice.block && <style>{`[data-block-id="${CSS.escape(voice.block)}"] { background-color: color-mix(in srgb, var(--accent) 13%, transparent) !important; box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 13%, transparent) !important; border-radius: 2px; transition: background-color 0.3s; }`}</style>}

      {ballOut && (
        <PetBall
          ref={ballRef}
          floor={GROUND - 2}
          startX={clamp(pos.x + (pos.x > vw / 2 ? -90 : size + 60), 8, Math.max(8, vw - BALL - 8))}
          onRest={chase}
          onGrab={() => {
            stopChase();
            kicks.current = 0;
            wake();
          }}
        />
      )}

      {tip && !say && !open && !play && !aloud && !caught && (
        <div className="pet-tip pet-follow" role="status" style={{ left: tipLeft, width: tipW, ...cardAt(110) }}>
          <div>{tip.text}</div>
          <div className="pet-tip-actions">
            <button type="button" className="pet-chip-btn primary" onClick={acceptTip}>
              好啊
            </button>
            <button type="button" className="pet-chip-btn" onClick={declineTip}>
              不用了
            </button>
            <button type="button" className="pet-tip-off" onClick={() => setTipsOn(false)} title="以后不再主动提示（在 设置 → 小页 里能再打开）">
              别再提示
            </button>
          </div>
        </div>
      )}

      {menu && (
        <PetMenu
          menuRef={menuRef}
          style={{ left: menuLeft, bottom: menuBottom, width: MENU_W }}
          onClose={() => setMenu(false)}
          stats={stats}
          onGoal={(goal) => {
            putStats({ ...stats, goal });
            window.dispatchEvent(new Event(PET_CHANGED_EVENT));
          }}
          onSettings={() => openSettings('pet')}
          bond={bond}
          mood={MOOD_NAME[moodNow]}
          marks={`${Object.keys(album.marks).length}/${MARKS.length}`}
          focus={focus}
          now={clockNow}
          onFocus={beginFocus}
          onStopFocus={() => {
            speak(focus?.phase === 'focus' ? '专注结束了' : '好，继续读吧', 2400);
            setFocus(null);
          }}
          canAsk={canAsk}
          hasDoc={!!docId && !atHome}
          asleep={!!sleep}
          chatOpen={open}
          ballOut={ballOut}
          aloud={!!aloud}
          presence={presence}
          onPresence={setPresence}
          tips={tipsOn}
          onTips={setTipsOn}
          climbs={climbs}
          onClimbs={setClimbs}
          physics={physics}
          onPhysics={savePhysics}
          onChat={() => {
            wake();
            setOpen((o) => !o);
          }}
          onRead={startAloud}
          onPage={() => void send('总结本页', useViewStore.getState().currentPage, { mode: 'page' })}
          onQuizPage={() => docId && void useReviewStore.getState().openQuiz(String(docId), useViewStore.getState().currentPage)}
          due={reviewToday ? reviewToday.cards.length : null}
          reviewed={reviewToday?.done ?? 0}
          onReview={() => void useReviewStore.getState().openToday()}
          onFeed={feedPet}
          onBall={tossBall}
          onPlay={openPlay}
          onTrick={() => {
            wake();
            window.setTimeout(() => express(true), 120);
          }}
          onSleep={() => {
            if (sleep) setSleep(null);
            else {
              setOpen(false);
              setTip(null);
              setSleep('manual');
            }
          }}
          onDress={() => dressUp.current()}
        />
      )}

      {open && (
        <>
          <div
            className={`pet-tail pet-follow${bubbleUnder ? ' is-up' : ''}`}
            style={{ left: bubbleLeft + tailX - 6, ...(bubbleUnder ? { top: vh - pos.y + 6 } : { bottom: bubbleBottom - 6 }) }}
            aria-hidden="true"
          />
          <div
            className="pet-bubble pet-follow"
            role="dialog"
            aria-label="小页 · 阅读助手"
            style={{
              left: bubbleLeft,
              ...(bubbleUnder ? { top: vh - pos.y + 12 } : { bottom: bubbleBottom }),
              width: bubbleW,
              maxHeight: bubbleMaxH,
            }}
          >
          <div className="pet-bubble-head">
            <span className="pet-name">小页</span>
            {docTitle && (
              <span className="pet-chip" title={docTitle}>
                {short(docTitle)}
              </span>
            )}
            <span className="pet-chip">第 {currentPage} 页</span>
            <span className="pet-head-spacer" />
            <button
              type="button"
              className={`icon-btn ${picking ? 'active' : ''}`}
              title="换装"
              aria-label="换装"
              aria-pressed={picking}
              onClick={() => setPicking((p) => !p)}
            >
              <Icon name="palette" size={14} />
            </button>
            <button
              type="button"
              className={`icon-btn ${history ? 'active' : ''}`}
              title={history ? '只看最近一问一答' : '看完整对话记录'}
              aria-pressed={history}
              onClick={() => setHistory((h) => !h)}
            >
              <Icon name="rows" size={14} />
            </button>
            <button type="button" className="icon-btn" title="收起来（Esc）" aria-label="收起对话" onClick={() => setOpen(false)}>
              <Icon name="close" size={14} />
            </button>
          </div>

          <div className="pet-bubble-body" ref={bodyRef}>
            {picking ? (
              <>
                <div className="pet-appearance">
                  <div className="pet-wear" role="radiogroup" aria-label="形象">
                    <button type="button" role="radio" aria-checked={builtin} onClick={() => !builtin && wear(false)}>
                      <img src={PAGE_URL} alt="" />
                      小页
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={!builtin}
                      title={builtin && !appearance.mine ? '选一张自己的图：png、gif、webp、svg 都行' : undefined}
                      onClick={() => (builtin ? (appearance.mine ? wear(true) : fileRef.current?.click()) : undefined)}
                    >
                      {builtin && !appearance.mine ? <Icon name="plus" size={22} /> : <img src={builtin ? appearance.mine?.url : appearance.url} alt="" />}
                      {uploading ? '导入中…' : '我的图'}
                    </button>
                  </div>
                  <div className="pet-field">
                    <span className="pet-field-label">大小 · {size}px</span>
                    <input
                      className="pet-range"
                      type="range"
                      min={PET_SIZE_MIN}
                      max={PET_SIZE_MAX}
                      step={4}
                      value={size}
                      onChange={(e) => applyAppearance({ ...appearance, size: Number(e.target.value) })}
                    />
                  </div>

                  {builtin && (
                    <div className="pet-field">
                      <span className="pet-field-label">用什么纸</span>
                      <div className="pet-tints" role="radiogroup" aria-label="用什么纸">
                        {(Object.keys(TINTS) as PaperTint[]).map((t) => (
                          <button
                            key={t}
                            type="button"
                            role="radio"
                            aria-checked={appearance.tint === t}
                            title={TINTS[t].name}
                            aria-label={TINTS[t].name}
                            style={{ background: TINTS[t].paper, borderColor: TINTS[t].ink }}
                            onClick={() => applyAppearance({ ...appearance, tint: t })}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                  <input
                    ref={fileRef}
                    className="pet-import"
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      void uploadFile(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  {!builtin && (
                    <>
                      <div className="pet-field-row">
                        <button type="button" className="pet-chip-btn" disabled={uploading} onClick={() => fileRef.current?.click()}>
                          {uploading ? '导入中…' : '换一张本地图片 / GIF'}
                        </button>
                        <button
                          type="button"
                          className="pet-chip-btn"
                          disabled={appearance.kind !== 'upload' || stripping}
                          title={appearance.kind === 'upload' ? '把和边框连通的那片背景挖掉，做成透明底' : '只对本地导入的图可用'}
                          onClick={() => void stripCurrent()}
                        >
                          {stripping ? '处理中…' : '去掉背景'}
                        </button>
                        {sureDrop ? (
                          <>
                            <button type="button" className="pet-chip-btn is-danger" onClick={() => void dropMine()}>
                              确定删掉
                            </button>
                            <button type="button" className="pet-chip-btn" onClick={() => setSureDrop(false)}>
                              算了
                            </button>
                          </>
                        ) : (
                          <button type="button" className="pet-chip-btn" title="删掉这套图，换成小页" onClick={() => setSureDrop(true)}>
                            删掉
                          </button>
                        )}
                      </div>
                      {appearance.kind === 'upload' && <div className="pet-picker-hint">存在本机 data\pet\。导入时已经自动去过一次背景，边上有残留就再点一次「去掉背景」。</div>}
                      {appearance.kind === 'url' && <div className="pet-picker-hint">直接引用外部地址，图片换了这边跟着变；这样的图不能去背景，身体也不会变软，想要就下载后导入。</div>}
                  <div className="pet-field">
                    <span className="pet-field-label">原图里它朝哪边（走路时会按方向转身；走起来像倒着走就改一下）</span>
                    <div className="pet-seg" role="radiogroup" aria-label="原图朝向">
                      {(
                        [
                          ['left', '朝左'],
                          ['right', '朝右'],
                          ['front', '正面，不转身'],
                        ] as const
                      ).map(([f, text]) => (
                        <button
                          key={f}
                          type="button"
                          role="radio"
                          aria-checked={faces === f}
                          onClick={() => applyAppearance({ ...appearance, faces: f })}
                        >
                          {text}
                        </button>
                      ))}
                    </div>
                  </div>

                    </>
                  )}
                  <div className="pet-field">
                    <span className="pet-field-label">图片网址</span>
                    <div className="pet-field-row">
                      <input
                        className="pet-text"
                        placeholder="https://…/cat.gif"
                        value={urlDraft}
                        spellCheck={false}
                        onChange={(e) => setUrlDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') applyUrl();
                        }}
                      />
                      <button type="button" className="pet-chip-btn" disabled={!urlDraft.trim()} onClick={applyUrl}>
                        应用
                      </button>
                    </div>
                  </div>

                  {(!builtin || Object.keys(appearance.poses).length > 0) && (
                  <div className="pet-field">
                    <span className="pet-field-label">动作图（可选）：每个动作单独一张，没有的就用上面的形象</span>
                    <div className="pet-poses">
                      {POSE_SLOTS.map(({ slot, label: poseLabel, hint }) => {
                        const u = appearance.poses[slot];
                        return (
                          <div key={slot} className="pet-pose">
                            <span className="pet-pose-thumb">{u ? <img src={u} alt="" /> : '—'}</span>
                            <span className="pet-pose-label">
                              {poseLabel}
                              <small>{hint}</small>
                            </span>
                            <button
                              type="button"
                              className="pet-chip-btn"
                              disabled={poseBusy !== null}
                              onClick={() => {
                                poseTarget.current = slot;
                                poseFileRef.current?.click();
                              }}
                            >
                              {poseBusy === slot ? '导入中…' : u ? '更换' : '导入'}
                            </button>
                            {u && (
                              <button type="button" className="pet-chip-btn" onClick={() => void clearPose(slot)}>
                                清除
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <input
                      ref={poseFileRef}
                      className="pet-import"
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        const slot = poseTarget.current;
                        if (slot) void uploadPose(slot, e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </div>
                  )}
                </div>

                <div className="pet-picker-bar">
                  <span className="pet-picker-hint">
                    透明底的 PNG 或动图效果最好。免费素材可以看
                    <a href="https://www.dicebear.com/styles/" target="_blank" rel="noreferrer">
                      DiceBear
                    </a>
                    、
                    <a href="https://opengameart.org/" target="_blank" rel="noreferrer">
                      OpenGameArt
                    </a>
                    、
                    <a href="https://kenney.nl/assets" target="_blank" rel="noreferrer">
                      Kenney
                    </a>
                    。
                  </span>
                </div>
              </>
            ) : notConfigured ? (
              setupCard
            ) : (
              <>
                {messages.length === 0 &&
                  (loading ? (
                    <div className="pet-empty">正在读这份文档…</div>
                  ) : summaryMd ? (
                    <div className="pet-msg-a">
                      <Markdown text={summaryMd} onPage={requestPageNav} />
                    </div>
                  ) : (
                    <div className="pet-empty">
                      在原文或译文里<strong>选中一段文字</strong>，小页会解释、讲公式或翻译；也可以直接问我。
                    </div>
                  ))}

                {messages.length === 0 && questions.length > 0 && (
                  <div className="pet-chips" style={{ padding: 0 }}>
                    {questions.slice(0, 4).map((q) => (
                      <button key={q} type="button" className="pet-chip-btn" disabled={streaming} onClick={() => void doSend(q)}>
                        <InlineMarkdown text={q} />
                      </button>
                    ))}
                  </div>
                )}

                {shownMessages.map((m, i) => {
                  const index = messages.length - shownMessages.length + i;
                  if (m.role === 'user') {
                    const { quote, text } = splitQuote(m.content);
                    return (
                      <div key={index} className="pet-msg">
                        <div className="pet-msg-q">
                          {quote && <span className="pet-quote">{quote.length > 220 ? `${quote.slice(0, 220)}…` : quote}</span>}
                          {text}
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div key={index} className="pet-msg">
                      <div className={`pet-msg-a ${m.error ? 'error' : ''}`}>
                        <Markdown text={m.content} onPage={requestPageNav} />
                      </div>
                      {!m.error && (
                        <div className="pet-foot-row">
                          {m.sources && m.sources.length > 0 && (
                            <span className="pet-sources">
                              参考
                              {m.sources.map((p) => (
                                <button key={p} type="button" className="page-ref" onClick={() => useViewStore.getState().jumpPage(p)}>
                                  p{p}
                                </button>
                              ))}
                            </span>
                          )}
                          <span className="pet-foot-actions">
                            <button
                              type="button"
                              className="icon-btn"
                              title="复制回答"
                              aria-label="复制回答"
                              onClick={() => void copy(m.content)}
                            >
                              <Icon name="copy" size={12} />
                            </button>
                            {index === lastAssistant && (
                              <button
                                type="button"
                                className="icon-btn"
                                title="重新生成"
                                aria-label="重新生成"
                                disabled={streaming}
                                onClick={() => void regenerate(useViewStore.getState().currentPage)}
                              >
                                <Icon name="refresh" size={12} />
                              </button>
                            )}
                          </span>
                        </div>
                      )}
                      {m.error && (
                        <div className="pet-foot-row">
                          <span className="pet-foot-actions">
                            <button type="button" className="btn btn-xs" onClick={() => void regenerate(useViewStore.getState().currentPage)}>
                              重试
                            </button>
                            <button type="button" className="btn btn-xs" onClick={() => openSettings('assistant')}>
                              检查设置
                            </button>
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}

                {streaming && (
                  <div className="pet-msg">
                    {streamingReasoning && (
                      <details className="pet-thinking" open={!streamingText}>
                        <summary>{streamingText ? `思考过程（${streamingReasoning.length} 字）` : '正在想…'}</summary>
                        <div className="pet-thinking-text">{streamingReasoning}</div>
                      </details>
                    )}
                    <div className="pet-msg-a">
                      {streamingText ? (
                        <>
                          <Markdown text={streamingText} onPage={requestPageNav} />
                          <span className="pet-caret" />
                        </>
                      ) : (
                        <span className="pet-empty">正在想…</span>
                      )}
                    </div>
                    {streamingSources.length > 0 && (
                      <div className="pet-foot-row">参考 {streamingSources.map((p) => `p${p}`).join(' ')}</div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {!notConfigured && !picking && (
            <div className="pet-chips">
              <button
                type="button"
                className="pet-chip-btn"
                disabled={streaming || !docId}
                onClick={() => void send('总结本页', currentPage, { mode: 'page' })}
              >
                总结本页
              </button>
              <button
                type="button"
                className="pet-chip-btn"
                disabled={streaming || !docId}
                onClick={() => docId && void useReviewStore.getState().openQuiz(String(docId), currentPage)}
              >
                本页自测
              </button>
              <button
                type="button"
                className="pet-chip-btn"
                disabled={!docId}
                title="把这一页值得记的公式做成卡片"
                onClick={() => docId && void useReviewStore.getState().makeFormula(String(docId), { page_no: currentPage })}
              >
                做公式卡
              </button>
              {manyDocs && (
                <button type="button" className="pet-chip-btn" title="在这门课（或全部文档）里找答案，写明在哪份讲义的第几页" onClick={() => useLibraryStore.getState().openLibrary('ask', '')}>
                  问整门课
                </button>
              )}
              <button type="button" className="pet-chip-btn" disabled={loading || !docId} onClick={() => void refreshSummary()}>
                重读总结
              </button>
              <span style={{ flex: 1 }} />
              <button
                type="button"
                className="pet-chip-btn"
                disabled={streaming || messages.length === 0}
                onClick={() => void clear()}
              >
                清空
              </button>
            </div>
          )}

          {!notConfigured && !picking && (
            <div className="pet-input-row">
              <textarea
                className="pet-input"
                rows={1}
                placeholder="问我这份文档…（Enter 发送，Shift+Enter 换行）"
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  setTyping(true);
                }}
                onCompositionStart={() => setComposing(true)}
                onCompositionEnd={() => setComposing(false)}
                onKeyDown={(e) => {
                  // Enter while an IME (拼音) is composing only confirms the candidate
                  if (e.key === 'Enter' && !e.shiftKey && !composing && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    e.preventDefault();
                    void doSend(input);
                  }
                }}
              />
              <div className="pet-send">
                {streaming ? (
                  <button type="button" className="btn btn-sm" onClick={stop} title="停止生成">
                    <Icon name="stop" size={12} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!input.trim() || !docId}
                    title="发送"
                    aria-label="发送"
                    onClick={() => void doSend(input)}
                  >
                    <Icon name="send" size={12} />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
        </>
      )}
    </>
  );
}
