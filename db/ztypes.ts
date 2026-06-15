import { z } from 'zod';

export const ItemStatus = z.enum(['owned','recommended','cart','purchased','active','passed','archived']);
export type ItemStatus = z.infer<typeof ItemStatus>;

export const ItemCategory = z.enum(['tops','bottoms','outerwear','shoes','hats','accessories']);
export type ItemCategory = z.infer<typeof ItemCategory>;

export const AttrConfidence = z.enum(['high','medium','low']);
export type AttrConfidence = z.infer<typeof AttrConfidence>;

export const AttrSource = z.enum(['garment_photo','tag_photo','inferred','user_edited','retailer']);
export type AttrSource = z.infer<typeof AttrSource>;

export const ScraperTier = z.enum(['tier1_shopify_json','tier2_jsonld','tier2_embedded_state','tier4_manual']);
export type ScraperTier = z.infer<typeof ScraperTier>;

export const StockStatus = z.enum(['in_stock','sold_out','unknown']);
export type StockStatus = z.infer<typeof StockStatus>;

export const BrandDiscoverySource = z.enum(['llm_candidate','listicle_scrape','seed','owned_inventory']);
export type BrandDiscoverySource = z.infer<typeof BrandDiscoverySource>;

export const ClimateZone = z.enum(['chicago_cold','miami_warm','all_climate']);
export type ClimateZone = z.infer<typeof ClimateZone>;

export const OutfitSlot = z.enum(['top','bottom','outerwear','shoes','hat','accessory']);
export type OutfitSlot = z.infer<typeof OutfitSlot>;

export const ActivityContext = z.enum(['gym','hangout','nice_dinner']);
export type ActivityContext = z.infer<typeof ActivityContext>;

export const SwipeDirection = z.enum(['right_like','left_pass']);
export type SwipeDirection = z.infer<typeof SwipeDirection>;

export const OutfitDecision = z.enum(['accepted','rejected','pending']);
export type OutfitDecision = z.infer<typeof OutfitDecision>;

export const VisionJobStatus = z.enum(['pending','done','failed','batch_awaiting']);
export type VisionJobStatus = z.infer<typeof VisionJobStatus>;

export const JobType = z.enum(['vision_catalog','stock_verify','discovery_run']);
export type JobType = z.infer<typeof JobType>;

export const JobStatus = z.enum(['queued','running','done','failed','canceled']);
export type JobStatus = z.infer<typeof JobStatus>;
