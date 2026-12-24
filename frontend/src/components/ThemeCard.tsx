import type { ThemeInfo } from '../lib/theme';
import './theme-pic.css';

/** A theme as a small page on its own desk, with its name: in the menu at the top and in the settings. */
export function ThemeCard({ theme: t, on, role, onPick }: { theme: ThemeInfo; on: boolean; role: 'radio' | 'menuitemradio'; onPick: () => void }) {
  return (
    <button type="button" role={role} aria-checked={on} className={`theme-card is-${t.id}`} title={t.note} onClick={onPick}>
      <span className="theme-pic" aria-hidden="true" style={{ ['--a' as string]: t.swatch[0], ['--b' as string]: t.swatch[1], ['--c' as string]: t.swatch[2] }}>
        <i />
        <i />
        <i />
        <b />
      </span>
      <span className="theme-card-name">{t.name}</span>
    </button>
  );
}
