/**
 * Any picture, drawn on a soft mesh (WebGL): it breathes, bends when it is swung about, is
 * squeezed when it lands, puts one foot before the other when it walks and leans its head
 * towards the pointer. The picture itself is not changed; a moving one keeps moving.
 */
import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import type { PetMood } from './PetBody';
import { loadPicture, type Content, type Picture } from './picture';
import type { SoftBody } from './soft';
import { seatHat, useSoft } from './useSoft';

/** room around the picture for it to swing into, in parts of its size */
const SIDE = 0.4;
const ABOVE = 0.34;
const BELOW = 0.14;
const NX = 20;
const NY = 28;

const VERT = `#version 300 es
in vec2 a;
uniform vec2 uPic;      // the picture's width and height, in parts of the box
uniform vec4 uContent;  // left, top, right, bottom of what is in it
uniform float uFlip, uT, uLean, uStretch, uJelly, uBreath, uStep, uPhase, uTalk;
uniform vec2 uLook;
uniform vec4 uRoom;     // side, above, below
out vec2 uv;
void main() {
  uv = a;
  float mid = (uContent.x + uContent.z) * 0.5 - 0.5;
  float W = max((uContent.z - uContent.x) * uPic.x, 0.05);
  float H = max((uContent.w - uContent.y) * uPic.y, 0.05);
  float x = (a.x - 0.5 - mid) * uPic.x * uFlip;
  float y = (uContent.w - a.y) * uPic.y;
  float h = clamp(y / H, -0.15, 1.25);

  float br = uBreath * sin(uT * 1.65);
  x *= 1.0 + 0.014 * br * smoothstep(0.08, 0.45, h) * (1.0 - smoothstep(0.55, 1.0, h));
  y *= 1.0 + 0.011 * br;
  // hair and hems: the outside of it never hangs quite still
  x += 0.007 * H * uBreath * sin(uT * 2.1 + h * 5.0 + x * 7.0) * smoothstep(0.12, 0.5, abs(x) / W);

  float s = uStretch + uTalk;
  y *= 1.0 + 0.6 * s;
  x *= 1.0 - 0.5 * s * (1.25 - 0.5 * h);
  x *= 1.0 + 0.2 * uJelly * sin(h * 6.28 + 0.5);
  y += 0.035 * H * uJelly * sin(h * 6.28);

  // walking: the feet take turns, the body goes up and down with them
  float leg = 1.0 - smoothstep(0.02, 0.34, h);
  float foot = uPhase + clamp(x * 9.0 / W, -1.57, 1.57);
  y += uStep * H * (leg * 0.085 * max(0.0, sin(foot)) + 0.022 * abs(sin(uPhase)));
  x += uStep * H * leg * 0.045 * cos(foot);

  float bend = (uLean + uStep * 0.07 * sin(uPhase)) * h * h;
  x += bend * H * 0.62;
  y -= abs(bend) * H * 0.16 * h;

  float head = smoothstep(0.45, 0.95, h);
  x += uLook.x * head * 0.032 * H;
  y += uLook.y * head * 0.018 * H;

  x += mid * uPic.x * uFlip;
  float cw = 1.0 + 2.0 * uRoom.x;
  float ch = 1.0 + uRoom.y + uRoom.z;
  gl_Position = vec4(x / cw * 2.0, (y + uRoom.z) / ch * 2.0 - 1.0, 0.0, 1.0);
}`;
const FRAG = `#version 300 es
precision mediump float;
uniform sampler2D pic;
in vec2 uv;
out vec4 c;
void main() { c = texture(pic, uv); }`;

const NAMES = ['uPic', 'uContent', 'uFlip', 'uT', 'uLean', 'uStretch', 'uJelly', 'uBreath', 'uStep', 'uPhase', 'uTalk', 'uLook', 'uRoom'] as const;

class Mesh {
  readonly gl: WebGL2RenderingContext;
  private at = {} as Record<(typeof NAMES)[number], WebGLUniformLocation | null>;
  private count = 0;
  private shown: ImageBitmap | null = null;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, powerPreference: 'low-power' });
    if (!gl) throw new Error('no WebGL');
    this.gl = gl;
    const prog = gl.createProgram();
    for (const [kind, src] of [
      [gl.VERTEX_SHADER, VERT],
      [gl.FRAGMENT_SHADER, FRAG],
    ] as const) {
      const sh = gl.createShader(kind);
      if (!sh) throw new Error('no shader');
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? 'shader');
      gl.attachShader(prog, sh);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link');
    gl.useProgram(prog);
    for (const n of NAMES) this.at[n] = gl.getUniformLocation(prog, n);

    const pts: number[] = [];
    for (let j = 0; j <= NY; j += 1) for (let i = 0; i <= NX; i += 1) pts.push(i / NX, j / NY);
    const idx: number[] = [];
    for (let j = 0; j < NY; j += 1)
      for (let i = 0; i < NX; i += 1) {
        const k = j * (NX + 1) + i;
        idx.push(k, k + 1, k + NX + 1, k + 1, k + NX + 2, k + NX + 1);
      }
    this.count = idx.length;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);
  }

  draw(frame: ImageBitmap, u: Record<string, number | number[]>) {
    const { gl } = this;
    if (gl.isContextLost()) return;
    if (this.shown !== frame) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
      gl.generateMipmap(gl.TEXTURE_2D);
      this.shown = frame;
    }
    for (const n of NAMES) {
      const v = u[n];
      const at = this.at[n];
      if (typeof v === 'number') gl.uniform1f(at, v);
      else if (v?.length === 2) gl.uniform2fv(at, v);
      else if (v) gl.uniform4fv(at, v);
    }
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0);
  }

  close() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

