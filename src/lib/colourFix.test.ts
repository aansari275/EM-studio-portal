import { describe, it, expect } from 'vitest';
import {
  TO_LINEAR, toSrgb, linToLab, labToLin, lStar, fromLStar, samplePatch, sampleQuad, robustPatch, judgeCard, cardGains,
  gentleAuto, atStrength, rugStats, matchMap, applyColour, gainLuts, isNeutralColour, findGreyCard, NO_COLOUR,
  CARD_CONFIDENT, CARD_TARGET_L, AUTO_MAX_WB, MATCH_MAX_SHIFT, type Rgb,
} from './colourFix';
import { newPx, type Px } from './photoEdit';

/** A w x h image filled by f(x, y) -> [r, g, b, a]. */
function img(w: number, h: number, f: (x: number, y: number) => [number, number, number, number]): Px {
  const p = newPx(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) p.data.set(f(x, y), (y * w + x) * 4);
  return p;
}
const at = (p: Px, x: number, y: number) => Array.from(p.data.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 4));

/** Simulates a colour cast in linear light, like a light source. */
function cast(p: Px, g: Rgb): Px {
  const o = newPx(p.width, p.height);
  for (let i = 0; i < p.data.length; i += 4) {
    for (let c = 0; c < 3; c++) o.data[i + c] = Math.round(toSrgb(TO_LINEAR[p.data[i + c]] * g[c]));
    o.data[i + 3] = p.data[i + 3];
  }
  return o;
}

/** A fake rug: a red and cream pattern with some texture. */
const rugPx = (x: number, y: number): [number, number, number] => {
  const band = Math.floor(x / 9 + y / 13) % 3;
  const n = ((x * 31 + y * 17) % 11) - 5;
  return band === 0 ? [150 + n, 40 + n, 38 + n] : band === 1 ? [210 + n, 196 + n, 170 + n] : [90 + n, 70 + n, 52 + n];
};
const GREY: [number, number, number] = [118, 118, 118];

/** A scene: textured floor, a rug in the middle, a grey card at (cx, cy) of size cw x ch. */
function scene(w: number, h: number, card = { x: 0.08, y: 0.7, w: 0.12, h: 0.09 }): Px {
  return img(w, h, (x, y) => {
    const fx = x / w, fy = y / h;
    if (fx >= card.x && fx < card.x + card.w && fy >= card.y && fy < card.y + card.h) return [...GREY, 255];
    if (fx > 0.3 && fx < 0.85 && fy > 0.15 && fy < 0.85) return [...rugPx(x, y), 255];
    const n = ((x * 13 + y * 7) % 17) - 8;
    return [170 + n, 160 + n, 150 + n, 255]; // a warm concrete floor, textured
  });
}

describe('colour spaces', () => {
  it('sRGB and linear round trip', () => {
    for (const v of [0, 1, 18, 118, 200, 255]) expect(Math.round(toSrgb(TO_LINEAR[v]))).toBe(v);
  });
  it('Lab round trips and white is L 100', () => {
    const [L, a, b] = linToLab(1, 1, 1);
    expect(L).toBeCloseTo(100, 3); expect(a).toBeCloseTo(0, 2); expect(b).toBeCloseTo(0, 2);
    const back = labToLin(...linToLab(0.2, 0.5, 0.05));
    [0.2, 0.5, 0.05].forEach((v, i) => expect(back[i]).toBeCloseTo(v, 5));
    expect(lStar(fromLStar(50))).toBeCloseTo(50, 6);
  });
});

describe('samplePatch', () => {
  it('takes the median and ignores outliers (specks, a thread)', () => {
    const p = img(40, 40, (x, y) => ((x * 7 + y) % 10 === 0 ? [255, 0, 0, 255] : [120, 110, 100, 255]));
    const s = samplePatch(p, { x: 0.5, y: 0.5 }, 6)!;
    expect(s.rgb).toEqual([120, 110, 100]);
    expect(s.unevenness).toBe(0);
  });
  it('reports blown out pixels', () => {
    const p = img(20, 20, () => [255, 252, 251, 255]);
    expect(samplePatch(p, { x: 0.5, y: 0.5 }, 4)!.clipped).toBe(1);
  });
  it('skips transparent pixels', () => {
    expect(samplePatch(img(10, 10, () => [100, 100, 100, 0]), { x: 0.5, y: 0.5 }, 3)).toBeNull();
  });
  it('sampleQuad reads inside the shrunk box only', () => {
    const p = img(50, 50, (x, y) => (x >= 10 && x < 40 && y >= 10 && y < 40 ? [100, 100, 100, 255] : [250, 0, 0, 255]));
    const q = sampleQuad(p, [{ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.2 }, { x: 0.8, y: 0.8 }, { x: 0.2, y: 0.8 }], 0.8)!;
    expect(q.rgb).toEqual([100, 100, 100]);
    expect(robustPatch(p, [])).toBeNull();
  });
});

