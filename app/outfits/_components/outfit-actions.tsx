'use client';

// Accept / Reject buttons for one outfit. Calls the Server Actions, then refreshes
// the RSC so the new wear count / decision is reflected (accept logs a wear).
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { acceptOutfit, rejectOutfit } from '@/lib/actions/outfits';

export function OutfitActions({
  outfitId,
  decision,
}: {
  outfitId: string;
  decision: 'accepted' | 'rejected' | 'pending';
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  if (decision === 'accepted') {
    return (
      <span className="inline-flex items-center gap-1 text-sm font-medium text-olive">
        <Check className="h-4 w-4" aria-hidden /> Worn — logged
      </span>
    );
  }
  if (decision === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        <X className="h-4 w-4" aria-hidden /> Skipped
      </span>
    );
  }

  const onAccept = () =>
    startTransition(async () => {
      try {
        await acceptOutfit(outfitId);
        toast.success('Logged as worn');
        router.refresh();
      } catch {
        toast.error('Could not accept the outfit');
      }
    });

  const onReject = () =>
    startTransition(async () => {
      try {
        await rejectOutfit(outfitId);
        toast('Skipped');
        router.refresh();
      } catch {
        toast.error('Could not skip the outfit');
      }
    });

  return (
    <div className="flex items-center gap-2">
      <Button size="sm" variant="olive" onClick={onAccept} disabled={pending}>
        <Check className="h-4 w-4" aria-hidden /> Wear it
      </Button>
      <Button size="sm" variant="outline" onClick={onReject} disabled={pending}>
        <X className="h-4 w-4" aria-hidden /> Skip
      </Button>
    </div>
  );
}

export default OutfitActions;
