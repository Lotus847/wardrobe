import { describe, it, expect } from 'vitest';
import { HANDLERS, getHandler } from '../src/handlers/index.js';
import type { Job } from '@wardrobe/db/types.js';

const job = (type: Job['type']): Job => ({
  id: 'id', type, status: 'running', priority: 0, payload: {}, dedupe_key: null,
  run_after: new Date(), attempts: 0, max_attempts: 5, locked_by: 'w', last_error: null,
  created_at: new Date(), started_at: new Date(), finished_at: null,
});

describe('handler registry', () => {
  it('has a stub for every job_type', () => {
    expect(Object.keys(HANDLERS).sort()).toEqual(['discovery_run', 'stock_verify', 'vision_catalog']);
  });
  it('getHandler returns a no-throw stub for a known type', async () => {
    await expect(getHandler('vision_catalog')(job('vision_catalog'))).resolves.toBeUndefined();
  });
});