describe('judgeCard', () => {
  const patchOf = (rgb: [number, number, number]) => samplePatch(img(9, 9, () => [...rgb, 255]), { x: 0.5, y: 0.5 }, 3);

  it('makes a cast grey card neutral in linear light and keeps its brightness', () => {
    const warm = cast(img(9, 9, () => [...GREY, 255]), [1.3, 1, 0.7]);
    const r = judgeCard(samplePatch(warm, { x: 0.5, y: 0.5 }, 3));
    if (!('fix' in r)) throw new Error('refused');
    const fixed = applyColour(warm, { gains: cardGains(r.fix, false), match: null });
    const [R, G, B] = at(fixed, 4, 4);
    expect(Math.max(R, G, B) - Math.min(R, G, B)).toBeLessThanOrEqual(1);
    // same luminance as before the fix
    const before = at(warm, 4, 4);
    const lum = (v: number[]) => 0.2126 * TO_LINEAR[v[0]] + 0.7152 * TO_LINEAR[v[1]] + 0.0722 * TO_LINEAR[v[2]];
    expect(Math.abs(lum([R, G, B]) - lum(before))).toBeLessThan(0.004);
    expect(r.fix.suggestBrightness).toBe(true);
  });

  it('fix brightness puts the card at L* 50', () => {
    const dim = cast(img(9, 9, () => [...GREY, 255]), [0.5, 0.45, 0.4]);
    const r = judgeCard(samplePatch(dim, { x: 0.5, y: 0.5 }, 3));
    if (!('fix' in r)) throw new Error('refused');
    const out = at(applyColour(dim, { gains: cardGains(r.fix, true), match: null }), 4, 4);
    const L = lStar(0.2126 * TO_LINEAR[out[0]] + 0.7152 * TO_LINEAR[out[1]] + 0.0722 * TO_LINEAR[out[2]]);
    expect(Math.abs(L - CARD_TARGET_L)).toBeLessThan(1);
  });

  it('leaves the brightness tick off for a white or very dark patch', () => {
    const white = judgeCard(patchOf([235, 233, 230]));
    const dark = judgeCard(patchOf([35, 34, 33]));
    expect('fix' in white && white.fix.suggestBrightness).toBe(false);
    expect('fix' in dark && dark.fix.suggestBrightness).toBe(false);
  });

  it('refuses a coloured, clipped, dark or textured spot', () => {
    expect(judgeCard(patchOf([180, 40, 40]))).toEqual({ refuse: 'coloured' });
    expect(judgeCard(patchOf([40, 90, 170]))).toEqual({ refuse: 'coloured' });
    expect(judgeCard(patchOf([255, 255, 255]))).toEqual({ refuse: 'clipped' });
    expect(judgeCard(patchOf([3, 3, 3]))).toEqual({ refuse: 'dark' });
    const tex = img(20, 20, (x, y) => ((x + y) % 2 ? [60, 60, 60, 255] : [160, 160, 160, 255]));
    expect(judgeCard(samplePatch(tex, { x: 0.5, y: 0.5 }, 6))).toEqual({ refuse: 'uneven' });
    expect(judgeCard(null)).toEqual({ refuse: 'empty' });
  });
});

describe('applyColour', () => {
  it('is a copy when neutral, and keeps alpha', () => {
    const p = img(4, 4, () => [10, 20, 30, 77]);
    const o = applyColour(p, NO_COLOUR);
    expect(o.data).toEqual(p.data);
    expect(o.data).not.toBe(p.data);
    expect(isNeutralColour(NO_COLOUR)).toBe(true);
    expect(at(applyColour(p, { gains: [1.2, 1, 0.9], match: null }), 0, 0)[3]).toBe(77);
  });
  it('gains act in linear light: a dark and a light grey keep the same hue shift ratio', () => {
    const [lr] = gainLuts([2, 1, 1]);
    // doubling linear light: 8 bit 100 -> about 136, not 200
    expect(lr[100]).toBe(Math.round(toSrgb(TO_LINEAR[100] * 2)));
    expect(lr[100]).toBeLessThan(150);
  });
  it('undoes a simulated cast on the whole photo, given the card', () => {
    const clean = scene(200, 150);
    const warm = cast(clean, [1.25, 1, 0.72]);
    const card = judgeCard(samplePatch(warm, { x: 0.14, y: 0.745 }));
    if (!('fix' in card)) throw new Error('refused');
    const fixed = applyColour(warm, { gains: cardGains(card.fix, false), match: null });
    // the rug's red and cream come back within a couple of levels
    for (const [x, y] of [[100, 60], [140, 90], [80, 100]]) {
      const a = at(clean, x, y), b = at(fixed, x, y);
      for (let c = 0; c < 3; c++) expect(Math.abs(a[c] - b[c])).toBeLessThanOrEqual(3);
    }
  });
});

