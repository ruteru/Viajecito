import { findCard } from './cardFinder';
import { rotateRgb, rotatedImage, toOriginal, toRotated } from './rotate';
import { cropRgb, resizeRgb } from './image';

/** A FaceImage over raw RGB, like jpegImage but with no decoding. */
const rgbImage = (data, width, height) => ({
  width,
  height,
  rgb: async (maxSide) => resizeRgb(data, width, height, maxSide),
  crop: async (box, maxSide) => {
    const c = cropRgb(data, width, height, box);
    return resizeRgb(c.data, c.width, c.height, maxSide);
  },
});

let seed = 7;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

/** A table (light, a little noisy), a card of 1.585 : 1 turned by `deg` with a dark outline and some printing, and optional clutter. */
function scene({
  w = 320,
  h = 240,
  cx = 160,
  cy = 120,
  long = 170,
  deg = 0,
  clutter = false,
  table = 205,
} = {}) {
  const data = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const v = table + Math.round((rnd() - 0.5) * 8);
    data[i * 3] = data[i * 3 + 1] = data[i * 3 + 2] = v;
  }
  const put = (x, y, r, g, b) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const o = (y * w + x) * 3;
    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = b;
  };
  const short = long / 1.585;
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const rect = (rcx, rcy, rl, rs, ra, paint) => {
    const cc = Math.cos(ra);
    const ss = Math.sin(ra);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const dx = x - rcx;
        const dy = y - rcy;
        const u = dx * cc + dy * ss;
        const v = -dx * ss + dy * cc;
        if (Math.abs(u) <= rl / 2 && Math.abs(v) <= rs / 2) paint(x, y, u, v, rl, rs);
      }
  };
  if (clutter) {
    rect(32, 24, 48, 34, 0.3, (x, y) => put(x, y, 120, 90, 60)); // a book
    rect(296, 220, 36, 36, 0, (x, y) => put(x, y, 60, 60, 70)); // a box
  }
  rect(cx, cy, long, short, a, (x, y, u, v, rl, rs) => {
    const edge = Math.abs(u) > rl / 2 - 2 || Math.abs(v) > rs / 2 - 2;
    if (edge) return put(x, y, 40, 40, 40);
    const line = Math.floor((v + rs / 2) / 9) % 2 === 0 && u > -rl * 0.1 && u < rl * 0.4; // text lines
    const portrait = u < -rl * 0.15 && u > -rl * 0.45 && Math.abs(v) < rs * 0.35;
    if (line) return put(x, y, 70, 70, 80);
    if (portrait) return put(x, y, 150, 110, 100);
    put(x, y, 235, 235, 240);
  });
  return {
    data,
    w,
    h,
    corners: [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([i, j]) => [
      cx + ((i * long) / 2) * c - ((j * short) / 2) * s,
      cy + ((i * long) / 2) * s + ((j * short) / 2) * c,
    ]),
  };
}

const near = (p, q, d) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= d;
const matchesCorners = (found, want, d) =>
  want.every((p) => found.corners.some((q) => near(p, q, d)));

