'use server';

// Settings / preferences Server Actions (Part 9 / ST1). The single `preferences`
// row + per-brand known/allowlist flags are config the NEXT discovery/outfit run
// reads — these actions only persist + revalidate, they never trigger a run.
//
//   savePreferences(form) — UPDATE the one preferences row from the settings form
//     (styles/colors/fits/notes/budget/band/climate + a learning-rate PRESET).
//     learning_rate is constrained to the three plain-language presets from spec
//     §C (Gentle 0.10 / Balanced 0.20 / Responsive 0.35) — nothing above ~0.35.
//   toggleAllowlist(brandId, on) — flips brands.is_allowlisted. This is the
//     DELIBERATE user authorization to live-scrape a brand; discovery's exists-gate
//     NEVER sets it (it only records detected_tier). Authorizing a tier4_manual
//     brand is informational locally — the scraper still cannot fetch it.
//   toggleKnown(brandId, on) — flips brands.is_known (MINUSed from novelty
//     discovery so already-owned/known brands stop resurfacing).
//
// All three revalidate prefs + deck: the prefs read (settings form, budget header)
// and the discovery deck both depend on this config.
import { revalidateTag } from 'next/cache';
import { getPool } from '@/lib/db';
import { TAGS } from '@/lib/queries';
import type { ClimateZone } from '@/lib/queries';
import { LEARNING_PRESETS, type LearningPreset } from '@/lib/learning-presets';

export interface SaveResult {
  ok: boolean;
}

const CLIMATE_ZONES: readonly ClimateZone[] = [
  'chicago_cold',
  'miami_warm',
  'all_climate',
];

function asClimate(v: FormDataEntryValue | null, fallback: ClimateZone): ClimateZone {
  const s = typeof v === 'string' ? v : '';
  return (CLIMATE_ZONES as readonly string[]).includes(s)
    ? (s as ClimateZone)
    : fallback;
}

/** Parse a dollar string ("180" / "180.00") into a non-negative integer of cents. */
function dollarsToCents(v: FormDataEntryValue | null): number {
  const dollars = typeof v === 'string' ? Number.parseFloat(v) : NaN;
  return Number.isFinite(dollars) ? Math.max(0, Math.round(dollars * 100)) : 0;
}

/** Split a comma/newline list into a trimmed, de-duped, non-empty string[]. */
function asList(v: FormDataEntryValue | null): string[] {
  if (typeof v !== 'string') return [];
  const seen = new Set<string>();
  for (const raw of v.split(/[,\n]/)) {
    const t = raw.trim();
    if (t) seen.add(t);
  }
  return [...seen];
}

function asText(v: FormDataEntryValue | null): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  return s.length ? s : null;
}

/**
 * Persist the settings form into the single preferences row. There is exactly one
 * row (seeded); we UPDATE the newest by updated_at. Budget/band arrive in DOLLARS
 * from the number inputs and are stored as INTEGER cents per the schema.
 *
 * Returns void: it is wired directly as a `<form action={savePreferences}>` server
 * action (React requires the form-action signature to resolve to void), and the
 * settings page re-reads from the revalidated prefs tag rather than a return value.
 */
export async function savePreferences(form: FormData): Promise<void> {
  const styles = asList(form.get('preferred_styles'));
  const colors = asList(form.get('preferred_colors'));
  const fits = asList(form.get('preferred_fits'));
  const aestheticNotes = asText(form.get('aesthetic_notes'));
  const buildNotes = asText(form.get('build_notes'));
  const totalBudgetCents = dollarsToCents(form.get('total_budget'));
  let bandLowCents = dollarsToCents(form.get('price_band_low'));
  let bandHighCents = dollarsToCents(form.get('price_band_high'));
  // Keep the band sane (low <= high) regardless of input order.
  if (bandLowCents > bandHighCents) {
    [bandLowCents, bandHighCents] = [bandHighCents, bandLowCents];
  }
  const homeClimate = asClimate(form.get('home_climate'), 'chicago_cold');
  const schoolClimate = asClimate(form.get('school_climate'), 'miami_warm');
  const presetKey = (form.get('learning_preset') ?? 'balanced') as string;
  const learningRate =
    presetKey in LEARNING_PRESETS
      ? LEARNING_PRESETS[presetKey as LearningPreset]
      : LEARNING_PRESETS.balanced;

  const pool = getPool();
  await pool.query(
    `UPDATE preferences SET
        preferred_styles      = $1,
        preferred_colors      = $2,
        preferred_fits        = $3,
        aesthetic_notes       = $4,
        build_notes           = $5,
        total_budget_cents    = $6,
        price_band_low_cents  = $7,
        price_band_high_cents = $8,
        home_climate          = $9,
        school_climate        = $10,
        learning_rate         = $11,
        updated_at            = now()
      WHERE id = (SELECT id FROM preferences ORDER BY updated_at DESC LIMIT 1)`,
    [
      styles,
      colors,
      fits,
      aestheticNotes,
      buildNotes,
      totalBudgetCents,
      bandLowCents,
      bandHighCents,
      homeClimate,
      schoolClimate,
      learningRate,
    ],
  );

  // Config the next discovery/outfit run reads; also busts the budget header read
  // (budget is tagged on prefs).
  revalidateTag(TAGS.prefs);
  revalidateTag(TAGS.deck);
}

/**
 * The DELIBERATE live-scrape authorization. discovery's exists-gate never sets
 * is_allowlisted — only this user action does.
 */
export async function toggleAllowlist(
  brandId: string,
  on: boolean,
): Promise<SaveResult> {
  const pool = getPool();
  await pool.query(
    `UPDATE brands SET is_allowlisted = $2, updated_at = now() WHERE id = $1`,
    [brandId, on],
  );
  revalidateTag(TAGS.prefs);
  revalidateTag(TAGS.deck);
  return { ok: true };
}

/** Flip a brand's known flag (known brands are MINUSed from novelty discovery). */
export async function toggleKnown(
  brandId: string,
  on: boolean,
): Promise<SaveResult> {
  const pool = getPool();
  await pool.query(
    `UPDATE brands SET is_known = $2, updated_at = now() WHERE id = $1`,
    [brandId, on],
  );
  revalidateTag(TAGS.prefs);
  revalidateTag(TAGS.deck);
  return { ok: true };
}
