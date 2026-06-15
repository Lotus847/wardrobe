import { describe, it, expect } from 'vitest';
import {
  scoreCohesionStage1,
  hexToHsv,
  hueDistanceDeg,
  isNeutral,
  fitGate,
  formalityGate,
  climateGate,
} from './index.js';

describe('@wardrobe/core barrel', () => {
  it('re-exports the cohesion public surface', () => {
    expect(typeof scoreCohesionStage1).toBe('function');
    expect(typeof hexToHsv).toBe('function');
    expect(typeof hueDistanceDeg).toBe('function');
    expect(typeof isNeutral).toBe('function');
    expect(typeof fitGate).toBe('function');
    expect(typeof formalityGate).toBe('function');
    expect(typeof climateGate).toBe('function');
  });
});
