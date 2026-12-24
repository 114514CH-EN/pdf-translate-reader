/**
 * 复习: what is due today, and the window it is done in (components/review).
 *
 * The pet hears about it through a window event, so the classic reader carries none of its code.
 */
import { create } from 'zustand';
import { api, ApiError } from '../api/client';
import type { ReviewCard, ReviewToday } from '../types';
import { useViewStore } from './view';

export type ReviewView = 'today' | 'all' | 'quiz' | 'made';

/** The reader's date, which only changes at 4 in the morning: a round after midnight still belongs to the evening. */
export function studyDay(now = new Date()): string {
  const d = new Date(now.getTime() - 4 * 3600_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const REVIEW_EVENT = 'pdftr:review';
export type ReviewNews = 'open' | 'right' | 'wrong' | 'done' | 'close';
export const tellPet = (what: ReviewNews) => window.dispatchEvent(new CustomEvent<ReviewNews>(REVIEW_EVENT, { detail: what }));

export interface FormulaRequest {
  page_no: number;
  text?: string;
  bbox?: number[];
  block_id?: string;
}

const why = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));

export interface Landing {
  id: number;
  day: number;
  /** still in the air */
  flying: boolean;
}

export interface Play {
  done: number;
  total: number;
  party: boolean;
}

interface ReviewState {
  view: ReviewView | null;
  /** null until asked for */
  today: ReviewToday | null;
  /** 本页自测 / the cards just made */
  cards: ReviewCard[];
  docId: string | null;
  page: number;
  /** the model is writing */
  writing: boolean;
  error: string;
  /** a new list of cards to go through */
  round: number;
  /** cards that went into the box in this round, by the days until they come back (the box shows
   *  them at once; the next `refresh` brings the same numbers from the program) */
  landed: Landing[];
  /** the document the card on top is from */
  showing: string | null;
  /** how far the round is (`party`: over): the places of the review show it (components/review/worlds) */
  play: Play;

  refresh: (more?: number) => Promise<void>;
  openToday: () => Promise<void>;
  openAll: () => void;
  openQuiz: (docId: string, page: number) => Promise<void>;
  newQuiz: () => Promise<void>;
  /** no arguments: the same once more */
  makeFormula: (docId?: string, req?: FormulaRequest) => Promise<void>;
  putCards: (cards: ReviewCard[]) => void;
  /** another round of what `refresh` has brought */
  again: () => void;
  land: (id: number, day: number, flying: boolean) => void;
  unland: (id: number) => void;
  show: (title: string | null) => void;
  setPlay: (done: number, total: number, party?: boolean) => void;
  close: () => void;
}

let asked = 0;
let lastFormula: [string, FormulaRequest] | null = null;

export const useReviewStore = create<ReviewState>((set, get) => ({
  view: null,
  today: null,
  cards: [],
  docId: null,
  page: 1,
  writing: false,
  error: '',
  round: 0,
  landed: [],
  showing: null,
  play: { done: 0, total: 0, party: false },

  async refresh(more = 0) {
    try {
      const today = await api.reviewToday(studyDay(), more);
      set({ today, error: '', landed: [] });
    } catch (e) {
      set({ error: why(e) });
    }
  },
  async openToday() {
    set({ view: 'today', error: '' });
    tellPet('open');
    await get().refresh();
    set((s) => ({ round: s.round + 1 }));
  },
  openAll() {
    const was = get().view;
    set({ view: 'all', error: '' });
    if (!was) tellPet('open');
  },
  async openQuiz(docId, page) {
    const n = ++asked;
    set({ view: 'quiz', docId, page, cards: [], error: '', writing: true });
    tellPet('open');
    try {
      const { cards } = await api.pageQuiz(docId, page);
      if (n !== asked) return;
      if (cards.length) {
        set((s) => ({ cards, writing: false, round: s.round + 1 }));
        return;
      }
    } catch (e) {
      if (n === asked) set({ writing: false, error: why(e) });
      return;
    }
    await get().newQuiz();
  },
  async newQuiz() {
    const { docId, page } = get();
    if (!docId) return;
    const n = ++asked;
    set({ writing: true, error: '', cards: [] });
    try {
      const { cards } = await api.newQuiz(docId, page);
      if (n === asked) set((s) => ({ cards, writing: false, round: s.round + 1 }));
    } catch (e) {
      if (n === asked) set({ writing: false, error: why(e) });
    }
  },
  async makeFormula(docId, req) {
    if (docId && req) lastFormula = [docId, req];
    if (!lastFormula) return;
    [docId, req] = lastFormula;
    const n = ++asked;
    set({ view: 'made', docId, page: req.page_no, cards: [], error: '', writing: true });
    tellPet('open');
    try {
      const { cards } = await api.makeFormulaCards(docId, req);
      if (n !== asked) {
        // closed in the meantime: the card is there all the same
        if (!get().view) useViewStore.getState().toast(`公式卡做好了：${cards.map((c) => c.name).join('、')}`, 'success');
        void get().refresh();
        return;
      }
      set((s) => ({ cards, writing: false, round: s.round + 1 }));
      void get().refresh();
    } catch (e) {
      if (n === asked) set({ writing: false, error: why(e) });
      else if (!get().view) useViewStore.getState().toast(why(e), 'error');
    }
  },
  putCards(cards) {
    set({ cards });
  },
  again() {
    set((s) => ({ round: s.round + 1 }));
  },
  land(id, day, flying) {
    set((s) => ({ landed: [...s.landed.filter((x) => x.id !== id), { id, day, flying }] }));
  },
  unland(id) {
    set((s) => ({ landed: s.landed.filter((x) => x.id !== id) }));
  },
  setPlay(done, total, party = false) {
    const p = get().play;
    if (p.done !== done || p.total !== total || p.party !== party) set({ play: { done, total, party } });
  },
  show(showing) {
    if (get().showing !== showing) set({ showing });
  },
  close() {
    asked += 1;
    set({ view: null, writing: false, error: '', cards: [], showing: null, play: { done: 0, total: 0, party: false } });
    tellPet('close');
    void get().refresh();
  },
}));
