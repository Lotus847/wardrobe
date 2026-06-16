'use client';

// Learning-rate preset control (Part 9 / ST1). A single plain-language control
// ("How fast should the app adapt to your likes/dislikes?") with the three spec §C
// presets — Gentle 0.10 / Balanced 0.20 / Responsive 0.35, nothing above ~0.35.
// A 3-stop slider drives a hidden input named `learning_preset` that the
// savePreferences server action reads (it maps the key back to the numeric rate,
// so an out-of-range value can never be posted).
import * as React from 'react';
import { Slider } from '@/components/ui/slider';
import type { LearningPreset } from '@/lib/learning-presets';

const ORDER: { key: LearningPreset; label: string; rate: string; blurb: string }[] = [
  { key: 'gentle', label: 'Gentle', rate: '0.10', blurb: 'barely nudges; trusts your form' },
  { key: 'balanced', label: 'Balanced', rate: '0.20', blurb: 'default — steady, conservative' },
  { key: 'responsive', label: 'Responsive', rate: '0.35', blurb: 'adapts faster to recent swipes' },
];

export function LearningPreset({ initial }: { initial: LearningPreset }) {
  const found = ORDER.findIndex((p) => p.key === initial);
  const [idx, setIdx] = React.useState(found === -1 ? 1 : found);
  const current = ORDER[idx] ?? ORDER[1]!;

  return (
    <div className="space-y-3">
      <input type="hidden" name="learning_preset" value={current.key} />
      <Slider
        min={0}
        max={2}
        step={1}
        value={[idx]}
        onValueChange={(v) => setIdx(v[0] ?? 1)}
        aria-label="Learning speed"
      />
      <div className="flex justify-between text-xs text-muted-foreground">
        {ORDER.map((p, i) => (
          <span
            key={p.key}
            className={i === idx ? 'font-semibold text-foreground' : ''}
          >
            {p.label}
          </span>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">
          {current.label} ({current.rate})
        </span>{' '}
        — {current.blurb}.
      </p>
    </div>
  );
}

export default LearningPreset;
