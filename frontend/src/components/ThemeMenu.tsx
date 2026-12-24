import { useState } from 'react';
import { menuKeys, usePopover } from '../hooks/usePopover';
import { kb } from '../lib/keyHint';
import { THEMES, type ThemeMode } from '../lib/theme';
import { useSettingsStore } from '../stores/settings';
import { useViewStore } from '../stores/view';
import { Icon } from './Icon';

/** 主题, a press away on every page; the same list as in 设置 → 外观. */
export function ThemeMenu() {
  const [open, setOpen] = useState(false);
  const ref = usePopover<HTMLDivElement>(open, () => setOpen(false));
  const theme = (useSettingsStore((s) => s.settings.ui?.theme) as ThemeMode | undefined) ?? 'system';
  const save = useSettingsStore((s) => s.save);
  const openSettings = useViewStore((s) => s.openSettings);
  return (
    <div className="export-menu" ref={ref}>
      <button type="button" className="icon-btn" title={`主题${kb('toggleTheme')}`} aria-label="主题" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="palette" />
      </button>
      {open && (
        <div className="menu theme-menu" role="menu" onKeyDown={menuKeys}>
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              role="menuitemradio"
              aria-checked={theme === t.id}
              className={`theme-item ${theme === t.id ? 'current' : ''}`}
              onClick={() => {
                void save({ ui: { theme: t.id } });
                setOpen(false);
              }}
            >
              <span className="theme-swatch" aria-hidden="true">
                {t.swatch.map((c, i) => (
                  <i key={i} style={{ background: c }} />
                ))}
              </span>
              <span className="theme-name">
                {t.name}
                <small>{t.note}</small>
              </span>
              {theme === t.id && <Icon name="check" size={14} />}
            </button>
          ))}
          <div className="menu-sep" />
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
