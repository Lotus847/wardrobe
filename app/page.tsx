import Link from 'next/link';
import { Card } from '@/components/ui/card';

export const runtime = 'nodejs';

const SCREENS = ['wardrobe', 'discover', 'cart', 'outfits', 'settings'] as const;

export default function HomePage() {
  return (
    <main className="mx-auto max-w-2xl p-6 space-y-6">
      <h1 className="text-2xl font-semibold">Wardrobe</h1>
      <Card className="p-4 text-sm text-muted-foreground">
        Worker last seen: <span data-testid="worker-last-seen">never (Phase 0 shell)</span>
      </Card>
      <nav className="flex flex-col gap-2">
        {SCREENS.map((s) => (
          <Link key={s} href={`/${s}`} className="underline capitalize">{s}</Link>
        ))}
      </nav>
    </main>
  );
}
