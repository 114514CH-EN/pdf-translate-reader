/** What every settings page is made of: sections of rows, a name on the left, its control on the right. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useViewStore } from '../../stores/view';

export function Section({ title, note, children }: { title?: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="set-sec">
      {title && <h3>{title}</h3>}
      {note && <p className="set-sec-note">{note}</p>}
      <div className="set-rows">{children}</div>
    </section>
  );
}

/**
 * `id` is also what the search and links from elsewhere point at. `wide`: the control goes below the
 * name. `act`: the control is a button with a name of its own, so the text beside it is no label.
 */
export function Row({ id, label, note, wide, off, act, children }: { id: string; label: string; note?: ReactNode; wide?: boolean; off?: boolean; act?: boolean; children?: ReactNode }) {
  const wanted = useViewStore((s) => s.settingsRow === id);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!wanted) return;
    ref.current?.scrollIntoView({ block: 'center' });
    const t = window.setTimeout(() => useViewStore.setState({ settingsRow: '' }), 1800);
    return () => window.clearTimeout(t);
  }, [wanted]);
  return (
    <div ref={ref} data-row={id} className={`set-row${wide ? ' is-wide' : ''}${off ? ' is-off' : ''}${wanted ? ' is-wanted' : ''}`}>
      <div className="set-text">
        {act ? <span className="set-name">{label}</span> : <label htmlFor={`set-${id}`}>{label}</label>}
        {note && <small>{note}</small>}
      </div>
      <div className="set-ctl">{children}</div>
    </div>
  );
}

export function Switch({ id, on, onChange, disabled }: { id: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return <input id={`set-${id}`} type="checkbox" role="switch" className="set-switch" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />;
}

export function Select<T extends string | number>({ id, value, options, onChange, disabled }: { id: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <select
      id={`set-${id}`}
      value={value}
      disabled={disabled}
      onChange={(e) => {
        const hit = options.find(([v]) => String(v) === e.target.value);
        if (hit) onChange(hit[0]);
      }}
    >
      {options.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </select>
  );
}

/** Two to four short choices, all of them in sight. */
export function Choice<T extends string>({ id, label, value, options, onChange, className, disabled }: { id: string; label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; className?: string; disabled?: boolean }) {
  return (
    <div id={`set-${id}`} className={`segmented set-choice ${className ?? ''}`} role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} disabled={disabled} className={`seg-btn ${v === value ? 'active' : ''}`} onClick={() => v !== value && onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** Text is taken over when one is done with it: Enter, leaving the field, or closing the window. */
export function TextField({ id, value, onDone, className, ...rest }: { id: string; value: string; onDone: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id' | 'value' | 'onChange' | 'onBlur'>) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const now = useRef(value);
  now.current = value;
  const done = useRef(() => {});
  done.current = () => {
    const v = draft.trim();
    if (v === value) return;
    onDone(v);
    // the field shows what holds from now on: another spelling, the usual value for an empty one, no key
    window.setTimeout(() => setDraft(now.current));
  };
  useEffect(() => () => done.current(), []);
  return (
    <input
      {...rest}
      id={`set-${id}`}
      className={`set-input ${className ?? ''}`}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => done.current()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') done.current();
        else if (e.key === 'Escape' && draft !== value) {
          e.stopPropagation(); // takes back what was typed; a second Esc closes the window
          setDraft(value);
        }
      }}
    />
  );
}

/** A button that asks once more in its own place. */
export function SureButton({ text, sure, onClick, disabled, title }: { text: string; sure: string; onClick: () => void; disabled?: boolean; title?: string }) {
  const [asked, setAsked] = useState(false);
  return (
    <button
      type="button"
      className={`btn btn-sm${asked ? ' btn-danger' : ''}`}
      disabled={disabled}
      title={title}
      onBlur={() => setAsked(false)}
      onClick={() => {
        if (asked) onClick();
        setAsked(!asked);
      }}
    >
      {asked ? sure : text}
    </button>
  );
}
