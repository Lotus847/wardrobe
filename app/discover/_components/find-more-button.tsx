'use client';

// "Find more" — manually triggers a discovery run, then refreshes the RSC so the
// deck re-reads the freshly surfaced recommendations. (The SwipeDeck island also
// auto-refills when the stack runs low; this is the explicit user-initiated path.)
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { runDiscoveryNow } from '@/lib/actions/discovery';

export function FindMoreButton() {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  const onClick = () =>
    startTransition(async () => {
      try {
        const r = await runDiscoveryNow();
        if (!r.ok) {
          toast.error('Could not find more right now');
        } else {
          toast.success('Looking for more pieces');
        }
        router.refresh();
      } catch {
        toast.error('Could not find more right now');
      }
    });

  return (
    <Button variant="outline" size="sm" onClick={onClick} disabled={pending}>
      <Sparkles className="h-4 w-4" aria-hidden />
      {pending ? 'Finding…' : 'Find more'}
    </Button>
  );
}

export default FindMoreButton;
