'use client';

// Submit button for the settings <form action={savePreferences}> (Part 9 / ST1).
// Uses useFormStatus so it disables + shows "Saving…" while the server action runs;
// on completion the page revalidates (prefs+deck) and re-renders with saved values,
// and the budget header reflects the new total. A toast confirms the save.
import * as React from 'react';
import { useFormStatus } from 'react-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

export function SaveButton() {
  const { pending } = useFormStatus();
  const wasPending = React.useRef(false);

  React.useEffect(() => {
    if (wasPending.current && !pending) {
      toast.success('Saved — changes apply on the next discovery run.');
    }
    wasPending.current = pending;
  }, [pending]);

  return (
    <Button type="submit" disabled={pending}>
      {pending ? 'Saving…' : 'Save preferences'}
    </Button>
  );
}

export default SaveButton;
