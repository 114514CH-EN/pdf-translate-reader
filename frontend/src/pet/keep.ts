/**
 * The pet's memory (bond, diary, bookmarks, looks, settings) lives in this browser's storage.
 * A copy is kept by the app (data/pet/state.json), so clearing the browser or opening the app
 * in another one does not make it forget the reader.
 *
 * Each stored copy has a number. A browser that last saw a lower one has been overtaken by
 * another browser and takes the copy over; a browser with an empty memory does so too.
 */
import { api } from '../api/client';

const PREFIX = 'pdftr.pet.';
const REV = 'pdftr.pet.rev';
/** where it stands and a running timer belong to this window */
const NOT_KEPT = new Set([REV, 'pdftr.pet.pos', 'pdftr.pet.focus', 'pdftr.pet.offered']);

function mine(): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i += 1) {
    const k = localStorage.key(i);
    if (k?.startsWith(PREFIX) && !NOT_KEPT.has(k)) out[k] = localStorage.getItem(k) ?? '';
  }
  return out;
}
const print = (keys: Record<string, string>) => JSON.stringify(Object.entries(keys).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Before the pet is drawn for the first time. Never waits long: without an answer it starts with what is here. */
export async function recall(): Promise<void> {
  try {
    const kept = await Promise.race([api.petState(), new Promise<null>((r) => window.setTimeout(() => r(null), 1500))]);
    if (kept?.rev && Object.keys(kept.keys).length) {
      const here = mine();
      const seen = Number(localStorage.getItem(REV) ?? 0);
      const empty = !here['pdftr.pet.bond'] && !here['pdftr.pet.album'];
      if (empty || (seen > 0 && kept.rev > seen)) {
        for (const [k, v] of Object.entries(kept.keys)) localStorage.setItem(k, v);
        localStorage.setItem(REV, String(kept.rev));
      }
    }
    watch(kept ? print(kept.keys) : '');
  } catch {
    /* storage blocked, or the app cannot be reached: nothing to recall, nothing to keep */
  }
}

let watching = false;
function watch(last: string): void {
  if (watching) return;
  watching = true;
  let sent = last;
  const save = (leaving = false) => {
    try {
      const keys = mine();
      const now = print(keys);
      if (now === sent || !Object.keys(keys).length) return;
      sent = now;
      api
        .putPetState(keys, leaving && now.length < 60_000)
        .then((r) => localStorage.setItem(REV, String(r.rev)))
        .catch(() => (sent = ''));
    } catch {
      /* as above */
    }
  };
  window.setTimeout(save, 8000);
  window.setInterval(save, 90_000);
  document.addEventListener('visibilitychange', () => document.hidden && save(true));
  window.addEventListener('pagehide', () => save(true));
}