describe('finding the card, at any angle and with a busy background', () => {
  for (const deg of [0, 12, 25, 45, 70, 90, 135, 170]) {
    it(`finds it turned by ${deg} degrees`, () => {
      const sc = scene({ deg });
      const f = findCard(sc.data, sc.w, sc.h);
      expect(f).not.toBeNull();
      expect(matchesCorners(f, sc.corners, 9)).toBe(true);
      expect(f.complete).toBe(true);
      expect(f.aspect).toBeGreaterThan(1.4);
      expect(f.aspect).toBeLessThan(1.8);
    });
  }

  it('gives the turn that makes the card upright, so a card seen at any angle can be read', () => {
    for (const deg of [0, 20, -30, 60, 100, 200]) {
      const sc = scene({ deg });
      const f = findCard(sc.data, sc.w, sc.h);
      // the long side is horizontal after turning by `rotation`, up to a half turn
      const turned = ((((deg * Math.PI) / 180 + f.rotation) % Math.PI) + Math.PI) % Math.PI;
      const off = Math.min(turned, Math.PI - turned);
      expect(off).toBeLessThan(0.08);
    }
  });

  it('picks the card among other rectangles on the table', () => {
    const sc = scene({ deg: 18, clutter: true });
    const f = findCard(sc.data, sc.w, sc.h);
    expect(f).not.toBeNull();
    expect(matchesCorners(f, sc.corners, 9)).toBe(true);
  });

  it('says when the card is not all in the picture', () => {
    const sc = scene({ cx: 300, cy: 120, deg: 0 });
    const f = findCard(sc.data, sc.w, sc.h);
    expect(f === null || f.complete === false).toBe(true);
  });

  it('finds nothing on an empty table', () => {
    const sc = scene({ long: 1 });
    expect(findCard(sc.data, sc.w, sc.h)).toBeNull();
  });
});

describe('turning a picture by any angle', () => {
  const W = 60;
  const H = 40;
  const base = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3;
      base[o] = x * 4;
      base[o + 1] = y * 6;
      base[o + 2] = x > 40 && y < 15 ? 255 : 0; // a blue marker in the top right corner
    }

  it('a quarter turn moves the top right corner to the bottom right', () => {
    const r = rotateRgb(base, W, H, Math.PI / 2);
    expect([r.width, r.height]).toEqual([H, W]);
    const o = ((r.height - 3) * r.width + (r.width - 3)) * 3; // bottom right of the turned picture
    expect(r.data[o + 2]).toBe(255);
  });

  it('turning and turning back gives the picture again', () => {
    const a = rotateRgb(base, W, H, 0.6);
    const b = rotateRgb(a.data, a.width, a.height, -0.6);
    const x0 = Math.floor((b.width - W) / 2);
    const y0 = Math.floor((b.height - H) / 2);
    let diff = 0;
    for (let y = 8; y < H - 8; y++)
      for (let x = 8; x < W - 8; x++)
        diff += Math.abs(b.data[((y0 + y) * b.width + x0 + x) * 3] - base[(y * W + x) * 3]);
    expect(diff / ((H - 16) * (W - 16))).toBeLessThan(8);
  });

  it('maps points between the original and the turned picture both ways', () => {
    const img = { width: W, height: H };
    for (const th of [0.3, 1.2, 2.5, -0.9]) {
      const p = [17, 11];
      const q = toRotated(th, img, p);
      const back = toOriginal(th, img, q);
      expect(near(back, p, 1e-6)).toBe(true);
    }
  });

  it('a crop of the turned picture is what turning the whole picture and cropping gives', async () => {
    const th = 0.5;
    const img = rgbImage(base, W, H);
    const rot = rotatedImage(img, th);
    const whole = rotateRgb(base, W, H, th);
    expect([rot.width, rot.height]).toEqual([whole.width, whole.height]);
    const box = { x: 12, y: 10, w: 30, h: 20 };
    const crop = await rot.crop(box, 100);
    const ref = cropRgb(whole.data, whole.width, whole.height, box);
    let diff = 0;
    for (let i = 0; i < ref.data.length; i++) diff += Math.abs(crop.data[i] - ref.data[i]);
    expect(crop.width).toBe(30);
    expect(diff / ref.data.length).toBeLessThan(10);
  });
});

describe('what is handed to the detector after turning', () => {
  it('never exceeds the size the detector takes, at any angle', async () => {
    const { turnedForDetection } = require('./document');
    const { rotatedImage: rot } = require('./rotate');
    const W = 640;
    const H = 480;
    const data = new Uint8Array(W * H * 3).fill(120);
    for (const deg of [0, 20, 45, 63, 90, 135, 200]) {
      const t = turnedForDetection({ data, width: W, height: H }, (deg * Math.PI) / 180);
      expect(Math.max(t.width, t.height)).toBeLessThanOrEqual(640);
      const img = rot(rgbImage(data, W, H), (deg * Math.PI) / 180);
      const r = await img.rgb(640);
      expect(Math.max(r.width, r.height)).toBeLessThanOrEqual(640); // the failure seen on a phone: picture larger than the detector input
    }
  });
});

