import { useState } from 'react';
import { menuKeys, usePopover } from '../hooks/usePopover';
import { kb } from '../lib/keyHint';
import { THEME_GROUPS, type ThemeMode } from '../lib/theme';
import { useSettingsStore } from '../stores/settings';
import { useViewStore } from '../stores/view';
import { Icon } from './Icon';
import { ThemeCard } from './ThemeCard';

/** 主题, a press away on every page; the same list as in 设置 → 外观. */
export function ThemeMenu() {
  const [open, setOpen] = useState(false);
  const ref = usePopover<HTMLDivElement>(open, () => setOpen(false));
  const theme = (useSettingsStore((s) => s.settings.ui?.theme) as ThemeMode | undefined) ?? 'system';
  const save = useSettingsStore((s) => s.save);
  const openSettings = useViewStore((s) => s.openSettings);
  const pick = (id: ThemeMode) => {
    void save({ ui: { theme: id } });
    setOpen(false);
  };
  return (
    <div className="export-menu" ref={ref}>
      <button type="button" className="icon-btn" title={`主题${kb('toggleTheme')}`} aria-label="主题" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="palette" />
      </button>
      {open && (
        <div className="menu theme-menu" role="menu" onKeyDown={menuKeys}>
          {THEME_GROUPS.map((g) => (
            <div key={g.title} className="theme-group" role="group" aria-label={g.title}>
              {g.items.map((t) => (
                <ThemeCard key={t.id} theme={t} role="menuitemradio" on={theme === t.id} onPick={() => pick(t.id)} />
              ))}
            </div>
          ))}
          <div className="menu-sep" />
          <button type="button" role="menuitemradio" aria-checked={theme === 'system'} className="menu-item theme-system" onClick={() => pick('system')}>
            <span>跟随系统（默认亮色 / 暗色）</span>
            {theme === 'system' && <Icon name="check" size={14} />}
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => {
              setOpen(false);
              openSettings('look');
            }}
          >
            更多外观设置
          </button>
        </div>
      )}
    </div>
  );
}
