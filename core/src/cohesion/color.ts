export interface Hsv {
  h: number; // degrees [0,360)
  s: number; // [0,1]
  v: number; // [0,1]
}

const HEX6 = /^#([0-9a-fA-F]{6})$/;
const HEX3 = /^#([0-9a-fA-F]{3})$/;

/** Parse '#RRGGBB' or '#RGB' to HSV. Returns null on any malformed input (never throws). */
export function hexToHsv(hex: string): Hsv | null {
  if (typeof hex !== 'string') return null;
  let r: number, g: number, b: number;
  const m6 = HEX6.exec(hex);
  const m3 = HEX3.exec(hex);
  if (m6?.[1]) {
    const n = m6[1];
    r = parseInt(n.slice(0, 2), 16);
    g = parseInt(n.slice(2, 4), 16);
    b = parseInt(n.slice(4, 6), 16);
  } else if (m3?.[1]) {
    const n = m3[1];
    const c0 = n[0]!, c1 = n[1]!, c2 = n[2]!;
    r = parseInt(c0 + c0, 16);
    g = parseInt(c1 + c1, 16);
    b = parseInt(c2 + c2, 16);
  } else {
    return null;
  }
  const rf = r / 255, gf = g / 255, bf = b / 255;
  const max = Math.max(rf, gf, bf);
  const min = Math.min(rf, gf, bf);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rf) h = 60 * (((gf - bf) / d) % 6);
    else if (max === gf) h = 60 * ((bf - rf) / d + 2);
    else h = 60 * ((rf - gf) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

/** Smallest angular distance between two hues, in [0,180]. Handles the 350<->10 wrap. */
export function hueDistanceDeg(a: number, b: number): number {
  const norm = (x: number) => ((x % 360) + 360) % 360;
  const diff = Math.abs(norm(a) - norm(b));
  return Math.min(diff, 360 - diff);
}

/**
 * Neutral = low chroma or near-black/near-white, or muted-dark earth tones.
 * Calibrated so black/white/grey/navy/tan/olive read neutral; vivid colors do not.
 *
 * Measured HSV anchors (from hexToHsv):
 *   neutral:     grey s0.00       tan  s0.34 v0.76   navy s0.64 v0.29   olive s0.56 v0.42
 *   NOT neutral: red  s1.00 v1.00 teal s1.00 v0.75   magenta s0.86 v0.88
 * The thresholds below sit in the gaps between those two clusters.
 */
export function isNeutral(hsv: Hsv): boolean {
  const { s, v } = hsv;
  if (s <= 0.18) return true;              // greys, whites, blacks (any value)
  if (s <= 0.40) return true;              // desaturated tones (e.g. tan/khaki)
  if (s <= 0.65 && v <= 0.55) return true; // muted dark earth/jewel tones (e.g. navy, olive)
  return false;
}
