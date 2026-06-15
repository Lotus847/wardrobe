import type { Job } from '@wardrobe/db/types.js';
import type { JobType } from '@wardrobe/db/ztypes.js';

export type JobHandler = (job: Job) => Promise<void>;

/** Phase-0 stubs: no real work yet (vision/scrape/discovery land in Phase 1). */
const noop: JobHandler = async () => {};

export const HANDLERS: Record<JobType, JobHandler> = {
  vision_catalog: noop,
  stock_verify: noop,
  discovery_run: noop,
};

export function getHandler(type: JobType): JobHandler {
  return HANDLERS[type];
}
