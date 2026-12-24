/**
 * What it looks like outside the window of the review: time of day, season, weather.
 *
 * All of it comes from the computer's clock; nothing is asked of the network and no location is
 * known. The length of the day is that of a middle latitude, which hemisphere it is follows from
 * when the clocks change.
 */
export type Hour = 'dawn' | 'day' | 'dusk' | 'night';
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export type Falling = 'snow' | 'petals' | 'leaves' | 'fireflies' | null;
/** what the reader has chosen: the time as it is, one of the four, or no view at all */
export type SkyChoice = 'auto' | Hour | 'plain';

export interface Sky {
  hour: Hour;
  season: Season;
  falling: Falling;
  /** how far the sun (or by night the moon) has come on its way, 0 … 1 */
  way: number;
  /** 0 new moon … 0.5 full … 1 */
  moon: number;
}

const KEY = 'pdftr.review.sky';
export const SKIES: [SkyChoice, string][] = [
  ['auto', '跟着时间'],
  ['dawn', '清晨'],
  ['day', '白天'],
  ['dusk', '傍晚'],
  ['night', '夜里'],
  ['plain', '不要风景'],
];

export function skyChoice(): SkyChoice {
  try {
    const v = localStorage.getItem(KEY);
    return SKIES.some(([k]) => k === v) ? (v as SkyChoice) : 'auto';
  } catch {
    return 'auto';
  }
}
export function keepSky(v: SkyChoice): void {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* only for this time, then */
  }
}

const dayOfYear = (d: Date) => Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 0)) / 86_400_000);
/** the same number for the whole of a day, another one tomorrow */
const dice = (d: Date) => ((d.getFullYear() * 372 + d.getMonth() * 31 + d.getDate()) * 2654435761) >>> 0;

export function skyAt(now: Date, choice: SkyChoice = 'auto', dark = false): Sky {
  const jan = new Date(now.getFullYear(), 0, 1).getTimezoneOffset();
  const jul = new Date(now.getFullYear(), 6, 1).getTimezoneOffset();
  const south = jan < jul;
  const summerTime = (Math.max(jan, jul) - now.getTimezoneOffset()) / 60;
  const light = 12 + (south ? -4 : 4) * Math.sin((2 * Math.PI * (dayOfYear(now) - 80)) / 365);
  const noon = 12 + summerTime;
  const [rise, set] = [noon - light / 2, noon + light / 2];
  const h = now.getHours() + now.getMinutes() / 60;
  const month = (now.getMonth() + (south ? 6 : 0)) % 12;
  const season: Season = month < 2 || month === 11 ? 'winter' : month < 5 ? 'spring' : month < 8 ? 'summer' : 'autumn';

  let hour: Hour = h < rise - 0.7 || h > set + 0.7 ? 'night' : h < rise + 1.1 ? 'dawn' : h > set - 1.1 ? 'dusk' : 'day';
  let way = hour === 'night' ? ((h - set + 24) % 24) / (24 - light) : (h - rise + 0.7) / (light + 1.4);
  if (choice !== 'auto' && choice !== 'plain') {
    hour = choice;
    way = { dawn: 0.07, day: 0.2, dusk: 0.93, night: 0.17 }[choice];
  } else if (dark) {
    // a dark interface is chosen so that nothing glares
    if (hour === 'day' || hour === 'dawn') way = 0.17;
    hour = hour === 'dusk' ? 'dusk' : 'night';
  }

  const n = dice(now) % 10;
  const holidays = (now.getMonth() === 11 && now.getDate() >= 18) || (now.getMonth() === 0 && now.getDate() <= 3);
  const falling: Falling =
    season === 'winter' ? (holidays || n < 4 ? 'snow' : null)
      : season === 'spring' ? (n < 5 ? 'petals' : null)
        : season === 'autumn' ? (n < 6 ? 'leaves' : null)
          : hour === 'night' || hour === 'dusk' ? 'fireflies' : null;
  const moon = (((now.getTime() / 86_400_000 - 10_962.76) / 29.530588) % 1 + 1) % 1; // new moon of 2000-01-06
  return { hour, season, falling, way: Math.min(1, Math.max(0, way)), moon };
}
