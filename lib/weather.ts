// ClimateResolver (spec §823). A single-user location TOGGLE selects the target
// zone; the live temperature only *refines within reason* (whether outerwear is
// required) — the toggle is ALWAYS authoritative, so an unseasonably warm Chicago
// day never flips the zone to miami_warm.
//
// Open-Meteo is keyless. We hit the `current=temperature_2m` forecast endpoint for
// the zone's fixed coordinates with a 5s timeout, and FAIL-SOFT on any error
// (timeout / non-OK / malformed body): default to NO outerwear and raise a banner
// flag (`failSoft`) — this NEVER throws.
//
// fetchImpl is injectable so tests pass a recorded fixture (the offline test guard
// blocks real network); production defaults to the global `fetch`.
import type { ClimateZone } from '@wardrobe/db/ztypes';

/** Below this current temperature (°C) we require outerwear. */
export const OUTERWEAR_TEMP_C = 15;
/** Open-Meteo request timeout (§823). */
const TIMEOUT_MS = 5000;

/** Fixed coordinates per zone (Chicago / Miami). all_climate uses Chicago. */
const COORDS: Record<ClimateZone, { lat: number; lon: number }> = {
  chicago_cold: { lat: 41.88, lon: -87.63 },
  miami_warm: { lat: 25.76, lon: -80.19 },
  all_climate: { lat: 41.88, lon: -87.63 },
};

export interface ResolvedClimate {
  /** The toggled zone — authoritative; never derived from temperature. */
  zone: ClimateZone;
  /** Current temperature in °C, or null when fail-soft. */
  tempC: number | null;
  /** Whether the outfit builder should require an outerwear slot. */
  outerwearRequired: boolean;
  /** TRUE when we fell back to the default (raise a non-blocking banner). */
  failSoft: boolean;
}

function buildUrl(zone: ClimateZone): string {
  const { lat, lon } = COORDS[zone];
  // toFixed(2) so the test can assert the exact coordinate substrings.
  return (
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}` +
    `&current=temperature_2m`
  );
}

/** Fail-soft result for `zone` (default: no outerwear, banner flag set). */
function failSoftResult(zone: ClimateZone): ResolvedClimate {
  return { zone, tempC: null, outerwearRequired: false, failSoft: true };
}

/**
 * Resolve the climate for a toggled zone. The zone is authoritative; the live temp
 * only refines `outerwearRequired`. 5s timeout; fail-soft (never throws).
 */
export async function resolveClimate(
  zone: ClimateZone,
  fetchImpl: typeof fetch = fetch,
): Promise<ResolvedClimate> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(buildUrl(zone), { signal: controller.signal });
    if (!res.ok) return failSoftResult(zone);

    const data = (await res.json()) as { current?: { temperature_2m?: unknown } };
    const tempRaw = data?.current?.temperature_2m;
    if (typeof tempRaw !== 'number' || !Number.isFinite(tempRaw)) {
      return failSoftResult(zone);
    }

    return {
      zone, // toggle wins — never re-derived from temp
      tempC: tempRaw,
      outerwearRequired: tempRaw < OUTERWEAR_TEMP_C,
      failSoft: false,
    };
  } catch {
    // Timeout / abort / network / JSON error -> fail-soft, never throw.
    return failSoftResult(zone);
  } finally {
    clearTimeout(timer);
  }
}
