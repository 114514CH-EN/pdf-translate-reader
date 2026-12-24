import { useState } from 'react';
import { comboFromEvent, comboLabel, DEFAULT_SHORTCUTS, resolveShortcuts, SHORTCUT_GROUPS, SHORTCUT_LABELS, type ShortcutAction } from '../../lib/shortcuts';
import { useSettingsStore } from '../../stores/settings';
import { Row, Section } from './parts';

export function KeysPage() {
  const stored = useSettingsStore((s) => s.settings.ui?.shortcuts);
  const changeUi = useSettingsStore((s) => s.changeUi);
  const [asking, setAsking] = useState<ShortcutAction | null>(null);
  const keys = resolveShortcuts(stored);
  const all = Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[];
  const set = (next: Partial<Record<ShortcutAction, string>>) => {
    const merged = { ...keys, ...next };
    // only what differs is kept, so a later version can still change a default
    changeUi({ shortcuts: Object.fromEntries(all.filter((a) => merged[a] !== DEFAULT_SHORTCUTS[a]).map((a) => [a, merged[a]])) });
  };
  const rival = (a: ShortcutAction) => (keys[a] ? all.find((b) => b !== a && keys[b].toLowerCase() === keys[a].toLowerCase()) : undefined);
  const changed = all.some((a) => keys[a] !== DEFAULT_SHORTCUTS[a]);
  return (
    <>
      <p className="set-lead">
        点一个键，再按新的组合。按 Backspace 停用，按 Esc 不改。
        <button type="button" className="btn btn-sm" disabled={!changed} onClick={() => changeUi({ shortcuts: {} })}>
          全部恢复默认
        </button>
      </p>
      {SHORTCUT_GROUPS.map((g) => (
        <Section key={g.title} title={g.title}>
          {g.items.map((a) => {
            const other = rival(a);
            return (
              <Row key={a} id={`key-${a}`} label={SHORTCUT_LABELS[a]} note={other ? <em className="set-clash">{`和「${SHORTCUT_LABELS[other]}」用了同一个键，只有一个会起作用`}</em> : undefined}>
                {keys[a] !== DEFAULT_SHORTCUTS[a] && (
                  <button type="button" className="link-btn" title={`默认是 ${comboLabel(DEFAULT_SHORTCUTS[a])}`} onClick={() => set({ [a]: DEFAULT_SHORTCUTS[a] })}>
                    恢复
                  </button>
                )}
                <button
                  id={`set-key-${a}`}
                  type="button"
                  className={`set-kbd${asking === a ? ' shortcut-capture' : ''}${other ? ' is-clash' : ''}`}
                  aria-label={`${SHORTCUT_LABELS[a]}：${comboLabel(keys[a]) || '没有'}`}
                  onClick={() => setAsking(a)}
                  onBlur={() => setAsking((c) => (c === a ? null : c))}
                  onKeyDown={(e) => {
                    if (asking !== a) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const combo = comboFromEvent(e);
                    if (!combo) return; // so far only Ctrl, Alt or Shift
                    if (combo === 'Backspace') set({ [a]: '' });
                    else if (combo !== 'Escape') set({ [a]: combo });
                    setAsking(null);
                  }}
                >
                  {asking === a ? '请按键…' : comboLabel(keys[a]) || '没有'}
                </button>
              </Row>
            );
          })}
        </Section>
      ))}
    </>
  );
}