export function LiveArt({
  host,
  src,
  size,
  flip,
  mood,
  held,
  own,
  onReady,
  onFail,
  bodyRef,
  hatRef,
}: {
  host: RefObject<HTMLElement | null>;
  src: string;
  size: number;
  flip: boolean;
  mood: PetMood;
  /** in someone's hand, or in the air */
  held: boolean;
  /** this mood has a picture of its own, which probably moves already: less from us */
  own: boolean;
  onReady: (src: string, c: Content) => void;
  onFail: (src: string) => void;
  /** lets the pet be knocked from outside */
  bodyRef?: MutableRefObject<SoftBody | null>;
  hatRef?: RefObject<HTMLElement>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const mesh = useRef<Mesh | null>(null);
  const pic = useRef<{ src: string; p: Picture; t0: number } | null>(null);
  const cb = useRef({ onReady, onFail });
  cb.current = { onReady, onFail };
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const gait = useRef({ step: 0, phase: 0, asleep: 0, listen: 0, talk: 0, flip: flip ? -1 : 1, t: 0 });
  const body = useSoft(host, size, mood === 'sleep' ? 'asleep' : held || mood !== 'idle' ? 'busy' : 'awake', (s) => {
    const m = mesh.current;
    const now = pic.current;
    if (!m || !now) return;
    const { p } = now;
    let at = p.frames.length > 1 ? (s.t * 1000 - now.t0) % p.total : 0;
    if (at < 0) at += p.total;
    let i = 0;
    while (i < p.hold.length - 1 && at >= p.hold[i]) {
      at -= p.hold[i];
      i += 1;
    }
    const g = gait.current;
    const dt = Math.min(Math.max(s.t - g.t, 0), 0.1);
    g.t = s.t;
    const to = (v: number, goal: number, sec: number) => v + (goal - v) * (1 - Math.exp(-dt / sec));
    const soften = own ? 0.45 : 1;
    g.step = to(g.step, mood === 'walk' && !held ? soften : 0, 0.12);
    g.phase += dt * 9.5;
    g.asleep = to(g.asleep, mood === 'sleep' ? 1 : 0, 0.5);
    g.listen = to(g.listen, mood === 'listen' ? 1 : 0, 0.15);
    g.talk = to(g.talk, mood === 'talk' ? 1 : 0, 0.15);
    // turning round goes through the narrow side, like a sheet of paper
    g.flip = to(g.flip, flip ? -1 : 1, 0.055);
    const turn = Math.abs(g.flip) < 0.12 ? 0.12 * (g.flip < 0 ? -1 : 1) : g.flip;
    const k = 1 / Math.max(p.width, p.height);
    const H = (p.content.bottom - p.content.top) * p.height * k * size;
    const stretch = s.stretch - 0.09 * g.asleep * soften + 0.05 * g.listen * soften;
    const bend = s.lean + g.step * 0.07 * Math.sin(g.phase);
    seatHat(hatRef?.current, bend * H * 0.62 + s.lookX * (1 - g.asleep) * 0.032 * H, (Math.abs(bend) * 0.16 - 0.6 * stretch) * H, bend * 46);
    m.draw(p.frames[i], {
      uPic: [p.width * k, p.height * k],
      uContent: [p.content.left, p.content.top, p.content.right, p.content.bottom],
      uFlip: turn,
      uT: s.t * (1 - 0.45 * g.asleep),
      uLean: s.lean + (mood === 'think' ? 0.09 * Math.sin(s.t * 2.2) : 0) * soften,
      uStretch: stretch,
      uJelly: s.jelly,
      uBreath: (1 + 1.6 * g.asleep) * (held ? 0.3 : 1) * soften,
      uStep: g.step,
      uPhase: g.phase,
      uTalk: g.talk * soften * 0.045 * Math.sin(s.t * 13) * (0.55 + 0.45 * Math.sin(s.t * 3.1)),
      uLook: [s.lookX * (1 - g.asleep), s.lookY * (1 - g.asleep)],
      uRoom: [SIDE, ABOVE, BELOW, 0],
    });
  });
  useEffect(() => {
    if (bodyRef) bodyRef.current = body.current;
  }, [bodyRef, body]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    try {
      mesh.current = new Mesh(el);
    } catch {
      cb.current.onFail('*'); // no WebGL here: plain pictures from now on
      return;
    }
    const lost = (e: Event) => {
      e.preventDefault();
      cb.current.onFail('*');
    };
    el.addEventListener('webglcontextlost', lost);
    return () => {
      el.removeEventListener('webglcontextlost', lost);
      mesh.current?.close();
      mesh.current = null;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    loadPicture(src)
      .then((p) => {
        if (!alive) return;
        if (pic.current && pic.current.src !== src) body.current.knock(0.22); // hides the cut from one picture to the next
        pic.current = { src, p, t0: body.current.s.t * 1000 };
        cb.current.onReady(src, p.content);
      })
      .catch(() => alive && cb.current.onFail(src));
    return () => {
      alive = false;
    };
  }, [src, body]);

  const w = size * (1 + 2 * SIDE);
  const h = size * (1 + ABOVE + BELOW);
  return (
    <canvas
      ref={canvas}
      className="pet-live"
      width={Math.round(w * dpr)}
      height={Math.round(h * dpr)}
      style={{ width: w, height: h, left: -size * SIDE, bottom: -size * BELOW }}
      aria-hidden="true"
    />
  );
}
