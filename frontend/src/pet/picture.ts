/**
 * A picture the reader gave the pet, taken apart so that it can be drawn on a soft mesh:
 * every frame of a GIF / APNG / animated WebP, how long each stays, and which part of the
 * picture has something in it (cut-outs often float in a wide transparent margin).
 *
 * Fails (rejects) for whatever the browser will not let us read — a picture from another
 * site, no ImageDecoder for a moving one. The caller then shows it as a plain <img>.
 */

/** the part with something in it, as fractions of the picture (0,0 = top left) */
export interface Content {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Picture {
  width: number;
  height: number;
  frames: ImageBitmap[];
  /** ms each frame stays */
  hold: number[];
  total: number;
  content: Content;
}

/** nothing is shown larger than 200 px (400 on a sharp screen) */
const MAX_SIDE = 420;
const MAX_BYTES = 72 * 1024 * 1024;

interface DecodedFrame {
  image: CanvasImageSource & { duration: number | null; displayWidth: number; displayHeight: number; close(): void };
}
interface Decoder {
  tracks: { ready: Promise<void>; selectedTrack: { frameCount: number; animated: boolean } | null };
  completed: Promise<void>;
  decode(o: { frameIndex: number }): Promise<DecodedFrame>;
  close(): void;
}
type DecoderClass = { new (o: { data: ArrayBuffer; type: string }): Decoder; isTypeSupported(type: string): Promise<boolean> };

/** what kind of file these bytes are: the server's word for it is only the file's name */
function typeOf(b: Uint8Array): string {
  const s = String.fromCharCode(...b.subarray(0, 16));
  if (s.startsWith('\x89PNG')) return 'image/png';
  if (s.startsWith('GIF8')) return 'image/gif';
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP') return 'image/webp';
  if (s.slice(4, 12) === 'ftypavif' || s.slice(4, 12) === 'ftypavis') return 'image/avif';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (s.startsWith('BM')) return 'image/bmp';
  return '';
}

function contentOf(frames: ImageBitmap[]): Content {
  const n = 64;
  const c = document.createElement('canvas');
  c.width = n;
  c.height = n;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return { left: 0, top: 0, right: 1, bottom: 1 };
  // all frames on top of each other: it must not jump up and down between them
  const step = Math.max(1, Math.floor(frames.length / 12));
  for (let i = 0; i < frames.length; i += step) g.drawImage(frames[i], 0, 0, n, n);
  const d = g.getImageData(0, 0, n, n).data;
  let l = n;
  let t = n;
  let r = -1;
  let b = -1;
  for (let y = 0; y < n; y += 1)
    for (let x = 0; x < n; x += 1)
      if (d[(y * n + x) * 4 + 3] > 40) {
        if (x < l) l = x;
        if (x > r) r = x;
        if (y < t) t = y;
        if (y > b) b = y;
      }
  if (r < 0) return { left: 0, top: 0, right: 1, bottom: 1 };
  return { left: l / n, top: t / n, right: (r + 1) / n, bottom: (b + 1) / n };
}

function finish(frames: ImageBitmap[], hold: number[]): Picture {
  return {
    width: frames[0].width,
    height: frames[0].height,
    frames,
    hold,
    total: hold.reduce((a, b) => a + b, 0),
    content: contentOf(frames),
  };
}

const fit = (w: number, h: number, side: number) => {
  const k = Math.min(1, side / Math.max(w, h, 1));
  return { resizeWidth: Math.max(1, Math.round(w * k)), resizeHeight: Math.max(1, Math.round(h * k)), resizeQuality: 'high' as const };
};

async function viaImg(blob: Blob): Promise<ImageBitmap> {
  // SVG: createImageBitmap(blob) refuses it, an <img> draws it at any size
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || 300;
    const h = img.naturalHeight || 300;
    const k = MAX_SIDE / Math.max(w, h);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
    return await createImageBitmap(c);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function load(url: string): Promise<Picture> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const data = await blob.arrayBuffer();
  const type = typeOf(new Uint8Array(data));
  if (!type) return finish([await viaImg(blob)], [1000]);
  const ID = (window as unknown as { ImageDecoder?: DecoderClass }).ImageDecoder;
  if (ID && type !== 'image/jpeg' && type !== 'image/bmp' && (await ID.isTypeSupported(type))) {
    const dec = new ID({ data, type });
    try {
      await dec.tracks.ready;
      await dec.completed;
      const n = dec.tracks.selectedTrack?.frameCount ?? 1;
      const frames: ImageBitmap[] = [];
      const hold: number[] = [];
      let size: ReturnType<typeof fit> | null = null;
      for (let i = 0; i < n; i += 1) {
        const { image } = await dec.decode({ frameIndex: i });
        if (!size) {
          let side = MAX_SIDE;
          size = fit(image.displayWidth, image.displayHeight, side);
          while (size.resizeWidth * size.resizeHeight * 4 * n > MAX_BYTES && side > 120) {
            side *= 0.8;
            size = fit(image.displayWidth, image.displayHeight, side);
          }
        }
        frames.push(await createImageBitmap(image as unknown as ImageBitmapSource, size));
        // like the browsers do: a frame said to last 0 or 10 ms lasts 100
        const ms = (image.duration ?? 100_000) / 1000;
        hold.push(ms < 11 ? 100 : ms);
        image.close();
      }
      return finish(frames, hold);
    } finally {
      dec.close();
    }
  }
  if (type === 'image/gif' || (type === 'image/png' && /acTL/.test(new TextDecoder('latin1').decode(data.slice(0, 4096))))) throw new Error('moving picture, no decoder');
  const bm = await createImageBitmap(blob);
  const out = await createImageBitmap(bm, fit(bm.width, bm.height, MAX_SIDE));
  bm.close();
  return finish([out], [1000]);
}

const cache = new Map<string, Promise<Picture>>();
/** Loaded once per address; an address that is no longer used gives its frames back. */
export function loadPicture(url: string): Promise<Picture> {
  let p = cache.get(url);
  if (!p) {
    p = load(url);
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}
export function dropPictures(keep: string[]): void {
  // (one may still be on screen until the next is ready: the browser frees the frames after that)
  for (const url of [...cache.keys()]) if (!keep.includes(url)) cache.delete(url);
}
