/** Configurable keyboard shortcuts (stored in settings.ui.shortcuts). */

export type ShortcutAction =
  | 'prevPage'
  | 'nextPage'
  | 'toggleMode'
  | 'cyclePanes'
  | 'toggleEdit'
  | 'translateDoc'
  | 'translatePage'
  | 'zoomIn'
  | 'zoomOut'
  | 'fitWidth'
  | 'toggleTheme'
  | 'openSettings'
  | 'search'
  | 'focusMode'
  | 'toggleThumbs'
  | 'jumpBack'
  | 'togglePaged'
  | 'library';

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  prevPage: '上一页',
  nextPage: '下一页',
  toggleMode: '切换 整页预览 / 逐句对照',
  cyclePanes: '切换 只看原文 / 双栏 / 只看译文',
  toggleEdit: '编辑 开/关',
  translateDoc: '翻译全文',
  translatePage: '翻译本页',
  zoomIn: '放大',
  zoomOut: '缩小',
  fitWidth: '适合宽度（翻页时适合整页）',
  toggleTheme: '换到暗色 / 换回亮色',
  openSettings: '打开设置',
  search: '在文档中搜索',
  focusMode: '专注阅读 开/关',
  toggleThumbs: '缩略图 开/关',
  jumpBack: '返回跳转前的位置',
  togglePaged: '切换 滚动 / 翻页',
  library: '在全部文档里搜索或提问',
};

export const DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  prevPage: 'ArrowLeft',
  nextPage: 'ArrowRight',
  toggleMode: 'M',
  cyclePanes: 'V',
  toggleEdit: 'E',
  translateDoc: 'Ctrl+Shift+T',
  translatePage: 'T',
  zoomIn: '=',
  zoomOut: '-',
  fitWidth: 'W',
  toggleTheme: 'Shift+D',
  openSettings: 'Ctrl+,',
  search: 'Ctrl+F',
  focusMode: 'F',
  toggleThumbs: 'P',
  jumpBack: 'Alt+ArrowLeft',
  togglePaged: 'B',
  library: 'Ctrl+K',
};

/** In the order they are shown (设置 → 快捷键). */
export const SHORTCUT_GROUPS: { title: string; items: ShortcutAction[] }[] = [
  { title: '翻页和查找', items: ['prevPage', 'nextPage', 'jumpBack', 'search', 'library'] },
  { title: '怎么看', items: ['toggleMode', 'cyclePanes', 'togglePaged', 'toggleThumbs', 'focusMode', 'zoomIn', 'zoomOut', 'fitWidth'] },
  { title: '翻译和编辑', items: ['translateDoc', 'translatePage', 'toggleEdit'] },
  { title: '程序', items: ['toggleTheme', 'openSettings'] },
];

const KEY_NAMES: Record<string, string> = {
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Space: '空格', Enter: 'Enter', PageUp: 'PgUp', PageDown: 'PgDn', Delete: 'Del',
};
/** "Alt+ArrowLeft" as it is written on the keyboard: "Alt + ←". */
export function comboLabel(combo: string): string {
  if (!combo) return '';
  const parts = combo === '+' ? ['+'] : combo.endsWith('++') ? [...combo.slice(0, -2).split('+'), '+'] : combo.split('+');
  return parts.map((k) => KEY_NAMES[k] ?? k).join(' + ');
}

/** Canonical combo string for a keyboard event, e.g. "Ctrl+Shift+T". null for bare modifiers. */
export function comboFromEvent(e: KeyboardEvent | React.KeyboardEvent): string | null {
  const k = e.key;
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return null;
  const key = k === ' ' ? 'Space' : k.length === 1 ? k.toUpperCase() : k;
  const mods: string[] = [];
  if (e.ctrlKey || e.metaKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  // Shift is implied by the produced character for symbols ("+" vs "="); keep it for letters/named keys
  if (e.shiftKey && (key.length > 1 || /[A-Z]/.test(key))) mods.push('Shift');
  return [...mods, key].join('+');
}

export function resolveShortcuts(stored: unknown): Record<ShortcutAction, string> {
  const out = { ...DEFAULT_SHORTCUTS };
  if (stored && typeof stored === 'object') {
    for (const [k, v] of Object.entries(stored as Record<string, unknown>)) {
      if (k in out && typeof v === 'string') out[k as ShortcutAction] = v; // '': switched off
    }
  }
  return out;
}

export function actionFor(combo: string, map: Record<ShortcutAction, string>): ShortcutAction | null {
  for (const [action, c] of Object.entries(map)) {
    if (c && c.toLowerCase() === combo.toLowerCase()) return action as ShortcutAction;
  }
  // "+" on most layouts is Shift+= → accept as zoom-in too
  if (combo === '+' && map.zoomIn === '=') return 'zoomIn';
  return null;
}

/** Actions implemented by the Toolbar (it owns translate / fit-width logic). */
export const TOOLBAR_EVENT = 'pdftr:action';
