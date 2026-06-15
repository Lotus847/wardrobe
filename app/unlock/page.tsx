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

export default function UnlockPage() {
  return (
    <main className="mx-auto max-w-sm p-6 space-y-4">
      <h1 className="text-xl font-semibold">Enter passphrase</h1>
      <form action={submit} className="space-y-3">
        <input name="passphrase" type="password" className="w-full border rounded px-3 py-2" />
        <Button type="submit">Unlock</Button>
      </form>
    </main>
  );
}
