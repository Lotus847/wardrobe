import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { GATE_COOKIE, verifyPassphrase, gateCookieValue } from '@/lib/auth';
import { Button } from '@/components/ui/button';

export const runtime = 'nodejs';

async function submit(formData: FormData) {
  'use server';
  const input = String(formData.get('passphrase') ?? '');
  const configured = process.env.UNLOCK_HASH;
  if (!verifyPassphrase(input, configured)) {
    redirect('/unlock?error=1');
  }
  const jar = await cookies();
  jar.set(GATE_COOKIE, gateCookieValue(configured), { httpOnly: true, sameSite: 'lax', path: '/' });
  redirect('/');
}

export default async function UnlockPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm animate-fade-up space-y-6">
        <div className="space-y-2 text-center">
          <p className="font-display text-2xl font-bold uppercase tracking-[0.2em] text-primary">
            Ward<span className="text-olive">robe</span>
          </p>
          <h1 className="text-lg font-semibold text-foreground">Enter passphrase</h1>
          <p className="text-sm text-muted-foreground">
            A private, local-only closet. No accounts.
          </p>
        </div>
        <form
          action={submit}
          className="space-y-3 rounded-xl border border-border/80 bg-card p-6 shadow-card"
        >
          <input
            name="passphrase"
            type="password"
            autoFocus
            placeholder="Passphrase"
            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          {error ? (
            <p className="text-sm text-destructive">
              That passphrase didn’t match. Try again.
            </p>
          ) : null}
          <Button type="submit" className="w-full">
            Unlock
          </Button>
        </form>
      </div>
    </main>
  );
}
