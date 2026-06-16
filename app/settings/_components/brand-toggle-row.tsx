'use client';

// Per-brand known/allowlist toggle row (Part 9 / ST1). Two switches per brand:
//   • Known    — toggleKnown: MINUS this brand from novelty discovery.
//   • Allowlist — toggleAllowlist: the DELIBERATE authorization to live-scrape it.
//     For a tier4_manual brand this is informational only (the scraper can't fetch
//     it), so we show a hint but still let the user record the intent.
// Each switch is optimistic with a rollback on failure; the action revalidates
// prefs+deck server-side, and we refresh to resync.
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { toggleAllowlist, toggleKnown } from '@/lib/actions/preferences';
import type { SettingsBrand } from '@/lib/queries';

export function BrandToggleRow({ brand }: { brand: SettingsBrand }) {
  const router = useRouter();
  const [known, setKnown] = React.useState(brand.is_known);
  const [allow, setAllow] = React.useState(brand.is_allowlisted);
  const [busy, setBusy] = React.useState(false);
  const tier4 = brand.detected_tier === 'tier4_manual';

  const onKnown = (next: boolean) => {
    setKnown(next);
    setBusy(true);
    void toggleKnown(brand.id, next)
      .then((r) => {
        if (!r.ok) throw new Error();
        router.refresh();
      })
      .catch(() => {
        setKnown(!next);
        toast.error('Could not update that brand');
      })
      .finally(() => setBusy(false));
  };

  const onAllow = (next: boolean) => {
    setAllow(next);
    setBusy(true);
    void toggleAllowlist(brand.id, next)
      .then((r) => {
        if (!r.ok) throw new Error();
        if (next && tier4) {
          toast('Allowlisted — but this brand is manual-only, so it stays deep-link.');
        }
        router.refresh();
      })
      .catch(() => {
        setAllow(!next);
        toast.error('Could not update that brand');
      })
      .finally(() => setBusy(false));
  };

  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <p className="truncate font-medium">{brand.name}</p>
          {brand.is_premium ? (
            <Badge className="bg-amber-500 font-normal text-white">Premium</Badge>
          ) : null}
          {tier4 ? (
            <Badge variant="outline" className="font-normal text-muted-foreground">
              Manual only
            </Badge>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-5">
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>Known</span>
          <Switch
            checked={known}
            onCheckedChange={onKnown}
            disabled={busy}
            aria-label={`Mark ${brand.name} as known`}
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>Allowlist</span>
          <Switch
            checked={allow}
            onCheckedChange={onAllow}
            disabled={busy}
            aria-label={`Authorize live scraping of ${brand.name}`}
          />
        </label>
      </div>
    </div>
  );
}

export default BrandToggleRow;
