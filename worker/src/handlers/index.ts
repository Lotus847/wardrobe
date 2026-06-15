import type { Job } from '@wardrobe/db/types.js';
import type { JobType } from '@wardrobe/db/ztypes.js';
import { visionCatalogLocal } from './vision-catalog-local.js';

export type JobHandler = (job: Job) => Promise<void>;

/** Phase-0 stubs: no real work yet (scrape/discovery land in Phase 1). */
const noop: JobHandler = async () => {};

export const HANDLERS: Record<JobType, JobHandler> = {
  // Local no-Claude-key fallback: sharp dominant-color cataloging (Part 5 / V2).
  vision_catalog: visionCatalogLocal,
  stock_verify: noop,
  discovery_run: noop,
};

export function getHandler(type: JobType): JobHandler {
  return HANDLERS[type];
}
