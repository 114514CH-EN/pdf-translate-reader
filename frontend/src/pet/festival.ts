/** Festivals the pet dresses up for. */
import { dayOf } from './companion';

export type FestivalId = 'xmas' | 'newyear' | 'spring' | 'yuanxiao' | 'pi' | 'dragon' | 'moon' | 'halloween';

export interface Festival {
  id: FestivalId;
  name: string;
  /** the day itself: said first thing, and it earns the 灯笼 bookmark */
  main: boolean;
  hello: string;
  /** what floats up when it is petted */
  fx: string[];
}

const ALL: Record<FestivalId, Omit<Festival, 'id' | 'main'>> = {
  xmas: { name: '圣诞', hello: '圣诞快乐！看，我有帽子', fx: ['❄', '❅', '❆'] },
  newyear: { name: '元旦', hello: '新年快乐！新的一年也一起读书吧', fx: ['✦', '✧', '✺'] },
  spring: { name: '春节', hello: '过年好！祝你读什么都一遍就懂', fx: ['福', '春', '喜'] },
  yuanxiao: { name: '元宵', hello: '元宵节快乐，汤圆记得吃热的', fx: ['○', '●', '○'] },
  pi: { name: '圆周率日', hello: '3 月 14 日，圆周率日快乐！3.14159265…', fx: ['3', '.', '14'] },
  dragon: { name: '端午', hello: '端午安康！你吃甜粽子还是咸粽子？', fx: ['♪', '≋', '♪'] },
  moon: { name: '中秋', hello: '中秋快乐，今晚记得看月亮', fx: ['☾', '✦', '☽'] },
  halloween: { name: '万圣节', hello: '不给零食就捣乱！', fx: ['✦', '☾', '✧'] },
};

/**
 * 春节、端午、中秋 by year (MMDD). A table on purpose: the browser's Chinese calendar is a day
 * off when a new moon falls near midnight in Beijing (it puts 春节 2027 and 2030 on the
 * wrong day).
 */
const LUNAR: Record<number, [string, string, string]> = {
  2026: ['0217', '0619', '0925'],
  2027: ['0206', '0609', '0915'],
  2028: ['0126', '0528', '1003'],
  2029: ['0213', '0616', '0922'],
  2030: ['0203', '0605', '0912'],
  2031: ['0123', '0624', '1001'],
  2032: ['0211', '0612', '0919'],
  2033: ['0131', '0601', '0908'],
  2034: ['0219', '0620', '0927'],
  2035: ['0208', '0610', '0916'],
  2036: ['0128', '0530', '1004'],
  2037: ['0215', '0618', '0924'],
  2038: ['0204', '0607', '0913'],
  2039: ['0124', '0527', '1002'],
  2040: ['0212', '0614', '0920'],
  2041: ['0201', '0603', '0910'],
  2042: ['0122', '0622', '0928'],
  2043: ['0210', '0611', '0917'],
  2044: ['0130', '0531', '1005'],
  2045: ['0217', '0619', '0925'],
};

/** Days from festival `i` of that year to `d`; null when the year is not in the table. */
function since(d: Date, i: 0 | 1 | 2): number | null {
  const md = LUNAR[d.getFullYear()]?.[i];
  if (!md) return null;
  const t = new Date(d.getFullYear(), Number(md.slice(0, 2)) - 1, Number(md.slice(2)), 12).getTime();
  return Math.round((d.getTime() - t) / 86_400_000);
}

function find(d: Date): [FestivalId, boolean] | null {
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const within = (n: number | null, lo: number, hi: number) => n !== null && n >= lo && n <= hi;
  const spring = since(d, 0);
  if (within(spring, -1, 6)) return ['spring', spring! <= 0]; // New Year's Eve to the 7th
  if (within(spring, 13, 14)) return ['yuanxiao', spring === 14];
  const dragon = since(d, 1);
  if (within(dragon, -1, 0)) return ['dragon', dragon === 0];
  const moon = since(d, 2);
  if (within(moon, -1, 1)) return ['moon', moon === 0];
  if (m === 12 && day >= 20 && day <= 26) return ['xmas', day === 24 || day === 25];
  if ((m === 12 && day === 31) || (m === 1 && day <= 2)) return ['newyear', m === 1 && day === 1];
  if (m === 3 && day === 14) return ['pi', true];
  if (m === 10 && day >= 29) return ['halloween', day === 31];
  return null;
}

let cache: { day: string; festival: Festival | null } | null = null;

export function festivalOf(now = Date.now()): Festival | null {
  const day = dayOf(now);
  if (cache?.day === day) return cache.festival;
  const d = new Date(now);
  const hit = find(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12));
  cache = { day, festival: hit ? { id: hit[0], main: hit[1], ...ALL[hit[0]] } : null };
  return cache.festival;
}
