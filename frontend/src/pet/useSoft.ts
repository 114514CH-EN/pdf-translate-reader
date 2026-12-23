import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import { pointerNow, SoftBody, type Soft } from './soft';

/** Puts what sits on its head where the head is now (px, degrees). */
export function seatHat(hat: HTMLElement | null | undefined, x: number, y: number, deg: number): void {
  if (!hat) return;
  hat.style.translate = `calc(-50% + ${x.toFixed(1)}px) ${y.toFixed(1)}px`;
  hat.style.rotate = `${deg.toFixed(1)}deg`;
}

/** the theme for e-ink screens promises no animation, and the system can ask for none */
export function wantsStill(): boolean {
  try {
    return document.documentElement.dataset.theme === 'eink' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * Runs the springs of one body and calls `draw` whenever there is something to draw: every
 * frame while it moves, 30 a second while its eyes follow the pointer or it does something,
 * 15 while it only breathes, 10 in its sleep or behind another window, none when hidden.
 */
export function useSoft(
  /** the element that moves about on the screen */
  host: RefObject<HTMLElement | null>,
  size: number,
  pace: 'busy' | 'awake' | 'asleep',
  draw: (s: Soft, body: SoftBody) => void,
): MutableRefObject<SoftBody> {
  const body = useRef<SoftBody>(null as unknown as SoftBody);
  if (!body.current) body.current = new SoftBody();
  const cur = useRef({ size, pace, draw });
  cur.current = { size, pace, draw };
  useEffect(() => {
    let raf = 0;
    let timer = 0;
    let last = 0;
    const next = (wait: number) => {
      // between two drawings at rest nothing is asked of the browser, not even an empty frame
      if (wait <= 16) raf = requestAnimationFrame(frame);
      else timer = window.setTimeout(() => (raf = requestAnimationFrame(frame)), wait - 8);
    };
    const frame = (now: number) => {
      const el = host.current;
      if (document.hidden || !el) {
        last = 0;
        next(400);
        return;
      }
      const { size, pace, draw } = cur.current;
      const r = el.getBoundingClientRect();
      const dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
      last = now;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const s = body.current.step(dt, cx, window.innerHeight - cy, pace === 'asleep' ? null : pointerNow(), { x: cx, y: cy - size * 0.1 }, size);
      draw(s, body.current);
      next(body.current.busy() ? 0 : pace === 'busy' ? 32 : pace === 'asleep' || !document.hasFocus() ? 100 : pointerNow(900) ? 32 : 66);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [host]);
  return body;
}
