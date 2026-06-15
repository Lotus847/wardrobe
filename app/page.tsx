// Home → /outfits. The outfits screen IS the home/landing view (Screen 5). The
// nav already treats `/` and `/outfits` as the same "Home" tab; this redirect
// keeps a bare `/` visit on the canonical route. Worker liveness is "local,
// inline" in this fully-local build (no separate worker loop) — surfaced on the
// outfits page rather than a Phase-0 shell card.
import { redirect } from 'next/navigation';

export const runtime = 'nodejs';

export default function HomePage() {
  redirect('/outfits');
}
