/** 读给你听: which passages of the document are read, one after the other (voice.ts does the talking). */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslationStore, type PageData } from '../stores/translation';
import { useViewStore } from '../stores/view';
import { blockEl } from './ledges';
import type { Aloud } from './PetCards';
import { canSpeak, languageOf, listVoices, loadVoicePrefs, Reader, saveVoicePrefs, sayable, type Passage, type VoicePrefs, type Which } from './voice';

/** page numbers and running heads are not read */
const running = (b: PageData['blocks'][number], height: number) =>
  b.type !== 'heading' && (b.text ?? '').trim().length <= 60 && (b.bbox[3] < height * 0.07 || b.bbox[1] > height * 0.93);

function passagesOf(page: PageData | undefined, which: Which): Passage[] {
  if (!page?.loaded) return [];
  return page.blocks
    .filter((b) => !b.layout?.hidden && !running(b, page.height))
    .map((b) => ({ id: String(b.id), page: page.pageNo, text: sayable(b, which) }))
    .filter((p) => /[\p{L}]{2,}|[\u3040-\u30ff\u4e00-\u9fff]/u.test(p.text));
}

export type AloudEnd = { why: 'done' | 'stopped' | 'error' } | { why: 'no-voice'; lang: string; online: boolean } | { why: 'empty'; which: Which };

export function useAloud(docId: string | null, on: { passage: (p: Passage, which: Which) => void; end: (e: AloudEnd) => void }) {
  const [aloud, setAloud] = useState<Aloud | null>(null);
  const [sounding, setSounding] = useState(false);
  const [block, setBlock] = useState<string | null>(null);
  const [prefs, setPrefsState] = useState<VoicePrefs>(loadVoicePrefs);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const prefsRef = useRef(prefs);
  const reader = useRef<Reader | null>(null);
  const cb = useRef(on);
  cb.current = on;

  const close = useCallback(() => {
    reader.current = null;
    setAloud(null);
    setSounding(false);
    setBlock(null);
  }, []);

  const begin = useCallback(
    async (first: Passage[], from: Aloud['from'], more: () => Promise<Passage[] | null>) => {
      reader.current?.stop();
      const all = await listVoices();
      setVoices(all);
      const r = new Reader(first, all, prefsRef.current, {
        passage: (p) => {
          setAloud({ state: 'reading', from, page: p.page, lang: languageOf(p.text) });
          setBlock(p.id);
          cb.current.passage(p, prefsRef.current.which);
        },
        sounding: setSounding,
        more,
        end: (why, lang) => {
          if (reader.current !== r) return;
          close();
          if (why === 'no-voice') cb.current.end({ why, lang: lang ?? 'en', online: all.some((v) => !v.localService && v.lang.toLowerCase().startsWith(lang ?? 'en')) });
          else cb.current.end({ why });
        },
      });
      reader.current = r;
      r.start();
    },
    [close],
  );

  const readFrom = useCallback(
    async (doc: string, page: number, block?: string | null) => {
      if (!canSpeak()) {
        cb.current.end({ why: 'no-voice', lang: 'en', online: false });
        return;
      }
      const st = useTranslationStore.getState;
      const which = prefsRef.current.which;
      if (!st().pages[page]?.loaded) await st().loadPage(doc, page);
      let list = passagesOf(st().pages[page], which);
      const at = block ? list.findIndex((p) => p.id === block) : -1;
      if (at > 0) list = list.slice(at);
      else if (!block) {
        // from what is at the top of the window, not from the top of the page
        const seen = list.findIndex((p) => {
          const el = blockEl(p.id ?? '', which);
          const pane = el?.closest('.pdf-pane, .translation-pane')?.getBoundingClientRect();
          return el && pane ? el.getBoundingClientRect().top > pane.top - 24 : false;
        });
        if (seen > 0) list = list.slice(seen);
      }
      if (!list.length) {
        cb.current.end({ why: 'empty', which });
        return;
      }
      let last = page;
      await begin(list, 'page', async () => {
        const count = useViewStore.getState().pageCount;
        // a page or two of pictures is passed over; a stretch that is not translated is the end
        for (let n = last + 1; n <= Math.min(count, last + 6); n += 1) {
          if (!st().pages[n]?.loaded) await st().loadPage(doc, n);
          const next = passagesOf(st().pages[n], prefsRef.current.which);
          if (next.length) {
            last = n;
            return next;
          }
        }
        return null;
      });
    },
    [begin],
  );

  const readText = useCallback(
    async (text: string, page: number) => {
      const say = sayable({ type: 'paragraph', text, translation: null, meta: null, src_edit: null }, 'src');
      if (!canSpeak()) cb.current.end({ why: 'no-voice', lang: languageOf(say), online: false });
      else if (say) await begin([{ id: null, page, text: say }], 'text', () => Promise.resolve(null));
    },
    [begin],
  );

  const stop = useCallback(() => reader.current?.stop(), []);
  const skip = useCallback(() => reader.current?.skip(), []);
  const toggle = useCallback(() => {
    const r = reader.current;
    if (!r) return;
    if (r.paused) r.resume();
    else r.pause();
    setAloud((a) => a && { ...a, state: r.paused ? 'paused' : 'reading' });
  }, []);

  const where = useRef<{ doc: string | null; page: number; block: string | null; from: Aloud['from'] | null }>({ doc: null, page: 1, block: null, from: null });
  where.current = { doc: docId, page: aloud?.page ?? 1, block, from: aloud?.from ?? null };
  const setPrefs = useCallback(
    (next: VoicePrefs) => {
      const other = next.which !== prefsRef.current.which;
      prefsRef.current = next;
      setPrefsState(next);
      saveVoicePrefs(next);
      const w = where.current;
      if (other && w.from === 'page' && w.doc) void readFrom(w.doc, w.page, w.block);
      else reader.current?.setPrefs(next);
    },
    [readFrom],
  );

  // another document, or the window going away: silence
  useEffect(() => () => reader.current?.stop(), [docId]);
  useEffect(() => {
    const quiet = () => canSpeak() && speechSynthesis.cancel();
    window.addEventListener('pagehide', quiet);
    return () => window.removeEventListener('pagehide', quiet);
  }, []);

  return { aloud, sounding, block, prefs, voices, setPrefs, readFrom, readText, stop, skip, toggle };
}
