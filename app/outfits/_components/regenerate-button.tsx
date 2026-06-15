'use client';

// "Regenerate" — clears today's PENDING outfits for the toggled climate and
// rebuilds, then refreshes the RSC.
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { regenerate } from '@/lib/actions/outfits';
import type { ClimateZone } from '@wardrobe/db/ztypes';

export function RegenerateButton({
  date,
  zone,
}: {
  date: string;
  zone: ClimateZone;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  const onClick = () =>
    startTransition(async () => {
      try {
        const r = await regenerate(date, zone);
        if (r.lockBusy) {
          toast('Generation already in progress');
        } else {
          toast.success('Rebuilt today’s outfits');
        }
        router.refresh();
      } catch {
        toast.error('Could not regenerate');
      }
    });

  return (
    <Button size="sm" variant="ghost" onClick={onClick} disabled={pending}>
      <RefreshCw className="h-4 w-4" aria-hidden /> {pending ? 'Rebuilding…' : 'Regenerate'}
    </Button>
  );
}

export default RegenerateButton;
