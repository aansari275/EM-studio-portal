/**
 * Colour correction for the photo editor's Colour step. Pure maths on plain
 * { width, height, data } buffers (no DOM), so it runs the same in the browser
 * and in unit tests, on the ~1000px preview and on the full size render.
 *
 * Three tools, all ending in the same two operations:
 *
 * 1. Grey card. A patch is sampled where she clicks (robust median), and
 *    per channel gains in LINEAR light make it neutral. Optional exposure puts
 *    the card at mid grey (L* 50). `findGreyCard` looks for the card itself.
 * 2. Gentle auto. A cautious estimate of the cast (near grey pixels) and of
 *    exposure (keep the brightest tones just under white), scaled by a
 *    strength that starts low. Only gains: no saturation, no contrast, no
 *    sharpening.
 * 3. Match to the main photo. The rug's mean and spread in CIE Lab are pulled
 *    towards the main photo's, capped and blended by a strength.
 *
 * Gains are applied first (in linear light, so a dark colour and a light one
 * of the same hue move the same way), then the match, then the editor's own
 * Tone step.
 */

import type { Pt, Px, Quad } from './photoEdit';

export type Rgb = [number, number, number];

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

// ─── sRGB and Lab ───────────────────────────────────────────────────────────

/** sRGB 8 bit to linear 0..1. */
export const TO_LINEAR: Float64Array = (() => {
  const t = new Float64Array(256);
  for (let v = 0; v < 256; v++) {
    const c = v / 255;
    t[v] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  return t;
})();

/** Linear 0..1 to sRGB 0..255 (not rounded). */
export function toSrgb(l: number): number {
  const c = l <= 0 ? 0 : l >= 1 ? 1 : l;
  return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
}

/** A fine table for linear to sRGB, for the per pixel paths. */
const ENC_N = 4096;
const ENC: Uint8Array = (() => {
  const t = new Uint8Array(ENC_N + 1);
  for (let i = 0; i <= ENC_N; i++) t[i] = Math.round(toSrgb(i / ENC_N));
  return t;
})();
const enc = (l: number) => ENC[l <= 0 ? 0 : l >= 1 ? ENC_N : Math.round(l * ENC_N)];

/** Relative luminance of linear RGB. */
export const lumLin = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** CIE L* (0..100) of a linear luminance. */
export function lStar(y: number): number {
  return y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (24389 / 27) * y;
}
/** Linear luminance of an L*. */
export function fromLStar(L: number): number {
  return L > 8 ? Math.pow((L + 16) / 116, 3) : (L * 27) / 24389;
}

const XN = 0.95047, ZN = 1.08883;
const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
const fInv = (t: number) => (t > 6 / 29 ? t * t * t : (116 * t - 16) / (24389 / 27));

/** Linear sRGB (D65) to CIE Lab. */
export function linToLab(r: number, g: number, b: number): Rgb {
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / XN;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / ZN;
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIE Lab to linear sRGB (D65), not clamped. */
export function labToLin(L: number, a: number, bb: number): Rgb {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - bb / 200;
  const x = fInv(fx) * XN, y = fInv(fy), z = fInv(fz) * ZN;
  return [
    3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
    -0.969266 * x + 1.8760108 * y + 0.041556 * z,
    0.0556434 * x - 0.2040259 * y + 1.0572252 * z,
  ];
}

/** Lab of an 8 bit sRGB colour. */
export const srgbToLab = (r: number, g: number, b: number) => linToLab(TO_LINEAR[r], TO_LINEAR[g], TO_LINEAR[b]);

// ─── Sampling a patch ───────────────────────────────────────────────────────

export interface Patch {
  /** Robust median colour, 8 bit sRGB. */
  rgb: Rgb;
  /** The same in linear light. */
  lin: Rgb;
  /** Pixels used, after outliers were dropped. */
  n: number;
  /** Share of the patch with a channel at 250 or more (blown out). */
  clipped: number;
  /** Spread of luminance (median absolute deviation) over the median, 0..1. */
  unevenness: number;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  // a typed array sorts numerically and many times faster than a comparator sort
  const s = Float64Array.from(values).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * The robust colour of a set of pixel indices: luminance median and MAD,
 * pixels further than 3 MAD (plus a little) from the median are dropped
 * (a stray thread, a speck, a shadow edge), then the per channel median of
 * what is left. Null when there are no opaque pixels.
 */
export function robustPatch(px: Px, idx: number[]): Patch | null {
  const d = px.data;
  const opaque = idx.filter((i) => d[i * 4 + 3] >= 128);
  if (!opaque.length) return null;
  const lum = opaque.map((i) => 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]);
  const m = median(lum);
  const mad = median(lum.map((v) => Math.abs(v - m)));
  const lim = 3 * mad + 2;
  const keep = opaque.filter((_, k) => Math.abs(lum[k] - m) <= lim);
  const ch = (c: number) => median(keep.map((i) => d[i * 4 + c]));
  const rgb: Rgb = [ch(0), ch(1), ch(2)];
  let clip = 0;
  for (const i of opaque) if (d[i * 4] >= 250 || d[i * 4 + 1] >= 250 || d[i * 4 + 2] >= 250) clip++;
  // linear median per channel (the median commutes with a monotone curve)
  const lin: Rgb = rgb.map((v) => {
    const lo = Math.floor(v), hi = Math.ceil(v);
    return TO_LINEAR[lo] + (TO_LINEAR[hi] - TO_LINEAR[lo]) * (v - lo);
  }) as Rgb;
  return { rgb, lin, n: keep.length, clipped: clip / opaque.length, unevenness: m > 0 ? mad / m : 1 };
}

/** Patch radius: 1.2% of the long side, at least 3 pixels. */
export const patchRadius = (px: Px) => Math.max(3, Math.round(Math.max(px.width, px.height) * 0.012));

/** The robust colour of a small disc around `at` (fractions of the image). */
export function samplePatch(px: Px, at: Pt, radius = patchRadius(px)): Patch | null {
  const { width: w, height: h } = px;
  const cx = at.x * w, cy = at.y * h;
  const idx: number[] = [];
  for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(h - 1, Math.ceil(cy + radius)); y++) {
    for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(w - 1, Math.ceil(cx + radius)); x++) {
      if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= radius * radius) idx.push(y * w + x);
    }
  }
  return robustPatch(px, idx);
}