describe('the profile photo', () => {
  const { portraitOf, portraitRegion, matteBackground, PORTRAIT } = require('./portrait');
  const { decodeJpeg } = require('./image');
  const W = 400;
  const H = 500;
  const bg = PORTRAIT.background;
  const room = () => {
    const d = new Uint8Array(W * H * 3);
    for (let i = 0; i < W * H; i++) {
      d[i * 3] = 20; // a dark red room
      d[i * 3 + 1] = 90;
      d[i * 3 + 2] = 160;
    }
    return d;
  };
  const face = { x: 150, y: 140, w: 100, h: 125 };

  it('takes the room out and keeps the face and the shoulders', async () => {
    const jpg = await portraitOf(rgbImage(room(), W, H), face, 24 * 1024);
    expect(jpg).not.toBeNull();
    expect(jpg.length).toBeLessThanOrEqual(24 * 1024);
    const p = decodeJpeg(jpg);
    expect([p.width, p.height]).toEqual([PORTRAIT.width, PORTRAIT.height]);
    const px = (x, y) => [...p.data.subarray((y * p.width + x) * 3, (y * p.width + x) * 3 + 3)];
    const near3 = (a, b, d) => a.every((v, i) => Math.abs(v - b[i]) <= d);
    expect(near3(px(4, 4), bg, 14)).toBe(true); // the corners are background
    expect(near3(px(p.width - 5, 6), bg, 14)).toBe(true);
    expect(near3(px(Math.round(p.width / 2), Math.round(p.height * 0.42)), [20, 90, 160], 30)).toBe(
      true,
    ); // the face is kept
  });

  it('puts the face in the upper middle of a 4 : 5 portrait', () => {
    const r = portraitRegion(face);
    expect(r.w / r.h).toBeCloseTo(0.8, 5);
    expect(face.x + face.w / 2).toBeCloseTo(r.x + r.w / 2, 5);
    expect(face.y + face.h / 2).toBeLessThan(r.y + r.h / 2);
  });

  it('copes with a face at the edge of the picture and with a photo that has to be small', async () => {
    const edge = await portraitOf(
      rgbImage(room(), W, H),
      { x: 5, y: 10, w: 100, h: 125 },
      24 * 1024,
    );
    expect(edge).not.toBeNull();
    const tiny = await portraitOf(rgbImage(room(), W, H), face, 3 * 1024);
    expect(tiny === null || tiny.length <= 3 * 1024).toBe(true);
  });

  it('matte leaves a picture without the ovals untouched at the centre', () => {
    const d = room();
    matteBackground(d, W, H, face);
    const c = ((140 + 60) * W + 200) * 3;
    expect([d[c], d[c + 1], d[c + 2]]).toEqual([20, 90, 160]);
    expect([d[0], d[1], d[2]]).toEqual(bg);
  });
});

describe('encoding a JPEG on a phone, which has no Buffer', () => {
  it('works with Buffer hidden, and leaves things as they were', () => {
    const { encodeJpeg, decodeJpeg } = require('./image');
    const saved = globalThis.Buffer;
    globalThis.Buffer = undefined;
    delete globalThis.Buffer;
    try {
      const w = 16;
      const h = 16;
      const rgba = new Uint8Array(w * h * 4).fill(200);
      const jpg = encodeJpeg({ data: rgba, width: w, height: h }, 80);
      expect(jpg).toBeInstanceOf(Uint8Array);
      expect(typeof globalThis.Buffer).toBe('undefined'); // nothing left behind
      globalThis.Buffer = saved;
      expect(decodeJpeg(jpg).width).toBe(w);
    } finally {
      globalThis.Buffer = saved;
    }
  });
});
