/**
 * Interface styles, applied as <html data-theme="…" data-scheme="light|dark">.
 * Every style only re-defines the design tokens in styles.css (plus a few
 * signature rules: themes.css, themes/*.css), so all components follow automatically.
 * To add one: a line in THEMES, a style file, a small picture (components/theme-pic.css) and a
 * place for the review (components/review/worlds).
 * Styles marked #NN are adapted from github.com/joshhu/uitest.
 */
export type ThemeId = 'light' | 'dark' | 'eink' | 'mint' | 'swiss' | 'glass' | 'oled' | 'brutal' | 'organic' | 'ink' | 'journal' | 'blueprint' | 'study' | 'pixel';
export type ThemeMode = 'system' | ThemeId;

export interface ThemeInfo {
  id: ThemeMode;
  name: string;
  note: string;
  /** three preview colours: surface, ink, accent */
  swatch: [string, string, string];
  dark?: boolean;
}

export const THEMES: ThemeInfo[] = [
  { id: 'system', name: '跟随系统', note: '默认亮色 / 暗色自动切换', swatch: ['#f5f5f7', '#1c1c1e', '#0071e3'] },
  { id: 'light', name: '默认亮色', note: '浅灰底、白色面板、系统蓝', swatch: ['#f5f5f7', '#1d1d1f', '#0071e3'] },
  { id: 'dark', name: '默认暗色', note: '夜间使用，层次靠明暗区分', swatch: ['#1c1c1e', '#f5f5f7', '#2997ff'], dark: true },
  { id: 'eink', name: '电子墨水', note: '暖纸色、柔和墨色、无动画，适合久读', swatch: ['#f3f0e8', '#2b2a27', '#8b877d'] },
  { id: 'mint', name: '护眼豆沙绿', note: '页面和界面都是柔和的淡绿，适合久读', swatch: ['#d6ecd6', '#223328', '#2c7a53'] },
  { id: 'swiss', name: '瑞士现代主义', note: '网格、无衬线、信号红', swatch: ['#ffffff', '#000000', '#e4002b'] },
  { id: 'glass', name: '液态玻璃', note: '淡渐变背景、磨砂白面板、深色文字', swatch: ['#e9ecf8', '#1e2233', '#4753d1'] },
  { id: 'oled', name: 'OLED 深色', note: '纯黑省电、薄荷绿点缀', swatch: ['#000000', '#ececec', '#6fe0b2'], dark: true },
  { id: 'brutal', name: '新粗野主义', note: '粗黑边框、硬阴影', swatch: ['#fff8e7', '#000000', '#ffe66d'] },
  { id: 'organic', name: '有机自然', note: '米色与鼠尾草绿', swatch: ['#f5f1e8', '#3e4a32', '#5d6b4d'] },
  { id: 'ink', name: '水墨宣纸', note: '宣纸、墨色和一方朱砂印，标题用楷体', swatch: ['#f1ebdd', '#22272b', '#a5321e'] },
  { id: 'journal', name: '手帐拼贴', note: '点阵纸、和纸胶带、荧光笔和手画的边框', swatch: ['#fbeee4', '#46353d', '#e98ba3'] },
  { id: 'blueprint', name: '工程蓝图', note: '普鲁士蓝上的白线、方格纸和标尺', swatch: ['#0d2d52', '#edf5fd', '#ffd05c'], dark: true },
  { id: 'study', name: '烛光书房', note: '胡桃木、皮革和黄铜，暖色的暗，适合夜读', swatch: ['#1b130d', '#f1e5cf', '#dfae58'], dark: true },
  { id: 'pixel', name: '像素小镇', note: '像素边框和按钮，傍晚的紫色', swatch: ['#231d40', '#f6f1ff', '#ffb84d'], dark: true },
];

/** In the order they are offered: what follows the system, the light ones, the dark ones. */
export const THEME_GROUPS: { title: string; items: ThemeInfo[] }[] = [
  { title: '亮色', items: THEMES.filter((t) => !t.dark && t.id !== 'system') },
  { title: '暗色', items: THEMES.filter((t) => t.dark) },
];

let mql: MediaQueryList | null = null;
let listener: (() => void) | null = null;

export function resolveTheme(mode: ThemeMode): ThemeId {
  if (mode !== 'system') return THEMES.some((t) => t.id === mode) ? (mode as ThemeId) : 'light';
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export type PageTone = 'soft' | 'night' | 'paper';

/** How the PDF page looks inside a dark interface (no effect in light themes). */
export function applyPageTone(tone: PageTone | undefined): void {
  document.documentElement.dataset.pageTone = tone === 'night' || tone === 'paper' ? tone : 'soft';
}

/** 电子墨水 theme: pages in greyscale on paper (default) or in their own colours. */
export function applyEinkPages(mode: string | undefined): void {
  document.documentElement.dataset.einkPages = mode === 'color' ? 'color' : 'gray';
}

export function applyTheme(mode: ThemeMode): void {
  const root = document.documentElement;
  if (mql && listener) mql.removeEventListener('change', listener);
  const set = () => {
    const id = resolveTheme(mode);
    if (root.dataset.theme && root.dataset.theme !== id) {
      // a new theme arrives whole: nothing animates while the colours change (motion.css)
      root.classList.add('theme-switching');
      window.setTimeout(() => root.classList.remove('theme-switching'), 60);
    }
    root.dataset.theme = id;
    root.dataset.scheme = THEMES.find((t) => t.id === id)?.dark ? 'dark' : 'light';
    // the browser's own chrome (title bar of an installed app, mobile address bar) takes the page colour
    window.requestAnimationFrame(() => {
      const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
      const meta = document.querySelector('meta[name="theme-color"]');
      if (bg && meta) meta.setAttribute('content', bg);
    });
  };
  mql = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  listener = set;
  if (mode === 'system' && mql) mql.addEventListener('change', listener);
  set();
}

const LAST_KEY = 'pdftr.theme.last';
const isDark = (mode: ThemeMode) => !!THEMES.find((t) => t.id === resolveTheme(mode))?.dark;

function lastThemes(): { light?: ThemeMode; dark?: ThemeMode } {
  try {
    return (JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}') as { light?: ThemeMode; dark?: ThemeMode } | null) ?? {};
  } catch {
    return {};
  }
}

/** The light and the dark theme used last, for Shift+D. */
export function rememberTheme(mode: ThemeMode): void {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ ...lastThemes(), [isDark(mode) ? 'dark' : 'light']: mode }));
  } catch {
    /* private window: Shift+D goes to the default ones */
  }
}

/** Shift+D: to the dark theme used last, and back to the light one it came from. */
export function nextTheme(cur: ThemeMode): ThemeMode {
  const to = isDark(cur) ? 'light' : 'dark';
  const last = lastThemes()[to];
  // 跟随系统 may show the other scheme by now
  return last && THEMES.some((t) => t.id === last) && isDark(last) === (to === 'dark') ? last : to;
}