const inQuad = (q: Quad, x: number, y: number) => {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    const c = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
    if (c !== 0) {
      if (sign === 0) sign = Math.sign(c);
      else if (Math.sign(c) !== sign) return false;
    }
  }
  return true;
};

/** The robust colour inside a quad (fractions), shrunk about its centre by `keep` (0..1) to stay off the card's edge. */
export function sampleQuad(px: Px, quad: Quad, keep = 0.6): Patch | null {
  const { width: w, height: h } = px;
  const cx = quad.reduce((s, p) => s + p.x, 0) / 4, cy = quad.reduce((s, p) => s + p.y, 0) / 4;
  const q = quad.map((p) => ({ x: (cx + (p.x - cx) * keep) * w, y: (cy + (p.y - cy) * keep) * h })) as Quad;
  const xs = q.map((p) => p.x), ys = q.map((p) => p.y);
  const idx: number[] = [];
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(h - 1, Math.ceil(Math.max(...ys))); y++)
    for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(w - 1, Math.ceil(Math.max(...xs))); x++)
      if (inQuad(q, x + 0.5, y + 0.5)) idx.push(y * w + x);
  return robustPatch(px, idx);
}

// ─── Grey card ──────────────────────────────────────────────────────────────

/** A patch with more colour than this (CIE chroma, Lab) is not a grey thing under a cast. */
export const CARD_MAX_CHROMA = 35;
/** Over this share of blown out pixels, the patch cannot be read. */
export const CARD_MAX_CLIPPED = 0.2;
/** Darker than this (L*) there is too little signal. */
export const CARD_MIN_L = 8;
/** Bumpier than this (MAD over median luminance) it is texture, not a card. */
export const CARD_MAX_UNEVEN = 0.12;
/** Where "fix brightness" puts the card: L* 50, an 18% grey card's own value. */
export const CARD_TARGET_L = 50;
/** The brightness tick starts on only for a patch between these L* (a mid grey card). */
export const CARD_SUGGEST_L: [number, number] = [28, 72];
/** Brightness from the card never scales exposure by more than this either way. */
export const CARD_MAX_EXPOSURE = 3;

