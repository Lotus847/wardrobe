// D1 — polite-fetch + tier1 Shopify + tier4 manual adapters + rollup.
// TDD against the RECORDED REAL FIXTURE (worker/src/scraper/fixtures/*).
//
// The fixture was captured by a one-time live build-time fetch of
//   https://www.taylorstitch.com/collections/all/products.json?limit=250
// (HTTP 200, 250 products) plus the store's real robots.txt, then trimmed to a
// handful of representative products. Tests run OFFLINE: the offline interceptor
// (test/offline-setup.ts) throws on any real fetch, so every test that needs
// network passes an INJECTED fetch that returns the fixture bytes.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { rollupStockStatus } from '../src/scraper/rollup.js';
import { tier1ShopifyAdapter } from '../src/scraper/adapters/tier1-shopify.js';
import { tier4ManualAdapter } from '../src/scraper/adapters/tier4-manual.js';
import { politeFetch } from '../src/scraper/fetcher.js';
import { pollGuard } from '../src/scraper/poll-guard.js';
import { verifyForDiscovery } from '../src/scraper/service.js';
import type {
  SizeVerdict,
  VerifyResult,
  Tier1Config,
  Tier4Config,
} from '../src/scraper/types.js';

const fixturePath = (name: string): string =>
  fileURLToPath(new URL(`../src/scraper/fixtures/${name}`, import.meta.url));

const PRODUCTS_JSON = readFileSync(fixturePath('taylorstitch-products.json'), 'utf8');
const ROBOTS_TXT = readFileSync(fixturePath('taylorstitch-robots.txt'), 'utf8');

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const TIER1_CONFIG: Tier1Config = {
  collection_path: '/collections/all/products.json',
  page_limit: 250,
  size_option_index: 1,
  user_agent: BROWSER_UA,
};

const TIER4_CONFIG: Tier4Config = {
  deep_link_template: 'https://shop.lululemon.com/search?q={query}',
  user_agent: BROWSER_UA,
};

/** A fetch double that returns a 200 with the given body for any URL. */
function fetchReturning(body: string, init: { status?: number } = {}): typeof fetch {
  return (async () =>
    new Response(body, { status: init.status ?? 200 })) as unknown as typeof fetch;
}

/** A fetch double that rejects (network error). */
function fetchThrowing(): typeof fetch {
  return (async () => {
    throw new Error('ECONNRESET');
  }) as unknown as typeof fetch;
}

