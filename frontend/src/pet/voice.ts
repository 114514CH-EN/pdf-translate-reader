/**
 * 读给你听: reads the document aloud with the voices of the computer (the browser's
 * speechSynthesis), sentence by sentence.
 *
 * Voices installed on the computer are used unless the reader picks another: a browser may
 * also offer online ones, and those send the text to the browser's maker.
 */
import type { Block } from '../types';

export type Which = 'src' | 'tgt';

export interface VoicePrefs {
  which: Which;
  /** 0.7 … 1.5 */
  rate: number;
  /** the voice chosen for a language ("en" → voiceURI) */
  voices: Record<string, string>;
  /** the reader said online voices are fine */
  online: boolean;
}

export const RATES = [0.8, 1, 1.2, 1.4] as const;
const KEY = 'pdftr.pet.voice';

export function loadVoicePrefs(): VoicePrefs {
  const d: VoicePrefs = { which: 'src', rate: 1, voices: {}, online: false };
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<VoicePrefs> | null;
    return {
      which: v?.which === 'tgt' ? 'tgt' : 'src',
      rate: (RATES as readonly number[]).includes(v?.rate ?? 0) ? v!.rate! : 1,
      voices: v?.voices && typeof v.voices === 'object' ? Object.fromEntries(Object.entries(v.voices).filter(([, u]) => typeof u === 'string')) : {},
      online: v?.online === true,
    };
  } catch {
    return d;
  }
}
export function saveVoicePrefs(v: VoicePrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    /* for this session only */
  }
}

export const canSpeak = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

/** Chrome gives an empty list at first and fills it a moment later. */
export function listVoices(wait = 1500): Promise<SpeechSynthesisVoice[]> {
  if (!canSpeak()) return Promise.resolve([]);
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((done) => {
    const end = () => {
      window.clearTimeout(t);
      speechSynthesis.removeEventListener('voiceschanged', end);
      done(speechSynthesis.getVoices());
    };
    const t = window.setTimeout(end, wait);
    speechSynthesis.addEventListener('voiceschanged', end);
  });
}

/** two letters, from the letters themselves */
export function languageOf(text: string): string {
  const n = (re: RegExp) => (text.match(re) ?? []).length;
  const kana = n(/[\u3040-\u30ff]/g);
  const han = n(/[\u4e00-\u9fff]/g);
  const latin = n(/[A-Za-zÀ-ɏ]/g) / 5; // letters against words
  if (kana > 0 && kana + han > latin) return 'ja';
  if (n(/[\uac00-\ud7af]/g) > latin) return 'ko';
  if (han > latin) return 'zh';
  if (n(/[\u0400-\u04ff]/g) / 5 > latin) return 'ru';
  if (/[äöüß]/i.test(text) && /\b(der|die|das|und|ist)\b/i.test(text)) return 'de';
  if (/\b(le|la|les|des|est|une|et)\b/i.test(text) && /[éèàçêî]/i.test(text)) return 'fr';
  if (/\b(el|los|las|una|que|es)\b/i.test(text) && /[ñáéíóú¿¡]/i.test(text)) return 'es';
  return 'en';
}

export const LANGUAGE: Record<string, string> = { zh: '中文', en: '英文', ja: '日文', ko: '韩文', ru: '俄文', de: '德文', fr: '法文', es: '西班牙文' };

const speaks = (v: SpeechSynthesisVoice, lang: string) => v.lang.toLowerCase().replace('_', '-').startsWith(lang);