describe('gentleAuto', () => {
  it('moves towards neutral, within the caps, and does nothing at strength 0', () => {
    const warm = cast(scene(160, 120), [1.25, 1, 0.75]);
    const e = gentleAuto(warm);
    expect(e.gains[0]).toBeLessThan(e.gains[2]); // pulls red down relative to blue
    for (const g of e.wb) { expect(g).toBeLessThanOrEqual(AUTO_MAX_WB * 1.2); expect(g).toBeGreaterThanOrEqual(1 / (AUTO_MAX_WB * 1.2)); }
    expect(atStrength(e.gains, 0)).toEqual([1, 1, 1]);
    const half = atStrength([4, 1, 0.25], 0.5);
    expect(half[0]).toBeCloseTo(2); expect(half[2]).toBeCloseTo(0.5);
  });
  it('a neutral, well exposed photo is left almost alone', () => {
    const p = img(60, 40, (x, y) => { const v = 40 + ((x * 3 + y * 5) % 200); return [v, v, v, 255]; });
    const e = gentleAuto(p);
    for (const g of e.wb) expect(Math.abs(g - 1)).toBeLessThan(0.02);
  });
  it('never changes saturation of a neutral pixel (gains only)', () => {
    const p = img(4, 4, () => [128, 128, 128, 255]);
    const o = applyColour(p, { gains: [1.1, 1.1, 1.1], match: null });
    const [r, g, b] = at(o, 1, 1);
    expect(r).toBe(g); expect(g).toBe(b);
  });
});

describe('match to the main photo', () => {
  it('measures the middle, or the cutout when there is one', () => {
    const p = img(40, 40, (x, y) => (x >= 10 && x < 30 && y >= 10 && y < 30 ? [200, 50, 50, 255] : [0, 0, 255, 255]));
    const s = rugStats(p);
    expect(s.region).toBe('centre');
    expect(s.mean[1]).toBeGreaterThan(40); // red: a* positive
    // a cutout: blue floor made see through, the rug runs off centre to the right edge
    const cut = img(40, 40, (x) => (x < 20 ? [0, 0, 255, 0] : [200, 50, 50, 255]));
    const c = rugStats(cut);
    expect(c.region).toBe('cutout');
    expect(c.mean[1]).toBeGreaterThan(40);
    expect(c.sd[1]).toBeLessThan(0.01); // only the red rug was measured
  });
  it('pulls a second photo towards the main one, gently and within the caps', () => {
    const main = scene(160, 120);
    const second = cast(scene(160, 120), [1.15, 1, 0.8]);
    const to = rugStats(main), from = rugStats(second);
    const full = rugStats(applyColour(second, { gains: [1, 1, 1], match: matchMap(from, to, 1) }));
    const half = rugStats(applyColour(second, { gains: [1, 1, 1], match: matchMap(from, to, 0.5) }));
    const dist = (a: typeof to) => Math.hypot(a.mean[0] - to.mean[0], a.mean[1] - to.mean[1], a.mean[2] - to.mean[2]);
    expect(dist(full)).toBeLessThan(dist(from) * 0.35);
    expect(dist(half)).toBeLessThan(dist(from));
    expect(dist(half)).toBeGreaterThan(dist(full));
    // strength 0 is untouched
    expect(applyColour(second, { gains: [1, 1, 1], match: matchMap(from, to, 0) }).data).toEqual(second.data);
  });
  it('caps the shift so a wrong main photo cannot repaint the rug', () => {
    const red = { mean: [40, 60, 40] as Rgb, sd: [10, 10, 10] as Rgb, n: 1, region: 'centre' as const };
    const blue = { mean: [40, 10, -50] as Rgb, sd: [10, 10, 10] as Rgb, n: 1, region: 'centre' as const };
    const m = matchMap(red, blue, 1);
    expect(Math.abs(red.mean[2] * m.k[2] + m.c[2] - red.mean[2])).toBeLessThanOrEqual(MATCH_MAX_SHIFT[2] + 1e-9);
  });
});

describe('findGreyCard', () => {
  it('finds a grey card on a textured floor beside a rug', () => {
    const p = scene(480, 360);
    const f = findGreyCard(p)!;
    expect(f).not.toBeNull();
    expect(f.confidence).toBeGreaterThanOrEqual(CARD_CONFIDENT);
    expect(Math.abs(f.centre.x - 0.14)).toBeLessThan(0.02);
    expect(Math.abs(f.centre.y - 0.745)).toBeLessThan(0.02);
  });
  it('finds it under a colour cast too', () => {
    const f = findGreyCard(cast(scene(480, 360), [1.3, 1, 0.7]));
    expect(f && f.confidence).toBeGreaterThanOrEqual(CARD_CONFIDENT);
  });
  it('is not confident without a card', () => {
    const p = img(480, 360, (x, y) => (x > 140 && x < 400 && y > 50 && y < 300 ? [...rugPx(x, y), 255] : [170 + ((x * 13 + y * 7) % 17) - 8, 160, 150, 255]));
    const f = findGreyCard(p);
    expect(!f || f.confidence < CARD_CONFIDENT).toBe(true);
  });
  it('is not confident on a plain smooth floor with nothing on it', () => {
    const f = findGreyCard(img(300, 200, (x, y) => [120 + Math.round(x / 30), 118, 116 + Math.round(y / 40), 255]));
    expect(!f || f.confidence < CARD_CONFIDENT).toBe(true);
  });
});
