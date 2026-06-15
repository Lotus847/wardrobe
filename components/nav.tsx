// App-wide primary navigation (RSC). Reads cart + pending-purchase counts for
// the badges; the active-link highlight is delegated to a tiny client island
// (NavLinks) because it needs usePathname.
import { connection } from 'next/server';
import { getCart, getPurchasesPending } from '@/lib/queries';
import { NavLinks } from './nav-links';

export async function Nav() {
  // App-wide DB reads in the layout must run per-request, never at build-time
  // prerender (no DB during `next build`). connection() opts this RSC dynamic.
  await connection();
  const [cart, pending] = await Promise.all([
    getCart(),
    getPurchasesPending(),
  ]);

  return (
    <NavLinks cartCount={cart.length} pendingCount={pending.length} />
  );
}

export default Nav;
