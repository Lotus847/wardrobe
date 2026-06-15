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
  if (m6) {
    const n = m6[1];
    r = parseInt(n.slice(0, 2), 16);
    g = parseInt(n.slice(2, 4), 16);
    b = parseInt(n.slice(4, 6), 16);
  } else if (m3) {
    const n = m3[1];
    r = parseInt(n[0] + n[0], 16);
    g = parseInt(n[1] + n[1], 16);
    b = parseInt(n[2] + n[2], 16);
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
