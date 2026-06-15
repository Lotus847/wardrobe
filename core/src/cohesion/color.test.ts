import { describe, it, expect } from 'vitest';
import { hexToHsv } from './color.js';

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
