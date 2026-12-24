/** Which place belongs to which theme. */
import type { ThemeId } from '../../../lib/theme';
import type { World } from './kit';
import { DEEP } from './deep';
import { GARDEN } from './garden';
import { MIST } from './mist';
import { OBSERVATORY } from './observatory';
import { PLATE } from './plate';
import { POND } from './pond';
import { POSTER } from './poster';
import { STICKERS } from './stickers';
import { WINDOW } from './window';

const PLACES: Record<ThemeId, World> = { light: WINDOW, dark: OBSERVATORY, oled: DEEP, eink: PLATE, mint: POND, swiss: POSTER, glass: MIST, brutal: STICKERS, organic: GARDEN };
export const worldOf = (theme: string | undefined): World => PLACES[theme as ThemeId] ?? WINDOW;
export const worldNow = () => worldOf(document.documentElement.dataset.theme);
