import { describe, it, expect } from 'vitest';
import { HANDLERS, getHandler } from '../src/handlers/index.js';
import { visionCatalogLocal } from '../src/handlers/vision-catalog-local.js';
import type { Job } from '@wardrobe/db/types.js';

const job = (type: Job['type']): Job => ({
  id: 'id', type, status: 'running', priority: 0, payload: {}, dedupe_key: null,
  run_after: new Date(), attempts: 0, max_attempts: 5, locked_by: 'w', last_error: null,
  created_at: new Date(), started_at: new Date(), finished_at: null,
});

describe('handler registry', () => {
  it('has a handler for every job_type', () => {
    expect(Object.keys(HANDLERS).sort()).toEqual(['discovery_run', 'stock_verify', 'vision_catalog']);
  });
  it('vision_catalog is wired to the local sharp fallback handler (no longer a noop)', () => {
    expect(getHandler('vision_catalog')).toBe(visionCatalogLocal);
  });
  it('the remaining types are still no-throw stubs', async () => {
    await expect(getHandler('stock_verify')(job('stock_verify'))).resolves.toBeUndefined();
    await expect(getHandler('discovery_run')(job('discovery_run'))).resolves.toBeUndefined();
  });
});
