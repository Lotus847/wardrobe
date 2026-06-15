// tier4-manual.ts — the documented exception (spec §746). NEVER fetches: a solo
// dev cannot win the anti-bot arms race for these stores, so we surface `unknown`
// + a manual deep link and let the user eyeball stock. This is a CLEAN outcome,
// not a failure: fail_soft is FALSE (a tier-4 unknown is intentional, not an error).
import type {
  RetailerAdapter,
  Tier4Config,
  VerifyInput,
  VerifyResult,
} from '../types.js';

export function tier4ManualAdapter(config: Tier4Config): RetailerAdapter {
  return {
    tier: 'tier4_manual',
    async verify(input: VerifyInput): Promise<VerifyResult> {
      // Build the deep link from the template; {query} -> the search term, else the
      // store base. We deliberately do NOT touch input.fetchImpl.
      const query = input.query ?? input.productHandle ?? '';
      const link = config.deep_link_template.includes('{query}')
        ? config.deep_link_template.replace('{query}', encodeURIComponent(query))
        : config.deep_link_template || input.baseUrl;

      return {
        tier: 'tier4_manual',
        sizes: [],
        manual_link: link,
        fail_soft: false, // intentional unknown, not an error
        source: 'manual',
      };
    },
  };
}