/** The voices for a language: the computer's own first. */
export function voicesFor(all: SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice[] {
  // a Cantonese or Taiwanese voice reads simplified Chinese too, but not first
  const near = (v: SpeechSynthesisVoice) => (/^(zh|cmn)[-_](cn|hans)/i.test(v.lang) || /^en[-_](gb|us)/i.test(v.lang) ? 0 : 1);
  return all.filter((v) => speaks(v, lang) || (lang === 'zh' && /^cmn/i.test(v.lang))).sort((a, b) => Number(b.localService) - Number(a.localService) || near(a) - near(b));
}

export function pickVoice(all: SpeechSynthesisVoice[], lang: string, prefs: VoicePrefs): SpeechSynthesisVoice | null {
  const fit = voicesFor(all, lang);
  const chosen = fit.find((v) => v.voiceURI === prefs.voices[lang]);
  if (chosen && (chosen.localService || prefs.online)) return chosen;
  return fit.find((v) => v.localService) ?? (prefs.online ? (fit[0] ?? null) : null);
}

/** a formula inside a sentence: said when it is short, named when it is not */
function sayMath(plain: string, zh: boolean): string {
  const t = plain.replace(/\s+/g, ' ').trim();
  if (t && t.length <= 14 && !/[∫∑∏√∂∇]/.test(t)) return ` ${t.replace(/=/g, zh ? ' 等于 ' : ' equals ').replace(/[−–]/g, zh ? ' 减 ' : ' minus ')} `;
  return zh ? '（公式）' : ' (formula) ';
}

/**
 * The letters behind {{m1}}, {{m2}}…: the block's text has them where the version with
 * placeholders has the marks, so whatever stands between the same words is the formula.
 */
function mathWords(b: Pick<Block, 'text' | 'meta'>): Record<string, string> {
  const ph = b.meta?.ph;
  if (!ph || !b.text || !ph.includes('{{m')) return {};
  const ids: string[] = [];
  const re = ph
    .split(/(\{\{m\d+\}\})/)
    .map((part) => {
      const m = /^\{\{(m\d+)\}\}$/.exec(part);
      if (m) {
        ids.push(m[1]);
        return '([\\s\\S]{1,120}?)';
      }
      return part
        .trim()
        .split(/\s+/)
        .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('\\s*');
    })
    .join('\\s*');
  if (ids.length > 24) return {};
  const hit = new RegExp(`^\\s*${re}\\s*$`).exec(b.text);
  return hit ? Object.fromEntries(ids.map((id, i) => [id, hit[i + 1]])) : {};
}

/** What is said for a block: formulas made speakable, reference numbers left out. */
export function sayable(b: Pick<Block, 'type' | 'text' | 'translation' | 'meta' | 'src_edit'>, which: Which): string {
  if (b.type !== 'paragraph' && b.type !== 'heading' && b.type !== 'list') return '';
  const raw = which === 'tgt' ? (b.translation ?? '') : (b.src_edit?.text ?? b.text ?? '');
  const zh = languageOf(raw) === 'zh';
  const math = raw.includes('{{m') ? mathWords(b) : {};
  return raw
    .replace(/\{\{(m\d+)\}\}/g, (_, id: string) => sayMath(math[id] ?? '', zh))
    .replace(/\s*\[\d+(?:\s*[-–,]\s*\d+)*\]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/(\p{Ll})-\s+(?=\p{Ll})/gu, '$1') // hyphenated at the end of a line
    .replace(/[*_`#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * In pieces short enough for every voice (some break off after a quarter of a minute), cut
 * where one would breathe.
 */
export function pieces(text: string, max = 180): string[] {
  // a full stop ends a sentence when a new one starts after it ("e.g. at", "3.14", "Fig. 3" do not)
  const parts = text.split(/(?<=[。！？；]["”’）]?)|(?<=[.!?;]["”’)]?)\s+(?=["“‘(]?[A-ZÀ-ÞА-Я])/u);
  const out: string[] = [];
  let cur = '';
  const push = () => {
    if (cur.trim()) out.push(cur.trim());
    cur = '';
  };
  for (const p of parts) {
    if (!p) continue;
    if (cur && !/\b(?:e\.g|i\.e|Fig|Figs|Eq|Eqs|No|vs|al|Dr|Mr|Mrs|Ms|Prof|cf|Sec|Ref|St)\.$/i.test(cur.trim())) push();
    cur += cur ? ` ${p}` : p;
    while (cur.length > max) {
      const cut = Math.max(cur.lastIndexOf('，', max), cur.lastIndexOf(', ', max), cur.lastIndexOf('、', max));
      const space = cur.lastIndexOf(' ', max);
      const at = cut > max * 0.35 ? cut + 1 : space > max * 0.35 ? space : max;
      out.push(cur.slice(0, at).trim());
      cur = cur.slice(at);
    }
  }
  push();
  return out;
}

export interface Passage {
  /** the block it stands in, to follow along on the page; null: text that was handed over */
  id: string | null;
  page: number;
  text: string;
}

export interface ReaderEvents {
  /** a new passage begins */
  passage(p: Passage): void;
  /** its voice is (not) sounding: the mouth moves */
  sounding(on: boolean): void;
  /** the passages have run out: more, or null at the end */
  more(): Promise<Passage[] | null>;
  end(why: 'done' | 'stopped' | 'no-voice' | 'error', lang?: string): void;
}

/** One reading: from a list of passages on, until it is stopped or there are no more. */
export class Reader {
  private queue: Passage[];
  private at: { p: Passage; bits: string[]; i: number; lang: string } | null = null;
  private turn = 0;
  private over = false;
  private readonly voices: SpeechSynthesisVoice[];
  private readonly on: ReaderEvents;
  private prefs: VoicePrefs;
  paused = false;
  constructor(list: Passage[], voices: SpeechSynthesisVoice[], prefs: VoicePrefs, on: ReaderEvents) {
    this.queue = [...list];
    this.voices = voices;
    this.prefs = prefs;
    this.on = on;
  }
  start(): void {
    void this.next();
  }
  private finish(why: 'done' | 'stopped' | 'no-voice' | 'error', lang?: string): void {
    if (this.over) return;
    this.over = true;
    this.turn += 1;
    speechSynthesis.cancel();
    this.on.sounding(false);
    this.on.end(why, lang);
  }
  private async next(): Promise<void> {
    const turn = ++this.turn;
    if (!this.queue.length) {
      const more = await this.on.more();
      if (turn !== this.turn || this.over) return;
      if (!more?.length) {
        this.finish('done');
        return;
      }
      this.queue = more;
    }
    const p = this.queue.shift()!;
    this.at = { p, bits: pieces(p.text), i: 0, lang: languageOf(p.text) };
    this.on.passage(p);
    this.say();
  }
  private say(): void {
    const a = this.at;
    if (!a || this.over || this.paused) return;
    if (a.i >= a.bits.length) {
      void this.next();
      return;
    }
    const voice = pickVoice(this.voices, a.lang, this.prefs);
    if (!voice) {
      this.finish('no-voice', a.lang);
      return;
    }
    const turn = ++this.turn;
    const u = new SpeechSynthesisUtterance(a.bits[a.i]);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = this.prefs.rate;
    u.onstart = () => turn === this.turn && this.on.sounding(true);
    u.onend = () => {
      if (turn !== this.turn || this.over) return;
      this.on.sounding(false);
      a.i += 1;
      this.say();
    };
    u.onerror = (e) => {
      if (turn !== this.turn || this.over) return;
      if (e.error === 'canceled' || e.error === 'interrupted') return;
      this.finish('error');
    };
    this.keep = u;
    speechSynthesis.speak(u);
  }
  /** Chrome forgets an utterance nobody holds on to, and then never says it has ended */
  protected keep: SpeechSynthesisUtterance | null = null;

  /** pausing stops at the current sentence and starts it again: `speechSynthesis.pause` gets stuck with some voices */
  pause(): void {
    if (this.paused || this.over) return;
    this.paused = true;
    this.turn += 1;
    speechSynthesis.cancel();
    this.on.sounding(false);
  }
  resume(): void {
    if (!this.paused || this.over) return;
    this.paused = false;
    window.setTimeout(() => this.say(), 60);
  }
  /** on to the next passage */
  skip(): void {
    if (this.over) return;
    this.turn += 1;
    this.paused = false;
    speechSynthesis.cancel();
    window.setTimeout(() => void this.next(), 60);
  }
  setPrefs(p: VoicePrefs): void {
    this.prefs = p;
    if (this.over || this.paused) return;
    this.turn += 1; // the sentence starts again with the new voice or speed
    speechSynthesis.cancel();
    window.setTimeout(() => this.say(), 60);
  }
  stop(): void {
    this.finish('stopped');
  }
}