// ---------------------------------------------------------------------------
// rollup.ts — pure deterministic stock rollup (spec §750)
// ---------------------------------------------------------------------------
describe('rollupStockStatus (pure, spec §750)', () => {
  const v = (stock: SizeVerdict['stock']): SizeVerdict => ({ size: 'M', stock });

  it('in_stock if ANY size is in stock', () => {
    const r = rollupStockStatus([v('sold_out'), v('in_stock'), v('unknown')], {
      tier: 'tier1_shopify_json',
      failSoft: false,
    });
    expect(r.stock_status).toBe('in_stock');
  });

  it('sold_out only if ALL known sizes are sold out (unknowns ignored, none in stock)', () => {
    const r = rollupStockStatus([v('sold_out'), v('sold_out')], {
      tier: 'tier1_shopify_json',
      failSoft: false,
    });
    expect(r.stock_status).toBe('sold_out');
  });

  it('unknown when all sizes unknown', () => {
    const r = rollupStockStatus([v('unknown'), v('unknown')], {
      tier: 'tier4_manual',
      failSoft: false,
    });
    expect(r.stock_status).toBe('unknown');
  });

  it('unknown when no sizes are in stock but at least one is unknown (mixed sold/unknown)', () => {
    const r = rollupStockStatus([v('sold_out'), v('unknown')], {
      tier: 'tier1_shopify_json',
      failSoft: false,
    });
    expect(r.stock_status).toBe('unknown');
  });

  it('unknown for an EMPTY verdict list', () => {
    const r = rollupStockStatus([], { tier: 'tier1_shopify_json', failSoft: true });
    expect(r.stock_status).toBe('unknown');
  });

  it('carries tier_used and last_verify_fail_soft through', () => {
    const r = rollupStockStatus([v('in_stock')], {
      tier: 'tier1_shopify_json',
      failSoft: true,
    });
    expect(r.tier_used).toBe('tier1_shopify_json');
    expect(r.last_verify_fail_soft).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// tier1-shopify.ts — parse the REAL fixture products.json
// ---------------------------------------------------------------------------
describe('tier1ShopifyAdapter (real Taylor Stitch fixture)', () => {
  const baseUrl = 'https://www.taylorstitch.com';

  it('parses a fully-in-stock product into ProductFacts + per-size SizeVerdicts (option1=size, available bool)', async () => {
    const adapter = tier1ShopifyAdapter(TIER1_CONFIG);
    const res = await adapter.verify({
      baseUrl,
      productHandle: 'apres-pant-in-black-indigo-sashiko-2508',
      fetchImpl: fetchReturning(PRODUCTS_JSON),
    });
    expect(res.tier).toBe('tier1_shopify_json');
    expect(res.fail_soft).toBe(false);
    expect(res.source).toBe('live');
    expect(res.facts?.title).toBe('The Apres Pant in Black Indigo Sashiko');
    expect(res.facts?.price_cents).toBe(12800); // "128.00" -> integer cents
    expect(res.facts?.product_handle).toBe('apres-pant-in-black-indigo-sashiko-2508');
    expect(res.sizes.map((s) => s.size)).toEqual(['XS', 'S', 'M', 'L', 'XL', 'XXL']);
    expect(res.sizes.every((s) => s.stock === 'in_stock')).toBe(true);
    // variant_id captured from the feed
    expect(res.sizes[0]?.variant_id).toBeDefined();
  });

  it('parses a MIXED-availability product (some sizes sold out, some in stock)', async () => {
    const adapter = tier1ShopifyAdapter(TIER1_CONFIG);
    const res = await adapter.verify({
      baseUrl,
      productHandle: 'apres-pant-in-black-cherry-sashiko-2307',
      fetchImpl: fetchReturning(PRODUCTS_JSON),
    });
    const byStock = Object.fromEntries(res.sizes.map((s) => [s.size, s.stock]));
    expect(byStock['XS']).toBe('sold_out');
    expect(byStock['L']).toBe('in_stock');
    expect(res.facts?.price_cents).toBe(7080); // "70.80" -> 7080 cents
  });

  it('parses an ALL-SOLD-OUT product (every size sold_out)', async () => {
    const adapter = tier1ShopifyAdapter(TIER1_CONFIG);
    const res = await adapter.verify({
      baseUrl,
      productHandle: '6-point-pant-in-olive-drab-oxford',
      fetchImpl: fetchReturning(PRODUCTS_JSON),
    });
    expect(res.sizes.length).toBeGreaterThan(0);
    expect(res.sizes.every((s) => s.stock === 'sold_out')).toBe(true);
  });

  it('FAIL-SOFT (unknown, no throw) when the requested handle is absent from the feed', async () => {
    const adapter = tier1ShopifyAdapter(TIER1_CONFIG);
    const res = await adapter.verify({
      baseUrl,
      productHandle: 'a-handle-not-in-the-feed',
      fetchImpl: fetchReturning(PRODUCTS_JSON),
    });
    expect(res.fail_soft).toBe(true);
    expect(res.sizes).toEqual([]);
    expect(res.tier).toBe('tier1_shopify_json');
  });

  it('FAIL-SOFT on malformed JSON (parse miss → unknown, never throws)', async () => {
    const adapter = tier1ShopifyAdapter(TIER1_CONFIG);
    const res = await adapter.verify({
      baseUrl,
      productHandle: 'apres-pant-in-black-indigo-sashiko-2508',
      fetchImpl: fetchReturning('<<not json>>'),
    });
    expect(res.fail_soft).toBe(true);
    expect(res.sizes).toEqual([]);
  });

  it('FAIL-SOFT on a network error (never throws)', async () => {
    const adapter = tier1ShopifyAdapter(TIER1_CONFIG);
    const res = await adapter.verify({
      baseUrl,
      productHandle: 'apres-pant-in-black-indigo-sashiko-2508',
      fetchImpl: fetchThrowing(),
    });
    expect(res.fail_soft).toBe(true);
    expect(res.source).toBe('cache'); // unknown-from-error reads as cache/unknown
  });
});

// ---------------------------------------------------------------------------
// tier4-manual.ts — never fetches, returns unknown + deep link
// ---------------------------------------------------------------------------
describe('tier4ManualAdapter (deep-link only, NEVER fetches)', () => {
  it('returns unknown + a deep link, and never invokes fetchImpl', async () => {
    const spy = vi.fn(fetchReturning(PRODUCTS_JSON));
    const adapter = tier4ManualAdapter(TIER4_CONFIG);
    const res = await adapter.verify({
      baseUrl: 'https://shop.lululemon.com',
      productHandle: 'something',
      query: 'merino wool tee',
      fetchImpl: spy as unknown as typeof fetch,
    });
    expect(res.tier).toBe('tier4_manual');
    expect(res.source).toBe('manual');
    expect(res.fail_soft).toBe(false); // a tier-4 unknown is a CLEAN outcome, not a failure
    expect(res.sizes).toEqual([]);
    expect(res.manual_link).toContain('shop.lululemon.com');
    expect(spy).not.toHaveBeenCalled(); // NEVER fetches
  });
});

// ---------------------------------------------------------------------------
// poll-guard.ts — interval + robots.txt
// ---------------------------------------------------------------------------
describe('pollGuard (interval + robots.txt, spec §757)', () => {
  it('short-circuits (allowed=false) when within min_poll_interval_seconds', async () => {
    const now = Date.now();
    const g = await pollGuard({
      host: 'www.taylorstitch.com',
      path: '/collections/all/products.json',
      lastPolledAt: new Date(now - 60 * 1000), // 1 min ago
      minPollIntervalSeconds: 3600,
      honorRobots: false,
      now: new Date(now),
    });
    expect(g.allowed).toBe(false);
    expect(g.reason).toBe('interval');
    expect(g.failureIncrement).toBe(false); // rate-gating is a clean outcome
  });

  it('allows the fetch when the interval has elapsed', async () => {
    const now = Date.now();
    const g = await pollGuard({
      host: 'www.taylorstitch.com',
      path: '/collections/all/products.json',
      lastPolledAt: new Date(now - 2 * 3600 * 1000), // 2h ago
      minPollIntervalSeconds: 3600,
      honorRobots: false,
      now: new Date(now),
    });
    expect(g.allowed).toBe(true);
  });

  it('allows when there is no prior poll (lastPolledAt null)', async () => {
    const g = await pollGuard({
      host: 'www.taylorstitch.com',
      path: '/collections/all/products.json',
      lastPolledAt: null,
      minPollIntervalSeconds: 3600,
      honorRobots: false,
    });
    expect(g.allowed).toBe(true);
  });

  it('robots disallow → not allowed, NO failure increment (clean outcome)', async () => {
    // /search IS Disallowed in the real Taylor Stitch robots.txt fixture.
    const g = await pollGuard({
      host: 'www.taylorstitch.com',
      path: '/search?q=foo',
      lastPolledAt: null,
      minPollIntervalSeconds: 3600,
      honorRobots: true,
      robotsTxt: ROBOTS_TXT,
    });
    expect(g.allowed).toBe(false);
    expect(g.reason).toBe('robots');
    expect(g.failureIncrement).toBe(false);
  });

  it('REAL FINDING: Taylor Stitch robots.txt disallows /collections/all* (the products.json path)', async () => {
    // The recorded real robots.txt contains `Disallow: /collections/all*` under
    // `User-agent: *` (line 49). So the canonical Shopify collection feed path is,
    // strictly, robots-disallowed. The parser MUST report this honestly — it is a
    // clean (non-failure) disallow. The discovery flow therefore runs the
    // deliberately-allowlisted tier-1 adapters with honor_robots_txt handled per
    // adapter; a disallow surfaces `unknown` rather than a fabricated stock claim.
    const g = await pollGuard({
      host: 'www.taylorstitch.com',
      path: '/collections/all/products.json',
      lastPolledAt: null,
      minPollIntervalSeconds: 3600,
      honorRobots: true,
      robotsTxt: ROBOTS_TXT,
    });
    expect(g.allowed).toBe(false);
    expect(g.reason).toBe('robots');
    expect(g.failureIncrement).toBe(false);
  });

  it('robots ALLOW path: the single-product /products/{handle}.js path is NOT disallowed', async () => {
    // /products/<handle>.js is only disallowed for the `-<8 hex>-remote` pattern;
    // a normal handle is allowed — this is the cart re-check (tier-1 .js) path.
    const g = await pollGuard({
      host: 'www.taylorstitch.com',
      path: '/products/apres-pant-in-black-indigo-sashiko-2508.js',
      lastPolledAt: null,
      minPollIntervalSeconds: 3600,
      honorRobots: true,
      robotsTxt: ROBOTS_TXT,
    });
    expect(g.allowed).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// fetcher.ts — real-UA header injection, timeout, bounded retry, fail-soft
// ---------------------------------------------------------------------------
describe('politeFetch (header injection, retry, fail-soft)', () => {
  it('injects the real browser User-Agent header', async () => {
    let seenHeaders: Headers | undefined;
    const capture = (async (_url: string, init?: RequestInit) => {
      seenHeaders = new Headers(init?.headers);
      return new Response('ok', { status: 200 });
    }) as unknown as typeof fetch;

    const res = await politeFetch('https://www.taylorstitch.com/x', {
      userAgent: BROWSER_UA,
      fetchImpl: capture,
    });
    expect(res.ok).toBe(true);
    expect(seenHeaders?.get('user-agent')).toBe(BROWSER_UA);
  });

  it('retries a transient failure then succeeds (bounded retry)', async () => {
    let calls = 0;
    const flaky = (async () => {
      calls++;
      if (calls < 2) throw new Error('ETIMEDOUT');
      return new Response('ok', { status: 200 });
    }) as unknown as typeof fetch;

    const res = await politeFetch('https://www.taylorstitch.com/x', {
      userAgent: BROWSER_UA,
      fetchImpl: flaky,
      maxRetries: 2,
      retryDelayMs: 0,
    });
    expect(res.ok).toBe(true);
    expect(calls).toBe(2);
  });

  it('FAILS SOFT (never throws) after exhausting retries; returns ok=false', async () => {
    const res = await politeFetch('https://www.taylorstitch.com/x', {
      userAgent: BROWSER_UA,
      fetchImpl: fetchThrowing(),
      maxRetries: 1,
      retryDelayMs: 0,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toBeDefined();
  });

  it('treats 403/429/5xx as a soft failure (ok=false), not a throw', async () => {
    const res = await politeFetch('https://www.taylorstitch.com/x', {
      userAgent: BROWSER_UA,
      fetchImpl: fetchReturning('blocked', { status: 429 }),
      maxRetries: 0,
      retryDelayMs: 0,
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(429);
  });
});

// ---------------------------------------------------------------------------
// service.ts — verifyForDiscovery façade (poll-guard → adapter → rollup)
// ---------------------------------------------------------------------------
describe('verifyForDiscovery (service façade)', () => {
  it('returns the tier-1 verdicts + rollup for an allowlisted Shopify brand', async () => {
    const out = await verifyForDiscovery({
      tier: 'tier1_shopify_json',
      baseUrl: 'https://www.taylorstitch.com',
      productHandle: 'apres-pant-in-black-indigo-sashiko-2508',
      config: TIER1_CONFIG,
      lastPolledAt: null,
      minPollIntervalSeconds: 3600,
      honorRobots: false,
      fetchImpl: fetchReturning(PRODUCTS_JSON),
    });
    expect(out.verify.tier).toBe('tier1_shopify_json');
    expect(out.rollup.stock_status).toBe('in_stock');
    expect(out.verify.facts?.price_cents).toBe(12800);
  });

  it('within the poll interval, short-circuits to unknown WITHOUT calling fetch', async () => {
    const spy = vi.fn(fetchReturning(PRODUCTS_JSON));
    const out = await verifyForDiscovery({
      tier: 'tier1_shopify_json',
      baseUrl: 'https://www.taylorstitch.com',
      productHandle: 'apres-pant-in-black-indigo-sashiko-2508',
      config: TIER1_CONFIG,
      lastPolledAt: new Date(Date.now() - 60 * 1000),
      minPollIntervalSeconds: 3600,
      honorRobots: false,
      fetchImpl: spy as unknown as typeof fetch,
    });
    expect(spy).not.toHaveBeenCalled();
    expect(out.rollup.stock_status).toBe('unknown');
    expect(out.verify.source).toBe('cache');
    expect(out.verify.fail_soft).toBe(false); // rate-gated, a clean unknown
  });

  it('a tier-4 brand is never live-scraped — unknown + deep link', async () => {
    const spy = vi.fn(fetchReturning(PRODUCTS_JSON));
    const out = await verifyForDiscovery({
      tier: 'tier4_manual',
      baseUrl: 'https://shop.lululemon.com',
      productHandle: 'x',
      query: 'merino tee',
      config: TIER4_CONFIG,
      lastPolledAt: null,
      minPollIntervalSeconds: 3600,
      honorRobots: false,
      fetchImpl: spy as unknown as typeof fetch,
    });
    expect(spy).not.toHaveBeenCalled();
    expect(out.verify.tier).toBe('tier4_manual');
    expect(out.rollup.stock_status).toBe('unknown');
    expect(out.verify.manual_link).toBeDefined();
  });
});

// Type-only reference so an unused-import lint doesn't strip the contract types.
export type _Contract = VerifyResult;