export type CardRefusal = 'coloured' | 'clipped' | 'dark' | 'uneven' | 'empty';

export interface CardFix {
  /** Linear light gains that make the patch neutral at its own luminance. */
  wb: Rgb;
  /** The extra gain (all channels) that puts the patch at CARD_TARGET_L. */
  exposure: number;
  /** The patch's L* now. */
  L: number;
  /** Lab chroma of the patch (how strong the cast is). */
  chroma: number;
  /** Start with "Also fix brightness" ticked (the patch looks like a mid grey card). */
  suggestBrightness: boolean;
}

/** What to say when a patch is refused. No dashes, plain words. */
export const REFUSAL_TEXT: Record<CardRefusal, string> = {
  coloured: 'That spot is not grey. Click on the grey card.',
  clipped: 'That spot is too bright to read. Click on the grey card.',
  dark: 'That spot is too dark to read. Click on the grey card.',
  uneven: 'That spot is not plain. Click on the middle of the grey card.',
  empty: 'There is no photo there. Click on the grey card.',
};

/** Gains for a grey card patch, or why it was refused. */
export function judgeCard(p: Patch | null): { fix: CardFix } | { refuse: CardRefusal } {
  if (!p || !p.n) return { refuse: 'empty' };
  if (p.clipped > CARD_MAX_CLIPPED || Math.max(...p.rgb) >= 250) return { refuse: 'clipped' };
  const [r, g, b] = p.lin;
  const y = lumLin(r, g, b);
  const L = lStar(y);
  if (L < CARD_MIN_L || Math.min(r, g, b) <= 1e-4) return { refuse: 'dark' };
  const [, a, bb] = linToLab(r, g, b);
  const chroma = Math.hypot(a, bb);
  if (chroma > CARD_MAX_CHROMA) return { refuse: 'coloured' };
  if (p.unevenness > CARD_MAX_UNEVEN) return { refuse: 'uneven' };
  // each channel brought to the patch's luminance: neutral, same brightness
  const wb: Rgb = [y / r, y / g, y / b];
  const exposure = clamp(fromLStar(CARD_TARGET_L) / y, 1 / CARD_MAX_EXPOSURE, CARD_MAX_EXPOSURE);
  return {
    fix: { wb, exposure, L, chroma, suggestBrightness: L >= CARD_SUGGEST_L[0] && L <= CARD_SUGGEST_L[1] },
  };
}

/** The gains a card fix applies, with or without its brightness. */
export const cardGains = (fix: CardFix, brightness: boolean): Rgb =>
  fix.wb.map((v) => v * (brightness ? fix.exposure : 1)) as Rgb;

// ─── Gentle auto ────────────────────────────────────────────────────────────

/** At full strength gentle auto moves a channel by at most this factor. */
export const AUTO_MAX_WB = 1.3;
/** At full strength gentle auto changes exposure by at most this factor. */
export const AUTO_EXPOSURE: [number, number] = [0.8, 1.6];
/** Where the brightest tones (99th percentile of the strongest channel) should end up. */
export const AUTO_TOP = 245;
/** The strength gentle auto starts at, 0..1. */
export const AUTO_START = 0.3;

export interface AutoEstimate {
  /** Full strength gains (white balance times exposure). */
  gains: Rgb;
  wb: Rgb;
  exposure: number;
  /** How the cast was judged. */
  method: 'grey' | 'average';
  note: string;
}

