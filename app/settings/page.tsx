// Settings / preferences (Screen 6, Part 9 / ST1) — RSC. Edits the single
// `preferences` row (styles/colors/fits/notes + budget/band + climate + learning
// preset) via the savePreferences server action, plus a per-brand known/allowlist
// toggle list. Everything here is CONFIG: writes change what the next discovery /
// outfit run reads — they never kick off a run. The page states that explicitly.
import { connection } from 'next/server';
import { getPreferences, getSettingsBrands } from '@/lib/queries';
import { savePreferences } from '@/lib/actions/preferences';
import { rateToPreset } from '@/lib/learning-presets';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { BrandToggleRow } from './_components/brand-toggle-row';
import { ClimateSelect } from './_components/climate-select';
import { LearningPreset } from './_components/learning-preset';
import { SaveButton } from './_components/save-button';

export const runtime = 'nodejs';

/** Render integer cents as a plain dollars value for a number input (no $ / commas). */
function centsToDollarsValue(cents: number): string {
  return (cents / 100).toFixed(2);
}

export default async function SettingsPage() {
  // DB reads run per-request, not at build-time prerender.
  await connection();
  const [prefs, brands] = await Promise.all([
    getPreferences(),
    getSettingsBrands(),
  ]);

  const styles = prefs?.preferred_styles ?? [];
  const colors = prefs?.preferred_colors ?? [];
  const fits = prefs?.preferred_fits ?? [];
  const preset = rateToPreset(prefs?.learning_rate ?? 0.2);

  return (
    <main className="mx-auto max-w-2xl animate-fade-up space-y-8 p-4 sm:p-6">
      <div>
        <p className="eyebrow">Preferences</p>
        <h1 className="text-3xl font-bold">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Your taste, budget, climate, and how fast the app adapts. Changes are
          config — they apply on the next discovery run.
        </p>
      </div>

      <form action={savePreferences} className="space-y-8">
        {/* Taste: styles / colors / fits / notes (spec §A). */}
        <Card className="space-y-5 p-5">
          <div>
            <h2 className="font-display text-base font-semibold">Taste</h2>
            <p className="text-xs text-muted-foreground">
              Comma-separated. These anchor discovery and outfit cohesion.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="preferred_styles">Styles</Label>
            <Input
              id="preferred_styles"
              name="preferred_styles"
              defaultValue={styles.join(', ')}
              placeholder="minimal, sleek, athletic-preppy, clean-lines"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="preferred_colors">Colors</Label>
            <Input
              id="preferred_colors"
              name="preferred_colors"
              defaultValue={colors.join(', ')}
              placeholder="black, white, grey, navy, olive, tan, cream"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="preferred_fits">Fits</Label>
            <Input
              id="preferred_fits"
              name="preferred_fits"
              defaultValue={fits.join(', ')}
              placeholder="fitted-within-reason, tapered, straight"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="aesthetic_notes">Aesthetic notes</Label>
            <Input
              id="aesthetic_notes"
              name="aesthetic_notes"
              defaultValue={prefs?.aesthetic_notes ?? ''}
              placeholder="What the look should feel like"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="build_notes">Build notes</Label>
            <Input
              id="build_notes"
              name="build_notes"
              defaultValue={prefs?.build_notes ?? ''}
              placeholder="Body / fit context"
            />
          </div>
        </Card>

        {/* Budget + price band (hard gates; dollars in, cents stored). */}
        <Card className="space-y-5 p-5">
          <div>
            <h2 className="font-display text-base font-semibold">Budget</h2>
            <p className="text-xs text-muted-foreground">
              Total build budget and the per-item price band (a hard gate in
              discovery).
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="total_budget">Total budget ($)</Label>
            <Input
              id="total_budget"
              name="total_budget"
              type="number"
              min="0"
              step="1"
              inputMode="decimal"
              defaultValue={centsToDollarsValue(prefs?.total_budget_cents ?? 100000)}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="price_band_low">Per-item floor ($)</Label>
              <Input
                id="price_band_low"
                name="price_band_low"
                type="number"
                min="0"
                step="1"
                inputMode="decimal"
                defaultValue={centsToDollarsValue(prefs?.price_band_low_cents ?? 4000)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="price_band_high">Per-item ceiling ($)</Label>
              <Input
                id="price_band_high"
                name="price_band_high"
                type="number"
                min="0"
                step="1"
                inputMode="decimal"
                defaultValue={centsToDollarsValue(prefs?.price_band_high_cents ?? 18000)}
              />
            </div>
          </div>
        </Card>

        {/* Climate (two zones; hard gate in outfit assembly). */}
        <Card className="space-y-5 p-5">
          <div>
            <h2 className="font-display text-base font-semibold">Climate</h2>
            <p className="text-xs text-muted-foreground">
              Outfits are curated per climate zone.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Home</Label>
              <ClimateSelect
                name="home_climate"
                defaultValue={prefs?.home_climate ?? 'chicago_cold'}
              />
            </div>
            <div className="space-y-2">
              <Label>School</Label>
              <ClimateSelect
                name="school_climate"
                defaultValue={prefs?.school_climate ?? 'miami_warm'}
              />
            </div>
          </div>
        </Card>

        {/* Learning rate (single plain-language control; spec §C presets). */}
        <Card className="space-y-4 p-5">
          <div>
            <h2 className="font-display text-base font-semibold">Adaptation speed</h2>
            <p className="text-xs text-muted-foreground">
              How fast should the app adapt to your likes and dislikes? It only
              shades ordering — your form always pins your taste.
            </p>
          </div>
          <LearningPreset initial={preset} />
        </Card>

        <div className="flex items-center justify-between gap-4">
          <p className="text-xs text-muted-foreground">
            Changes apply on the next discovery run.
          </p>
          <SaveButton />
        </div>
      </form>

      {/* Brand toggles: known (MINUS from novelty) + allowlist (authorize live
          scraping). These are their own server actions, not part of the form. */}
      <Card className="space-y-1 p-5">
        <div className="pb-2">
          <h2 className="font-display text-base font-semibold">Brands</h2>
          <p className="text-xs text-muted-foreground">
            <span className="font-medium">Known</span> hides a brand from new
            discovery.{' '}
            <span className="font-medium">Allowlist</span> deliberately authorizes
            live stock-scraping — discovery never sets this for you.
          </p>
        </div>
        {brands.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No brands yet.
          </p>
        ) : (
          <div className="divide-y">
            {brands.map((b) => (
              <BrandToggleRow key={b.id} brand={b} />
            ))}
          </div>
        )}
      </Card>
    </main>
  );
}
