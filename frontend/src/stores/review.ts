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

  refresh: (more?: number) => Promise<void>;
  openToday: () => Promise<void>;
  openAll: () => void;
  openQuiz: (docId: string, page: number) => Promise<void>;
  newQuiz: () => Promise<void>;
  /** no arguments: the same once more */
  makeFormula: (docId?: string, req?: FormulaRequest) => Promise<void>;
  putCards: (cards: ReviewCard[]) => void;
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

  async refresh(more = 0) {
    try {
      const today = await api.reviewToday(studyDay(), more);
      set({ today, error: '' });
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
  close() {
    asked += 1;
    set({ view: null, writing: false, error: '', cards: [] });
    tellPet('close');
    void get().refresh();
  },
}));