/** Up to `max` opaque pixel indices, evenly strided. */
function strided(px: Px, max: number): number[] {
  const n = px.width * px.height;
  const step = Math.max(1, Math.floor(n / max));
  const out: number[] = [];
  for (let i = 0; i < n; i += step) if (px.data[i * 4 + 3] >= 128) out.push(i);
  return out;
}

/**
 * A cautious white balance and exposure for the whole photo. The cast comes
 * from near grey pixels that are neither dark nor blown out (a floor, a wall,
 * paper, grey parts of the rug); with too few of them, from the average of
 * everything, at half the reach. Exposure keeps the brightest 1% just under
 * white. All capped, and meant to be used at a low strength.
 */
export function gentleAuto(px: Px): AutoEstimate {
  const d = px.data;
  const idx = strided(px, 40_000); // plenty for medians and a 1% tail; more only freezes the page
  if (!idx.length) return { gains: [1, 1, 1], wb: [1, 1, 1], exposure: 1, method: 'average', note: 'Nothing to measure.' };
  const ys = idx.map((i) => lumLin(TO_LINEAR[d[i * 4]], TO_LINEAR[d[i * 4 + 1]], TO_LINEAR[d[i * 4 + 2]]));
  const sortedY = Float64Array.from(ys).sort();
  const yLo = sortedY[Math.floor(sortedY.length * 0.05)];
  const ratios: [number[], number[], number[]] = [[], [], []];
  idx.forEach((i, k) => {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx >= 250 || ys[k] < Math.max(yLo, 0.01) || mx - mn > 0.3 * mx) return;
    ratios[0].push(TO_LINEAR[r] / ys[k]); ratios[1].push(TO_LINEAR[g] / ys[k]); ratios[2].push(TO_LINEAR[b] / ys[k]);
  });
  let wb: Rgb, method: AutoEstimate['method'], reach = AUTO_MAX_WB;
  if (ratios[0].length >= 0.02 * idx.length && ratios[0].length >= 50) {
    wb = ratios.map((r) => 1 / median(r)) as Rgb;
    method = 'grey';
  } else {
    let sr = 0, sg = 0, sb = 0;
    for (const i of idx) { sr += TO_LINEAR[d[i * 4]]; sg += TO_LINEAR[d[i * 4 + 1]]; sb += TO_LINEAR[d[i * 4 + 2]]; }
    const y = lumLin(sr, sg, sb);
    wb = [y / Math.max(sr, 1e-9), y / Math.max(sg, 1e-9), y / Math.max(sb, 1e-9)];
    method = 'average';
    reach = Math.sqrt(AUTO_MAX_WB);
  }
  wb = wb.map((v) => clamp(v, 1 / reach, reach)) as Rgb;
  // keep the luminance of a grey where it was after the caps
  const k = 1 / lumLin(wb[0], wb[1], wb[2]);
  wb = wb.map((v) => v * k) as Rgb;
  // exposure: the brightest 1% (strongest channel, after white balance) to AUTO_TOP
  const tops = Float64Array.from(idx, (i) => Math.max(TO_LINEAR[d[i * 4]] * wb[0], TO_LINEAR[d[i * 4 + 1]] * wb[1], TO_LINEAR[d[i * 4 + 2]] * wb[2]));
  tops.sort();
  const top = tops[Math.min(tops.length - 1, Math.floor(tops.length * 0.99))];
  const exposure = clamp(top > 0 ? TO_LINEAR[AUTO_TOP] / top : 1, AUTO_EXPOSURE[0], AUTO_EXPOSURE[1]);
  return {
    gains: wb.map((v) => v * exposure) as Rgb, wb, exposure, method,
    note: method === 'grey' ? 'Balanced on the grey and white parts of the photo.' : 'Few grey parts found, so only a light correction.',
  };
}

/** Gains at a strength (0..1), on a log scale: 0 = none, 1 = all of it. */
export const atStrength = (g: Rgb, s: number): Rgb => g.map((v) => Math.pow(v, clamp(s, 0, 1))) as Rgb;

// ─── Match to the main photo ────────────────────────────────────────────────

