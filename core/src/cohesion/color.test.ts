import { describe, it, expect } from 'vitest';
import { hexToHsv, hueDistanceDeg, isNeutral } from './color.js';

describe('hexToHsv', () => {
  it('pure red -> h=0', () => {
    expect(hexToHsv('#FF0000')).toEqual({ h: 0, s: 1, v: 1 });
  });
  it('pure green -> h=120', () => {
    expect(hexToHsv('#00FF00')).toEqual({ h: 120, s: 1, v: 1 });
  });
  it('pure blue -> h=240', () => {
    expect(hexToHsv('#0000FF')).toEqual({ h: 240, s: 1, v: 1 });
  });
  it('black -> v=0, s=0', () => {
    expect(hexToHsv('#000000')).toEqual({ h: 0, s: 0, v: 0 });
  });
  it('white -> v=1, s=0', () => {
    expect(hexToHsv('#FFFFFF')).toEqual({ h: 0, s: 0, v: 1 });
  });
  it('navy #1B2A4A is low-V, blue-ish hue', () => {
    const hsv = hexToHsv('#1B2A4A')!;
    expect(hsv).not.toBeNull();
    expect(hsv.h).toBeGreaterThan(210);
    expect(hsv.h).toBeLessThan(230);
    expect(hsv.v).toBeLessThan(0.35);
  });
  it('is case-insensitive', () => {
    expect(hexToHsv('#ff0000')).toEqual({ h: 0, s: 1, v: 1 });
  });
  it('accepts a 3-digit shorthand #f00', () => {
    expect(hexToHsv('#f00')).toEqual({ h: 0, s: 1, v: 1 });
  });
  it('returns null on malformed hex (no #)', () => {
    expect(hexToHsv('FF0000')).toBeNull();
  });
  it('returns null on wrong length', () => {
    expect(hexToHsv('#FF00')).toBeNull();
  });
  it('returns null on non-hex chars', () => {
    expect(hexToHsv('#GG0000')).toBeNull();
  });
  it('returns null on empty string', () => {
    expect(hexToHsv('')).toBeNull();
  });
});

describe('hueDistanceDeg', () => {
  it('zero distance for identical hues', () => {
    expect(hueDistanceDeg(120, 120)).toBe(0);
  });
  it('simple non-wrapping distance', () => {
    expect(hueDistanceDeg(10, 40)).toBe(30);   // analogous
    expect(hueDistanceDeg(40, 10)).toBe(30);   // symmetric
  });
  it('complementary ~180', () => {
    expect(hueDistanceDeg(0, 180)).toBe(180);
  });
  it('WRAPS 350<->10 to 20 (not 340)', () => {
    expect(hueDistanceDeg(350, 10)).toBe(20);
    expect(hueDistanceDeg(10, 350)).toBe(20);
  });
  it('caps at 180 (never returns >180)', () => {
    expect(hueDistanceDeg(0, 200)).toBe(160);
  });
  it('wraps across the 0/360 seam', () => {
    expect(hueDistanceDeg(359, 1)).toBe(2);
  });
  it('normalizes out-of-range inputs (370 == 10)', () => {
    expect(hueDistanceDeg(370, 350)).toBe(20);
  });
});

describe('isNeutral', () => {
  const hsv = (hex: string) => hexToHsv(hex)!;
  it('black is neutral', () => { expect(isNeutral(hsv('#000000'))).toBe(true); });
  it('white is neutral', () => { expect(isNeutral(hsv('#FFFFFF'))).toBe(true); });
  it('mid grey is neutral', () => { expect(isNeutral(hsv('#808080'))).toBe(true); });
  it('navy is neutral (near-black low-V blue)', () => { expect(isNeutral(hsv('#1B2A4A'))).toBe(true); });
  it('tan/khaki is neutral', () => { expect(isNeutral(hsv('#C2B280'))).toBe(true); });
  it('olive is neutral (muted dark)', () => { expect(isNeutral(hsv('#556B2F'))).toBe(true); });
  it('bright saturated red is NOT neutral', () => { expect(isNeutral(hsv('#FF0000'))).toBe(false); });
  it('bright teal is NOT neutral', () => { expect(isNeutral(hsv('#00C0C0'))).toBe(false); });
  it('vivid magenta is NOT neutral', () => { expect(isNeutral(hsv('#E020A0'))).toBe(false); });

  // --- boundary contract (documenting the s<=0.40 and the s<=0.65 & v<=0.55 cut lines) ---
  it('s=0.40 cut line is INCLUSIVE: #FF9999 (s≈0.40, v=1) is neutral', () => {
    const c = hsv('#FF9999'); // s = 0.4000 exactly
    expect(c.s).toBeCloseTo(0.40, 4);
    expect(isNeutral(c)).toBe(true);
  });
  it('just above the s=0.40 cut line: #FF9898 (s≈0.404, v=1) is NOT neutral', () => {
    const c = hsv('#FF9898'); // s = 0.4039
    expect(c.s).toBeGreaterThan(0.40);
    expect(isNeutral(c)).toBe(false);
  });
  it('s=0.65 & v=0.55 corner is INCLUSIVE: #31318C is neutral (dark-tone branch)', () => {
    const c = hsv('#31318C'); // s = 0.6500, v = 0.5490
    expect(c.s).toBeCloseTo(0.65, 4);
    expect(c.v).toBeLessThanOrEqual(0.55);
    expect(isNeutral(c)).toBe(true);
  });
  it('just past the s=0.65 corner: #30308C (s≈0.657, v=0.55) is NOT neutral', () => {
    const c = hsv('#30308C'); // s = 0.6571, v = 0.5490
    expect(c.s).toBeGreaterThan(0.65);
    expect(c.v).toBeLessThanOrEqual(0.55);
    expect(isNeutral(c)).toBe(false);
  });
});
