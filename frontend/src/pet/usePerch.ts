/**
 * Standing on the page: which ledge the pet is on (ledges.ts), going along with it when the
 * page scrolls or zooms, strolling on it, leaping from one place to another, and losing its
 * footing when the ledge goes out of sight.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { edgeOf, findLedges, type Ledge } from './ledges';

/** self: it climbed there; hand: the reader put it there; duty: it is showing something */
export type PerchBy = 'self' | 'hand' | 'duty';

interface Perch {
  ledge: Ledge;
  /** where its middle is, as a fraction of the ledge */
  f: number;
  by: PerchBy;
}
interface Spot {
  x: number;
  y: number;
}

export interface PerchHost {
  posRef: MutableRefObject<Spot>;
  sizeRef: MutableRefObject<number>;
  tallRef: MutableRefObject<number>;
  /** the running simulation: a leap is one too, so a hand can catch it in mid-air */
  simRef: MutableRefObject<number>;
  place: (p: Spot) => void;
  moveFast: (p: Spot, angle?: number | null) => void;
  setHeading: (h: 'left' | 'right') => void;
  setWalking: (on: boolean) => void;
  setFlying: (on: boolean) => void;
  /** squash */
  land: (power: number) => void;
  /** it has lost its footing: let it drop from where it is, past everything */
  fall: () => void;
  floor: number;
}

const LEAP_G = 2700;
const CROUCH = 0.13;