export interface LabStats {
  mean: Rgb;
  sd: Rgb;
  n: number;
  /** Which pixels were measured. */
  region: 'cutout' | 'centre';
}

/** The middle of the frame, used as "the rug" when there is no cutout: the central 50% each way. */
export const CENTRE: [number, number] = [0.25, 0.75];

/**
 * Mean and spread in Lab of the rug: the cutout's solid pixels when the photo
 * has transparency, else the middle of the frame.
 */
export function rugStats(px: Px, gains: Rgb = [1, 1, 1]): LabStats {
  const { width: w, height: h, data: d } = px;
  let cutout = false;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 255) { cutout = true; break; }
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 120_000)));
  const s = [0, 0, 0], s2 = [0, 0, 0];
  let n = 0;
  const x0 = cutout ? 0 : Math.floor(w * CENTRE[0]), x1 = cutout ? w : Math.ceil(w * CENTRE[1]);
  const y0 = cutout ? 0 : Math.floor(h * CENTRE[0]), y1 = cutout ? h : Math.ceil(h * CENTRE[1]);
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const i = (y * w + x) * 4;
      if (cutout && d[i + 3] < 200) continue;
      const lab = linToLab(
        Math.min(1, TO_LINEAR[d[i]] * gains[0]), Math.min(1, TO_LINEAR[d[i + 1]] * gains[1]), Math.min(1, TO_LINEAR[d[i + 2]] * gains[2])
      );
      for (let c = 0; c < 3; c++) { s[c] += lab[c]; s2[c] += lab[c] * lab[c]; }
      n++;
    }
  }
  if (!n) return { mean: [50, 0, 0], sd: [1, 1, 1], n: 0, region: cutout ? 'cutout' : 'centre' };
  const mean = s.map((v) => v / n) as Rgb;
  const sd = s2.map((v, c) => Math.sqrt(Math.max(0, v / n - mean[c] * mean[c]))) as Rgb;
  return { mean, sd, n, region: cutout ? 'cutout' : 'centre' };
}

/** Caps that keep a match gentle, whatever the strength. */
export const MATCH_MAX_SHIFT: Rgb = [20, 15, 15];
export const MATCH_SPREAD: [number, number] = [0.85, 1.15];
/** The strength a match starts at, 0..1. */
export const MATCH_START = 0.35;

export interface MatchMap {
  /** Per Lab channel: out = x * k + c, before blending. */
  k: Rgb;
  c: Rgb;
  strength: number;
}

/** The per channel Lab map that moves `from`'s mean and spread towards `to`'s. */
export function matchMap(from: LabStats, to: LabStats, strength: number): MatchMap {
  const k = [0, 1, 2].map((c) => clamp(to.sd[c] / Math.max(from.sd[c], 0.5), MATCH_SPREAD[0], MATCH_SPREAD[1])) as Rgb;
  const shift = [0, 1, 2].map((c) => clamp(to.mean[c] - from.mean[c], -MATCH_MAX_SHIFT[c], MATCH_MAX_SHIFT[c]));
  // out = (x - mFrom) * k + mFrom + shift
  const c = [0, 1, 2].map((i) => from.mean[i] + shift[i] - from.mean[i] * k[i]) as Rgb;
  return { k, c, strength: clamp(strength, 0, 1) };
}

/** How far apart two rugs' colours are (CIE76 on the means), for a short note. */
export const meanDistance = (a: LabStats, b: LabStats) =>
  Math.hypot(a.mean[0] - b.mean[0], a.mean[1] - b.mean[1], a.mean[2] - b.mean[2]);

// ─── Applying ───────────────────────────────────────────────────────────────

export interface ColourOps {
  /** Linear light gains, 1 = untouched. */
  gains: Rgb;
  match: MatchMap | null;
}

export const NO_COLOUR: ColourOps = { gains: [1, 1, 1], match: null };

export const isNeutralColour = (o: ColourOps | null | undefined) =>
  !o || (o.gains.every((g) => Math.abs(g - 1) < 1e-6) && (!o.match || o.match.strength <= 0));

