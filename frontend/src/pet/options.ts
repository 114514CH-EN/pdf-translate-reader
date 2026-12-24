/**
 * How the pet behaves, for the two places that can change it: its own menu and 设置 → 小页.
 * The pet holds these as state of its own; what is set from outside reaches it as an event.
 */
import { DEFAULT_GOAL, loadStats, saveStats } from './companion';

export type Presence = 'normal' | 'quiet' | 'hidden';

export interface PetOptions {
  presence: Presence;
  /** offers to explain something now and then */
  tips: boolean;
  /** stands on the page where there is room */
  climbs: boolean;
  /** pages a day */
  goal: number;
}

export const PRESENCE_KEY = 'pdftr.pet.presence';
export const TIPS_KEY = 'pdftr.pet.tips';
export const CLIMB_KEY = 'pdftr.pet.climb';

/** detail: Partial<PetOptions> — asked for from the settings */
export const PET_SET_EVENT = 'pdftr:pet-set';
/** the pet has changed one of them itself */
export const PET_CHANGED_EVENT = 'pdftr:pet-changed';
/** open the wardrobe */
export const PET_DRESS_EVENT = 'pdftr:pet-dress';

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private window: for this page only */
  }
};

export function loadPetOptions(): PetOptions {
  const p = read(PRESENCE_KEY);
  return {
    presence: p === 'quiet' || p === 'hidden' ? p : 'normal',
    tips: read(TIPS_KEY) !== 'off',
    climbs: read(CLIMB_KEY) !== 'off',
    goal: loadStats().goal || DEFAULT_GOAL,
  };
}

export function setPetOptions(patch: Partial<PetOptions>): void {
  if (patch.presence) write(PRESENCE_KEY, patch.presence);
  if (patch.tips !== undefined) write(TIPS_KEY, patch.tips ? 'on' : 'off');
  if (patch.climbs !== undefined) write(CLIMB_KEY, patch.climbs ? 'on' : 'off');
  if (patch.goal) saveStats({ ...loadStats(), goal: patch.goal });
  window.dispatchEvent(new CustomEvent<Partial<PetOptions>>(PET_SET_EVENT, { detail: patch }));
}
