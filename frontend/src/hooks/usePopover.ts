import { useEffect, useRef } from 'react';

/** A menu that goes away when one presses somewhere else, or Esc. Put the ref on what holds it and its button. */
export function usePopover<T extends HTMLElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null);
  const shut = useRef(close);
  shut.current = close;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) shut.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      shut.current();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  return ref;
}

/** ↑ and ↓ in a menu. */
export function menuKeys(e: React.KeyboardEvent<HTMLElement>): void {
  const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
  if (!step) return;
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('input, button:not(:disabled)'));
  if (!items.length) return;
  e.preventDefault();
  const at = items.indexOf(document.activeElement as HTMLElement);
  items[(at + step + items.length) % items.length].focus();
}
