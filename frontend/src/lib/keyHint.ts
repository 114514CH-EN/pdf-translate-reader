import { useSettingsStore } from '../stores/settings';
import { comboLabel, resolveShortcuts, type ShortcutAction } from './shortcuts';

/** The key of something, for its tooltip: "（Ctrl + F）", or nothing when it is switched off. */
export function kb(action: ShortcutAction): string {
  const combo = resolveShortcuts(useSettingsStore.getState().settings.ui?.shortcuts)[action];
  return combo ? `（${comboLabel(combo)}）` : '';
}
