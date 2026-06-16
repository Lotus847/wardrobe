import { describe, it, expect, vi } from 'vitest';
import { classifyGarment, type ClipClassifier } from './vision-clip';

// A deterministic fake CLIP classifier. For each call it scores the candidate
// labels by a lookup table (winner -> score); unknown labels get a tiny score so
// the pipeline-style "sorted desc" contract holds. The real model NEVER runs here
// (the offline guard blocks the download); the injected fake exercises pure
// label->enum mapping logic only.
function fakeClassifier(
  winners: Record<string, { label: string; score: number }>,
): ClipClassifier {
  return async (_image: Blob, labels: string[]) => {
    // The label set we are being asked about is identified by its first member;
    // map every label to a score, putting the chosen winner on top.
    const key = labels.join('|');
    const win = winners[key];
    const scored = labels.map((label) => ({
      label,
      score: win && win.label === label ? win.score : 0.01,
    }));
    return scored.sort((a, b) => b.score - a.score);
  };
}

const CATEGORY_KEY = [
  'a shirt or t-shirt or top',
  'pants shorts or trousers',
  'a jacket coat or outerwear',
  'shoes or sneakers or boots',
  'a hat cap or beanie',
  'a belt bag or accessory',
].join('|');
const PATTERN_KEY = ['solid', 'striped', 'plaid', 'floral', 'graphic'].join('|');
const STYLE_KEY = ['athletic', 'casual', 'smart-casual', 'formal'].join('|');

describe('classifyGarment label -> schema mapping', () => {
  it('maps each CLIP category prompt to its item_category enum value', async () => {
    const cases: Array<[string, string]> = [
      ['a shirt or t-shirt or top', 'tops'],
      ['pants shorts or trousers', 'bottoms'],
      ['a jacket coat or outerwear', 'outerwear'],
      ['shoes or sneakers or boots', 'shoes'],
      ['a hat cap or beanie', 'hats'],
      ['a belt bag or accessory', 'accessories'],
    ];
    for (const [label, expected] of cases) {
      const fake = fakeClassifier({ [CATEGORY_KEY]: { label, score: 0.9 } });
      const out = await classifyGarment(Buffer.from('x'), fake);
      expect(out.category, `${label} -> ${expected}`).toBe(expected);
      expect(out.categoryConfidence).toBeCloseTo(0.9);
    }
  });

  it('returns the winning pattern WORD with its score', async () => {
    const fake = fakeClassifier({ [PATTERN_KEY]: { label: 'plaid', score: 0.73 } });
    const out = await classifyGarment(Buffer.from('x'), fake);
    expect(out.pattern).toBe('plaid');
    expect(out.patternConfidence).toBeCloseTo(0.73);
  });

  it('returns the winning style/formality WORD with its score', async () => {
    const fake = fakeClassifier({ [STYLE_KEY]: { label: 'smart-casual', score: 0.61 } });
    const out = await classifyGarment(Buffer.from('x'), fake);
    expect(out.style).toBe('smart-casual');
    expect(out.styleConfidence).toBeCloseTo(0.61);
  });

  it('classifies all three axes independently from one image', async () => {
    const fake = fakeClassifier({
      [CATEGORY_KEY]: { label: 'pants shorts or trousers', score: 0.88 },
      [PATTERN_KEY]: { label: 'solid', score: 0.95 },
      [STYLE_KEY]: { label: 'athletic', score: 0.5 },
    });
    const out = await classifyGarment(Buffer.from('x'), fake);
    expect(out).toMatchObject({
      category: 'bottoms',
      pattern: 'solid',
      style: 'athletic',
    });
  });

  it('runs exactly three zero-shot passes (one per label axis)', async () => {
    const spy = vi.fn<ClipClassifier>(async (_img, labels) =>
      labels.map((label, i) => ({ label, score: i === 0 ? 0.9 : 0.01 })),
    );
    await classifyGarment(Buffer.from('x'), spy);
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('falls back to the first choice when the model echoes an unexpected label', async () => {
    const fake: ClipClassifier = async (_img, _labels) => [
      { label: 'totally-unexpected', score: 0.99 },
    ];
    const out = await classifyGarment(Buffer.from('x'), fake);
    // first category choice maps to 'tops'; pattern -> 'solid'; style -> 'athletic'
    expect(out.category).toBe('tops');
    expect(out.pattern).toBe('solid');
    expect(out.style).toBe('athletic');
  });
});
