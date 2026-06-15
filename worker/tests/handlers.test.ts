import { describe, it, expect } from 'vitest';
import { HANDLERS, getHandler } from '../src/handlers/index.js';
import { visionCatalogLocal } from '../src/handlers/vision-catalog-local.js';
import { discoveryRunLocal } from '../src/handlers/discovery-run-local.js';
import { stockVerifyLocal } from '../src/handlers/stock-verify-local.js';

describe('handler registry', () => {
  it('has a handler for every job_type', () => {
    expect(Object.keys(HANDLERS).sort()).toEqual(['discovery_run', 'stock_verify', 'vision_catalog']);
  });
  it('vision_catalog is wired to the local sharp fallback handler (no longer a noop)', () => {
    expect(getHandler('vision_catalog')).toBe(visionCatalogLocal);
  });
  it('discovery_run + stock_verify are wired to the real local handlers (no longer noops)', () => {
    expect(getHandler('discovery_run')).toBe(discoveryRunLocal);
    expect(getHandler('stock_verify')).toBe(stockVerifyLocal);
  });
});