/** One 8 bit table per channel for gains in linear light. */
export function gainLuts(g: Rgb): [Uint8Array, Uint8Array, Uint8Array] {
  return g.map((gain) => {
    const t = new Uint8Array(256);
    for (let v = 0; v < 256; v++) t[v] = enc(TO_LINEAR[v] * gain);
    return t;
  }) as [Uint8Array, Uint8Array, Uint8Array];
}

/** Applies the colour ops into a new buffer. Alpha is copied untouched. */
export function applyColour(src: Px, o: ColourOps | null | undefined): Px {
  const out: Px = { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) };
  if (isNeutralColour(o) || !o) return out;
  const s = src.data, d = out.data;
  const m = o.match && o.match.strength > 0 ? o.match : null;
  if (!m) {
    const [lr, lg, lb] = gainLuts(o.gains);
    for (let i = 0; i < s.length; i += 4) { d[i] = lr[s[i]]; d[i + 1] = lg[s[i + 1]]; d[i + 2] = lb[s[i + 2]]; }
    return out;
  }
  const [gr, gg, gb] = o.gains;
  const t = m.strength;
  // Many pixels share a colour; a small cache saves most of the Lab round trips.
  const cache = new Map<number, number>();
  for (let i = 0; i < s.length; i += 4) {
    const key = (s[i] << 16) | (s[i + 1] << 8) | s[i + 2];
    const hit = cache.get(key);
    if (hit !== undefined) { d[i] = hit >> 16; d[i + 1] = (hit >> 8) & 255; d[i + 2] = hit & 255; continue; }
    const r = Math.min(1, TO_LINEAR[s[i]] * gr), g = Math.min(1, TO_LINEAR[s[i + 1]] * gg), b = Math.min(1, TO_LINEAR[s[i + 2]] * gb);
    const [L, A, B] = linToLab(r, g, b);
    const L2 = L + t * (L * m.k[0] + m.c[0] - L);
    const A2 = A + t * (A * m.k[1] + m.c[1] - A);
    const B2 = B + t * (B * m.k[2] + m.c[2] - B);
    const [lr, lg, lb] = labToLin(clamp(L2, 0, 100), A2, B2);
    const R = enc(lr), G = enc(lg), Bv = enc(lb);
    d[i] = R; d[i + 1] = G; d[i + 2] = Bv;
    if (cache.size < 400_000) cache.set(key, (R << 16) | (G << 8) | Bv);
  }
  return out;
}

// ─── Finding the card ───────────────────────────────────────────────────────

export interface CardFind {
  /** The card's corners, fractions of the image: top left, top right, bottom right, bottom left (roughly). */
  quad: Quad;
  centre: Pt;
  /** 0..1. Only shown at or above CARD_CONFIDENT. */
  confidence: number;
  /** Share of the frame it covers. */
  area: number;
}

/** Below this the found box is not offered; she clicks instead. */
export const CARD_CONFIDENT = 0.6;
/** Working size for the search, long side. */
const FIND_SIDE = 480;

/**
 * Looks for a grey card: a plain (very even), low colour, mid brightness
 * region that is roughly rectangular, between 0.15% and 12% of the frame, not
 * touching the edge, and clearly different from what is around it. Returns
 * the best candidate with a confidence, or null. It never applies anything.
 */
