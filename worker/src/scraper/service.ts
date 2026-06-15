// service.ts — the public façade (spec §709). Orchestrates:
//   poll-guard (interval + robots, BEFORE any socket)  →
//   tier-routed adapter.verify (fail-soft)             →
//   rollupStockStatus (deterministic recommendation-level rollup).
//
// Belt-and-suspenders: every adapter call is wrapped in try/catch so even a
// contract violation (an adapter that throws) degrades to a fail-soft unknown
// rather than crashing a discovery run. Tier-4 is never live-scraped here; a
// poll-guard short-circuit (interval/robots) returns a CLEAN unknown without
// touching the network.
import { pollGuard } from './poll-guard.js';
import { rollupStockStatus, type RollupResult } from './rollup.js';
import { tier1ShopifyAdapter } from './adapters/tier1-shopify.js';
import { tier4ManualAdapter } from './adapters/tier4-manual.js';
import type {
  RetailerAdapter,
  ScraperTier,
  Tier1Config,
  Tier4Config,
  VerifyResult,
} from './types.js';

export interface VerifyForDiscoveryInput {
  tier: ScraperTier;
  baseUrl: string;
  productHandle: string;
  query?: string;
  config: Tier1Config | Tier4Config;
  lastPolledAt: Date | null;
  minPollIntervalSeconds: number;
  honorRobots: boolean;
  robotsTxt?: string;
  fetchImpl: typeof fetch;
  now?: Date;
}

export interface VerifyForDiscoveryResult {
  verify: VerifyResult;
  rollup: RollupResult;
  /** TRUE iff this verification should increment consecutive_failures. */
  failureIncrement: boolean;
  /** TRUE iff the network was actually consulted (a real poll happened). */
  polled: boolean;
}

/** A clean, non-error `unknown` (rate-gated / robots / tier-4): not a failure. */
function cleanUnknown(tier: ScraperTier, manualLink?: string): VerifyResult {
  const r: VerifyResult = {
    tier,
    sizes: [],
    fail_soft: false,
    source: tier === 'tier4_manual' ? 'manual' : 'cache',
  };
  if (manualLink) r.manual_link = manualLink;
  return r;
}

/** Tier → adapter instance. Only tier1 ever live-fetches. */
function adapterFor(tier: ScraperTier, config: Tier1Config | Tier4Config): RetailerAdapter {
  if (tier === 'tier1_shopify_json') return tier1ShopifyAdapter(config as Tier1Config);
  // tier2 variants are out of local scope; everything non-tier1 is treated as
  // tier-4 manual (never live-scraped) per the local build.
  return tier4ManualAdapter(config as Tier4Config);
}

export async function verifyForDiscovery(
  input: VerifyForDiscoveryInput,
): Promise<VerifyForDiscoveryResult> {
  const tier: ScraperTier = input.tier;

  // Tier-4 (and any non-tier1): never live-scraped — clean unknown + deep link.
  if (tier !== 'tier1_shopify_json') {
    const adapter = tier4ManualAdapter(input.config as Tier4Config);
    const verify = await safeVerify(adapter, input);
    return finalize(verify, false, false);
  }

  // Poll-guard BEFORE any socket. A short-circuit is a clean unknown.
  const host = hostOf(input.baseUrl);
  const guard = await pollGuard({
    host,
    path: (input.config as Tier1Config).collection_path,
    lastPolledAt: input.lastPolledAt,
    minPollIntervalSeconds: input.minPollIntervalSeconds,
    honorRobots: input.honorRobots,
    robotsTxt: input.robotsTxt,
    now: input.now,
  });
  if (!guard.allowed) {
    return finalize(cleanUnknown(tier), false, false);
  }

  const adapter = adapterFor(tier, input.config);
  const verify = await safeVerify(adapter, input);
  // A fail-soft tier-1 result (network/parse error) increments failures (spec §735).
  return finalize(verify, verify.fail_soft, true);
}

/** Belt-and-suspenders: never let an adapter throw escape. */
async function safeVerify(
  adapter: RetailerAdapter,
  input: VerifyForDiscoveryInput,
): Promise<VerifyResult> {
  try {
    return await adapter.verify({
      baseUrl: input.baseUrl,
      productHandle: input.productHandle,
      query: input.query,
      fetchImpl: input.fetchImpl,
    });
  } catch {
    return {
      tier: input.tier,
      sizes: [],
      fail_soft: true,
      source: 'cache',
    };
  }
}

function finalize(
  verify: VerifyResult,
  failureIncrement: boolean,
  polled: boolean,
): VerifyForDiscoveryResult {
  const rollup = rollupStockStatus(verify.sizes, {
    tier: verify.tier,
    failSoft: verify.fail_soft,
  });
  return { verify, rollup, failureIncrement, polled };
}

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl;
  }
}

/**
 * recheckCart — re-verify a single cart/recommended product the same way (tier-1
 * live/fixture; tier-4 skipped). Thin alias over verifyForDiscovery so cart
 * re-verification and discovery share one code path (spec §756).
 */
export async function recheckCart(
  input: VerifyForDiscoveryInput,
): Promise<VerifyForDiscoveryResult> {
  return verifyForDiscovery(input);
}
