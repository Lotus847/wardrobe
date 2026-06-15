import type { Job } from '@wardrobe/db/types.js';
import type { JobType } from '@wardrobe/db/ztypes.js';
import { visionCatalogLocal } from './vision-catalog-local.js';
import { discoveryRunLocal } from './discovery-run-local.js';
import { stockVerifyLocal } from './stock-verify-local.js';

export type JobHandler = (job: Job) => Promise<void>;

export const HANDLERS: Record<JobType, JobHandler> = {
  // Local no-Claude-key fallback: sharp dominant-color cataloging (Part 5 / V2).
  vision_catalog: visionCatalogLocal,
  // Part 7 / D3: real public Shopify scraping over the seeded allowlist.
  discovery_run: discoveryRunLocal,
  stock_verify: stockVerifyLocal,
};

export function getHandler(type: JobType): JobHandler {
  return HANDLERS[type];
}
