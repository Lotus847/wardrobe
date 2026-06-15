// tier1-shopify.ts — parse the public Shopify collection feed (spec §741/§743).
//
// The collection feed (/collections/all/products.json) is CANONICAL for stock:
// each variant carries `available` (a real bool) and `option1` (the size). We find
// the product by handle, map its variants to SizeVerdict[] (option1 = size,
// available -> in_stock/sold_out), and hydrate ProductFacts (title, integer
// price_cents from the decimal price string, product_handle).
//
// Fail-soft, ALWAYS (contract §715): a network error, a non-2xx, malformed JSON,
// or a missing handle all return { fail_soft:true, sizes:[], source:'cache' } —
// never a throw. The single-color decision (spec §761) means one recommendation
// row per product handle; this adapter returns exactly that product's variants.
import { politeFetch } from '../fetcher.js';
import type {
  ProductFacts,
  RetailerAdapter,
  SizeVerdict,
  Tier1Config,
  VerifyInput,
  VerifyResult,
} from '../types.js';

interface ShopifyVariant {
  id?: number | string;
  title?: string;
  option1?: string | null;
  available?: boolean;
  price?: string | number;
}
interface ShopifyProduct {
  handle?: string;
  title?: string;
  product_type?: string;
  images?: Array<{ src?: string }>;
  variants?: ShopifyVariant[];
}

/** One parsed candidate from the collection feed (discovery enumerates these). */
export interface ShopifyCandidate {
  facts: ProductFacts;
  sizes: SizeVerdict[];
  product_type: string;
  image_url?: string;
}

/**
 * Parse a Shopify collection feed body into per-product candidates (the local
 * discovery candidate source, since there is no LLM/SerpApi exists-gate). Returns
 * [] on any parse failure (fail-soft). Reuses the same option1=size / available
 * mapping + decimal-price → cents conversion as `verify`.
 */
export function listShopifyCandidates(feedBody: string): ShopifyCandidate[] {
  let parsed: { products?: ShopifyProduct[] };
  try {
    parsed = JSON.parse(feedBody) as { products?: ShopifyProduct[] };
  } catch {
    return [];
  }
  if (!Array.isArray(parsed.products)) return [];

  const out: ShopifyCandidate[] = [];
  for (const product of parsed.products) {
    if (!product.handle || !Array.isArray(product.variants)) continue;
    const sizes: SizeVerdict[] = [];
    let priceCents: number | undefined;
    for (const v of product.variants) {
      if (priceCents == null) priceCents = toCents(v.price);
      const verdict: SizeVerdict = {
        size: v.option1 ?? v.title ?? '',
        stock: v.available === true ? 'in_stock' : 'sold_out',
      };
      if (v.id != null) verdict.variant_id = String(v.id);
      sizes.push(verdict);
    }
    out.push({
      facts: {
        title: product.title,
        price_cents: priceCents,
        currency: 'USD',
        product_handle: product.handle,
      },
      sizes,
      product_type: product.product_type ?? '',
      image_url: product.images?.[0]?.src,
    });
  }
  return out;
}

/** A clean fail-soft `unknown` result (no throw). */
function failSoft(): VerifyResult {
  return {
    tier: 'tier1_shopify_json',
    sizes: [],
    fail_soft: true,
    source: 'cache',
  };
}

/** "128.00" / 128 / "70.80" -> integer cents (12800 / 12800 / 7080). */
function toCents(price: string | number | undefined): number | undefined {
  if (price == null) return undefined;
  const n = typeof price === 'number' ? price : Number.parseFloat(price);
  if (!Number.isFinite(n)) return undefined;
  return Math.round(n * 100);
}

export function tier1ShopifyAdapter(config: Tier1Config): RetailerAdapter {
  return {
    tier: 'tier1_shopify_json',
    async verify(input: VerifyInput): Promise<VerifyResult> {
      const url =
        input.baseUrl.replace(/\/$/, '') +
        config.collection_path +
        `?limit=${config.page_limit}`;

      const res = await politeFetch(url, {
        userAgent: config.user_agent,
        fetchImpl: input.fetchImpl,
      });
      if (!res.ok || res.body == null) return failSoft();

      let parsed: { products?: ShopifyProduct[] };
      try {
        parsed = JSON.parse(res.body) as { products?: ShopifyProduct[] };
      } catch {
        return failSoft(); // structural parse miss
      }

      const products = parsed.products;
      if (!Array.isArray(products)) return failSoft();

      const product = products.find((p) => p.handle === input.productHandle);
      if (!product || !Array.isArray(product.variants)) {
        // Feed present but the expected product/key is absent -> parse miss, fail soft.
        return failSoft();
      }

      const sizes: SizeVerdict[] = [];
      let priceCents: number | undefined;
      for (const v of product.variants) {
        if (priceCents == null) priceCents = toCents(v.price);
        const size = v.option1 ?? v.title ?? '';
        const verdict: SizeVerdict = {
          size,
          stock: v.available === true ? 'in_stock' : 'sold_out',
        };
        if (v.id != null) verdict.variant_id = String(v.id);
        sizes.push(verdict);
      }

      const facts: ProductFacts = {
        title: product.title,
        price_cents: priceCents,
        currency: 'USD',
        product_handle: product.handle,
      };

      return {
        tier: 'tier1_shopify_json',
        sizes,
        facts,
        fail_soft: false,
        source: 'live',
      };
    },
  };
}