export function usePerch(host: PerchHost) {
  const H = useRef(host);
  H.current = host;
  const perch = useRef<Perch | null>(null);
  const [perched, setPerched] = useState<PerchBy | null>(null);
  const [leaping, setLeaping] = useState(false);
  const ride = useRef(0);
  /** at rest it only looks now and then; a scroll wakes it at once */
  const nap = useRef(0);
  const goOn = useRef<() => void>(() => undefined);
  const walk = useRef<{ to: number; done?: () => void } | null>(null);

  const leave = useCallback(() => {
    cancelAnimationFrame(ride.current);
    window.clearTimeout(nap.current);
    ride.current = 0;
    nap.current = 0;
    if (walk.current) H.current.setWalking(false);
    walk.current = null;
    perch.current = null;
    setPerched(null);
  }, []);
  useEffect(() => {
    const wake = () => {
      if (!nap.current) return;
      window.clearTimeout(nap.current);
      nap.current = 0;
      goOn.current();
    };
    window.addEventListener('scroll', wake, { capture: true, passive: true });
    window.addEventListener('resize', wake);
    return () => {
      window.removeEventListener('scroll', wake, true);
      window.removeEventListener('resize', wake);
      cancelAnimationFrame(ride.current);
      window.clearTimeout(nap.current);
    };
  }, []);

  /** The same place, drawn anew: a page that was turned, a figure React has replaced. */
  const sameAgain = useCallback((p: Perch): boolean => {
    const { posRef, sizeRef, tallRef, floor } = H.current;
    const cx = posRef.current.x + sizeRef.current / 2;
    for (const l of findLedges(floor, tallRef.current / 2)) {
      const e = l.kind === p.ledge.kind ? edgeOf(l, floor, tallRef.current / 2) : null;
      if (!e || Math.abs(e.y - posRef.current.y) > 16 || cx < e.x0 || cx > e.x1) continue;
      perch.current = { ledge: l, f: (cx - e.left) / e.width, by: p.by };
      return true;
    }
    return false;
  }, []);

  const settle = useCallback(
    (ledge: Ledge, f: number, by: PerchBy) => {
      leave();
      perch.current = { ledge, f, by };
      setPerched(by);
      let last = 0;
      let moved = performance.now();
      let stale = false;
      const frame = (now: number) => {
        const h = H.current;
        const p = perch.current;
        if (!p || h.simRef.current) {
          ride.current = 0;
          return;
        }
        nap.current = 0;
        if (now - moved < 600 || walk.current || stale) ride.current = requestAnimationFrame(frame);
        else nap.current = window.setTimeout(() => goOn.current(), 90);
        const dt = last ? Math.min((now - last) / 1000, 0.05) : 0;
        last = now;
        const size = h.sizeRef.current;
        const e = edgeOf(p.ledge, h.floor, h.tallRef.current / 2);
        const cx = e ? e.left + p.f * e.width : 0;
        if (!e || cx < e.x0 - 6 || cx > e.x1 + 6) {
          if (sameAgain(p)) return;
          const low = p.ledge.el.isConnected && window.innerHeight - (p.ledge.el.getBoundingClientRect().top + p.ledge.el.getBoundingClientRect().height * p.ledge.fy) < h.floor + 20;
          leave();
          // carried down to the bottom edge: it steps off; carried away over the top: it falls
          if (low) h.place({ x: h.posRef.current.x, y: h.floor });
          else h.fall();
          return;
        }
        if (walk.current) {
          const px = (walk.current.to - p.f) * e.width;
          const step = Math.min(Math.abs(px), size * 0.75 * dt);
          p.f += (Math.sign(px) * step) / e.width;
          if (Math.abs(px) < 1.5) {
            const { done } = walk.current;
            walk.current = null;
            h.setWalking(false);
            done?.();
          }
        }
        const x = e.left + p.f * e.width - size / 2;
        const { x: ox, y: oy } = h.posRef.current;
        if (Math.abs(x - ox) + Math.abs(e.y - oy) > 0.2) {
          h.moveFast({ x, y: e.y }, null);
          moved = now;
          stale = true;
        } else if (stale && now - moved > 140) {
          // at rest again: whatever hangs over it (words, the open bubble) follows
          stale = false;
          h.place(h.posRef.current);
        }
      };
      goOn.current = () => {
        ride.current = requestAnimationFrame(frame);
      };
      goOn.current();
    },
    [leave, sameAgain],
  );

  /** Jump in an arc. `goal` is asked on every frame: a ledge can move while it is in the air. */
  const leap = useCallback(
    (goal: () => Spot | null, done: () => void) => {
      const h = H.current;
      const to = goal();
      if (!to) return;
      leave();
      if (h.simRef.current) cancelAnimationFrame(h.simRef.current);
      const from = { ...h.posRef.current };
      const size = h.sizeRef.current;
      const top = Math.max(from.y, to.y);
      const apex = Math.min(top + Math.max(40, size * 0.45), Math.max(top + 10, window.innerHeight - size * 0.75));
      const up = Math.sqrt((2 * (apex - from.y)) / LEAP_G);
      const T = up + Math.sqrt((2 * (apex - to.y)) / LEAP_G);
      if (Math.abs(to.x - from.x) > 4) h.setHeading(to.x < from.x ? 'left' : 'right');
      h.setWalking(false);
      h.land(0.55); // it crouches
      h.place(from);
      setLeaping(true);
      h.setFlying(true);
      let t0 = 0;
      const frame = (now: number) => {
        if (!t0) t0 = now;
        const t = (now - t0) / 1000 - CROUCH;
        if (t > 0) {
          const cur = goal();
          if (!cur) {
            h.simRef.current = 0;
            setLeaping(false);
            h.fall();
            return;
          }
          if (t >= T) {
            h.simRef.current = 0;
            h.place(cur);
            h.setFlying(false);
            setLeaping(false);
            h.land(0.8);
            done();
            return;
          }
          const k = t / T;
          h.moveFast({ x: from.x + (cur.x - from.x) * k, y: from.y + LEAP_G * up * t - (LEAP_G * t * t) / 2 + (cur.y - to.y) * k });
        }
        h.simRef.current = requestAnimationFrame(frame);
      };
      h.simRef.current = requestAnimationFrame(frame);
    },
    [leave],
  );

  const spotOn = useCallback((ledge: Ledge, f: number): Spot | null => {
    const e = edgeOf(ledge, H.current.floor, H.current.tallRef.current / 2);
    return e ? { x: e.left + f * e.width - H.current.sizeRef.current / 2, y: e.y } : null;
  }, []);

  const leapOnto = useCallback(
    (ledge: Ledge, f: number, by: PerchBy, done?: () => void) =>
      leap(
        () => spotOn(ledge, f),
        () => {
          settle(ledge, f, by);
          done?.();
        },
      ),
    [leap, settle, spotOn],
  );
  const leapDown = useCallback(
    (x: number, done?: () => void) =>
      leap(
        () => ({ x, y: H.current.floor }),
        () => done?.(),
      ),
    [leap],
  );
  /** A few steps along the ledge. */
  const stroll = useCallback((rand: () => number = Math.random) => {
    const p = perch.current;
    const e = p && edgeOf(p.ledge, H.current.floor, H.current.tallRef.current / 2);
    if (!p || !e || walk.current) return;
    const half = H.current.sizeRef.current * 0.32;
    const lo = e.x0 + half;
    const hi = e.x1 - half;
    if (hi - lo < 30) return;
    const cx = e.left + p.f * e.width;
    let to = lo + rand() * (hi - lo);
    if (Math.abs(to - cx) < 40) to = cx + (cx - lo > hi - cx ? -1 : 1) * Math.min(90, Math.max(cx - lo, hi - cx));
    H.current.setHeading(to < cx ? 'left' : 'right');
    H.current.setWalking(true);
    walk.current = { to: (to - e.left) / e.width };
    if (nap.current) {
      window.clearTimeout(nap.current);
      nap.current = 0;
      goOn.current();
    }
  }, []);

  return useMemo(() => ({ perch, perched, leaping, leave, settle, leapOnto, leapDown, stroll }), [perched, leaping, leave, settle, leapOnto, leapDown, stroll]);
}