export function findGreyCard(px: Px): CardFind | null {
  // 1. a small copy (box average)
  const k = Math.min(1, FIND_SIDE / Math.max(px.width, px.height));
  const w = Math.max(1, Math.round(px.width * k)), h = Math.max(1, Math.round(px.height * k));
  const R = new Float32Array(w * h), G = new Float32Array(w * h), B = new Float32Array(w * h), A = new Float32Array(w * h);
  const cnt = new Float32Array(w * h);
  const sd = px.data;
  for (let y = 0; y < px.height; y++) {
    const ty = Math.min(h - 1, Math.floor(y * k));
    for (let x = 0; x < px.width; x++) {
      const t = ty * w + Math.min(w - 1, Math.floor(x * k));
      const i = (y * px.width + x) * 4;
      R[t] += sd[i]; G[t] += sd[i + 1]; B[t] += sd[i + 2]; A[t] += sd[i + 3]; cnt[t]++;
    }
  }
  const lum = new Float32Array(w * h);
  for (let t = 0; t < w * h; t++) {
    const c = cnt[t] || 1;
    R[t] /= c; G[t] /= c; B[t] /= c; A[t] /= c;
    lum[t] = 0.2126 * R[t] + 0.7152 * G[t] + 0.0722 * B[t];
  }
  // 2. local evenness: standard deviation of luminance over a 5x5 window
  const rad = 2;
  const localSd = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0, s2 = 0, n = 0;
      for (let dy = -rad; dy <= rad; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -rad; dx <= rad; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const v = lum[yy * w + xx];
          s += v; s2 += v * v; n++;
        }
      }
      localSd[y * w + x] = Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
    }
  }
  // 3. candidate pixels: even, mid brightness, low colour, not blown, opaque
  const cand = new Uint8Array(w * h);
  for (let t = 0; t < w * h; t++) {
    const mx = Math.max(R[t], G[t], B[t]), mn = Math.min(R[t], G[t], B[t]);
    if (A[t] < 250 || mx >= 245 || lum[t] < 40 || lum[t] > 215) continue;
    if (mx - mn > 0.5 * mx) continue; // loose: a grey card under a strong cast; chroma is judged per region below
    if (localSd[t] > 3.2) continue;
    cand[t] = 1;
  }
  // 4. regions of candidates with smoothly similar colour (4 neighbours)
  const label = new Int32Array(w * h).fill(-1);
  const near = (a: number, b: number) =>
    Math.abs(R[a] - R[b]) < 4 && Math.abs(G[a] - G[b]) < 4 && Math.abs(B[a] - B[b]) < 4;
  const regions: number[][] = [];
  const stack: number[] = [];
  for (let t0 = 0; t0 < w * h; t0++) {
    if (!cand[t0] || label[t0] >= 0) continue;
    const id = regions.length;
    const pts: number[] = [];
    label[t0] = id; stack.push(t0);
    while (stack.length) {
      const t = stack.pop()!;
      pts.push(t);
      const x = t % w, y = (t - x) / w;
      const nb = [x > 0 ? t - 1 : -1, x < w - 1 ? t + 1 : -1, y > 0 ? t - w : -1, y < h - 1 ? t + w : -1];
      for (const u of nb) {
        if (u < 0 || !cand[u] || label[u] >= 0 || !near(t, u)) continue;
        label[u] = id; stack.push(u);
      }
    }
    regions.push(pts);
  }
  // 5. judge each region
  const total = w * h;
  let best: (CardFind & { score: number }) | null = null;
  let second = 0;
  for (let id = 0; id < regions.length; id++) {
    const pts = regions[id];
    const area = pts.length / total;
    if (area < 0.0015 || area > 0.12 || pts.length < 40) continue;
    let mx = 0, my = 0, touches = false;
    for (const t of pts) {
      const x = t % w, y = (t - x) / w;
      mx += x; my += y;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches = true;
    }
    if (touches) continue;
    mx /= pts.length; my /= pts.length;
    // oriented box from the principal axes
    let sxx = 0, syy = 0, sxy = 0;
    for (const t of pts) {
      const x = (t % w) - mx, y = Math.floor(t / w) - my;
      sxx += x * x; syy += y * y; sxy += x * y;
    }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const ux = Math.cos(ang), uy = Math.sin(ang);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const t of pts) {
      const x = (t % w) - mx, y = Math.floor(t / w) - my;
      const u = x * ux + y * uy, v = -x * uy + y * ux;
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    const lu = u1 - u0 + 1, lv = v1 - v0 + 1;
    const fill = pts.length / (lu * lv);
    const aspect = Math.max(lu, lv) / Math.min(lu, lv);
    if (fill < 0.7 || aspect > 3) continue;
    // colour and evenness over the region
    let sr = 0, sg = 0, sb = 0, sl = 0, sl2 = 0;
    for (const t of pts) { sr += R[t]; sg += G[t]; sb += B[t]; sl += lum[t]; sl2 += lum[t] * lum[t]; }
    const n = pts.length;
    const meanL = sl / n;
    const sdL = Math.sqrt(Math.max(0, sl2 / n - meanL * meanL));
    const [, a, bb] = srgbToLab(Math.round(sr / n), Math.round(sg / n), Math.round(sb / n));
    const chroma = Math.hypot(a, bb);
    if (chroma > CARD_MAX_CHROMA) continue;
    // contrast with a ring around it
    const ring = Math.max(2, Math.round(Math.sqrt(pts.length) * 0.15));
    let rl = 0, rn = 0;
    const reach = Math.hypot(Math.max(-u0, u1), Math.max(-v0, v1)) + ring + 1;
    for (let y = Math.max(0, Math.floor(my - reach)); y <= Math.min(h - 1, Math.ceil(my + reach)); y++) {
      for (let x = Math.max(0, Math.floor(mx - reach)); x <= Math.min(w - 1, Math.ceil(mx + reach)); x++) {
        const t = y * w + x;
        if (label[t] === id) continue;
        const dx = x - mx, dy = y - my;
        const u = dx * ux + dy * uy, v = -dx * uy + dy * ux;
        const inside = u >= u0 - ring && u <= u1 + ring && v >= v0 - ring && v <= v1 + ring;
        const core = u >= u0 + 1 && u <= u1 - 1 && v >= v0 + 1 && v <= v1 - 1;
        if (!inside || core) continue;
        rl += Math.abs(lum[t] - meanL); rn++;
      }
    }
    const edge = rn ? rl / rn : 0;
    // scores, each 0..1
    const sFill = clamp((fill - 0.7) / 0.22, 0, 1);
    const sAspect = aspect <= 2 ? 1 : clamp((3 - aspect), 0, 1);
    const sChroma = clamp(1 - chroma / CARD_MAX_CHROMA, 0, 1);
    const sEven = clamp(1 - sdL / 8, 0, 1);
    const sEdge = clamp((edge - 6) / 20, 0, 1);
    const sSize = clamp(area / 0.004, 0, 1);
    const score = sFill * 0.3 + sEdge * 0.25 + sEven * 0.2 + sChroma * 0.1 + sAspect * 0.1 + sSize * 0.05;
    // hard floor on the edge and the fill: a soft blob or a patch of floor is not a card
    const conf = sEdge < 0.15 || sFill < 0.3 ? Math.min(score, 0.4) : score;
    const corners: [number, number][] = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    const quadPx = corners.map(([u, v]) => ({ x: (mx + u * ux - v * uy + 0.5) / w, y: (my + u * uy + v * ux + 0.5) / h }));
    // order the corners: top left first, clockwise on screen
    const cxF = (mx + 0.5) / w, cyF = (my + 0.5) / h;
    quadPx.sort((p, q) => Math.atan2(p.y - cyF, p.x - cxF) - Math.atan2(q.y - cyF, q.x - cxF));
    let start = 0;
    quadPx.forEach((p, i) => { if (p.x + p.y < quadPx[start].x + quadPx[start].y) start = i; });
    const quad = [0, 1, 2, 3].map((i) => quadPx[(start + i) % 4]) as Quad;
    const item = { quad, centre: { x: cxF, y: cyF }, confidence: conf, area, score: conf };
    if (!best || conf > best.score) { second = best ? best.score : second; best = item; }
    else if (conf > second) second = conf;
  }
  if (!best) return null;
  // two look alikes: not sure which is the card
  const confidence = second > 0 && best.score - second < 0.1 ? Math.min(best.score, CARD_CONFIDENT - 0.01) : best.score;
  return { quad: best.quad, centre: best.centre, confidence, area: best.area };
}
