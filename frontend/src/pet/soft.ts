/**
 * What makes the body soft: a few springs that follow how the pet moves on screen.
 *
 * Nothing tells them *why* it moves. Dragged, thrown, walking, carried along by a page that
 * scrolls — they only see its position change and answer the way something soft would: the
 * top lags behind, a landing squeezes it, and it takes a moment to come to rest.
 */

export interface Soft {
  /** how far the top hangs over its feet, −1…1 (+ = to the right) */
  lean: number;
  /** stretched (+) or squeezed (−), −1…1 */
  stretch: number;
  /** a wobble that runs through it after a knock */
  jelly: number;
  /** where it looks, −1…1 each way (+ = right, up) */
  lookX: number;
  lookY: number;
  /** seconds, for everything that goes by itself */
  t: number;
  /** px/s along the floor */
  speed: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

export class SoftBody {
  readonly s: Soft = { lean: 0, stretch: 0, jelly: 0, lookX: 0, lookY: 0, t: 0, speed: 0 };
  private leanV = 0;
  private stretchV = 0;
  private jellyV = 0;
  private x = NaN;
  private y = NaN;
  private vx = 0;
  private vy = 0;

  /** forget where it was: after a jump in position that was no movement */
  reset(): void {
    this.x = NaN;
    this.vx = 0;
    this.vy = 0;
  }

  /** squeeze it from outside: a pat, a hop */
  knock(power: number): void {
    this.stretchV -= 7 * power;
    this.jellyV += 9 * power;
  }

  /**
   * @param dt seconds since the last call
   * @param x  its centre, px; @param y its feet, px from the bottom
   * @param at the pointer, or null
   * @param size edge length, px: a big one is as soft as a small one
   */
  step(dt: number, x: number, y: number, at: { x: number; y: number } | null, head: { x: number; y: number }, size: number): Soft {
    const s = this.s;
    s.t += dt;
    if (dt <= 0) return s;
    if (Number.isNaN(this.x) || Math.abs(x - this.x) > 600 || Math.abs(y - this.y) > 600) {
      this.x = x;
      this.y = y;
      this.vx = 0;
      this.vy = 0;
    }
    const k = 112 / Math.max(size, 40);
    const vx = clamp(((x - this.x) / dt) * k, -2600, 2600);
    const vy = clamp(((y - this.y) / dt) * k, -2600, 2600);
    // a change of speed is a push, spread over a few frames because positions come in pixels
    const mix = 1 - Math.exp(-dt / 0.035);
    const nvx = this.vx + (vx - this.vx) * mix;
    const nvy = this.vy + (vy - this.vy) * mix;
    const ax = nvx - this.vx;
    const ay = nvy - this.vy;
    this.vx = nvx;
    this.vy = nvy;
    this.x = x;
    this.y = y;
    s.speed = nvx;

    this.leanV -= ax * 0.011;
    this.stretchV -= ay * 0.0085;
    this.jellyV += (Math.abs(ax) + Math.abs(ay)) * 0.006 * (ay > 0 ? 1 : -0.4);
    const h = Math.min(dt, 1 / 30);
    for (let i = 0; i < 4; i += 1) {
      const d = h / 4;
      // at speed the top stays behind; at rest it swings back past the middle once or twice
      this.leanV += (-150 * (s.lean + clamp(nvx / 5200, -0.35, 0.35)) - 8.5 * this.leanV) * d;
      this.stretchV += (-230 * (s.stretch - clamp(Math.abs(nvy) / 9000, 0, 0.22)) - 11 * this.stretchV) * d;
      this.jellyV += (-420 * s.jelly - 8 * this.jellyV) * d;
      s.lean += this.leanV * d;
      s.stretch += this.stretchV * d;
      s.jelly += this.jellyV * d;
    }
    s.lean = clamp(s.lean, -0.9, 0.9);
    s.stretch = clamp(s.stretch, -0.55, 0.45);
    s.jelly = clamp(s.jelly, -0.8, 0.8);

    // the eyes and the head go to the pointer; far away it is only a direction
    let gx = 0;
    let gy = 0;
    if (at) {
      const dx = at.x - head.x;
      const dy = head.y - at.y;
      const far = Math.hypot(dx, dy) || 1;
      const strength = Math.min(1, far / (size * 0.9));
      gx = (dx / far) * strength;
      gy = (dy / far) * strength;
    }
    const e = 1 - Math.exp(-dt / 0.11);
    s.lookX += (gx - s.lookX) * e;
    s.lookY += (gy - s.lookY) * e;
    return s;
  }

  /** still moving enough to be worth drawing every frame */
  busy(): boolean {
    const s = this.s;
    return Math.abs(s.lean) + Math.abs(s.stretch) + Math.abs(s.jelly) > 0.012 || Math.abs(this.vx) + Math.abs(this.vy) > 4 || Math.abs(this.leanV) + Math.abs(this.stretchV) + Math.abs(this.jellyV) > 0.05;
  }
}

// ---- one pointer listener for whoever wants to look at it ----
const pointer = { x: 0, y: 0, t: 0 };
let listening = false;
export function pointerNow(maxAge = 6000): { x: number; y: number } | null {
  if (!listening) {
    listening = true;
    window.addEventListener(
      'pointermove',
      (e) => {
        pointer.x = e.clientX;
        pointer.y = e.clientY;
        pointer.t = performance.now();
      },
      { passive: true },
    );
  }
  return pointer.t && performance.now() - pointer.t < maxAge ? pointer : null;
}

/** When the next blink comes, and how far shut the eyes are (0 open … 1 shut). */
export class Blinker {
  private next = 1.6;
  private start = -1;
  private twice = false;
  at(t: number): number {
    if (this.start < 0 && t >= this.next) {
      this.start = t;
      this.twice = Math.random() < 0.16;
    }
    if (this.start < 0) return 0;
    const k = (t - this.start) / 0.17;
    if (k >= 1) {
      this.start = -1;
      this.next = t + (this.twice ? 0.09 : 2.2 + Math.random() * 3.6);
      return 0;
    }
    return Math.sin(k * Math.PI) ** 0.7;
  }
}
