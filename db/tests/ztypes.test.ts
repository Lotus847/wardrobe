import { describe, it, expect } from 'vitest';
import {
  ItemStatus, ItemCategory, AttrConfidence, AttrSource, ScraperTier, StockStatus,
  BrandDiscoverySource, ClimateZone, OutfitSlot, ActivityContext, SwipeDirection,
  OutfitDecision, VisionJobStatus, JobType, JobStatus,
} from '../ztypes.js';

describe('ztypes Zod enum mirror', () => {
  it('mirrors each Postgres ENUM verbatim, in declared order', () => {
    expect(ItemStatus.options).toEqual(['owned','recommended','cart','purchased','active','passed','archived']);
    expect(ItemCategory.options).toEqual(['tops','bottoms','outerwear','shoes','hats','accessories']);
    expect(AttrConfidence.options).toEqual(['high','medium','low']);
    expect(AttrSource.options).toEqual(['garment_photo','tag_photo','inferred','user_edited','retailer']);
    expect(ScraperTier.options).toEqual(['tier1_shopify_json','tier2_jsonld','tier2_embedded_state','tier4_manual']);
    expect(StockStatus.options).toEqual(['in_stock','sold_out','unknown']);
    expect(BrandDiscoverySource.options).toEqual(['llm_candidate','listicle_scrape','seed','owned_inventory']);
    expect(ClimateZone.options).toEqual(['chicago_cold','miami_warm','all_climate']);
    expect(OutfitSlot.options).toEqual(['top','bottom','outerwear','shoes','hat','accessory']);
    expect(ActivityContext.options).toEqual(['gym','hangout','nice_dinner']);
    expect(SwipeDirection.options).toEqual(['right_like','left_pass']);
    expect(OutfitDecision.options).toEqual(['accepted','rejected','pending']);
    expect(VisionJobStatus.options).toEqual(['pending','done','failed','batch_awaiting']);
    expect(JobType.options).toEqual(['vision_catalog','stock_verify','discovery_run']);
    expect(JobStatus.options).toEqual(['queued','running','done','failed','canceled']);
  });
  it('parses valid values and rejects unknown ones', () => {
    expect(ItemStatus.parse('owned')).toBe('owned');
    expect(() => ItemStatus.parse('nonsense')).toThrow();
    expect(JobType.safeParse('discovery_run').success).toBe(true);
    expect(JobType.safeParse('vision').success).toBe(false);
  });
});
