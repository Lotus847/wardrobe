# Wardrobe Builder & Outfit Curator

A single-user, personal wardrobe app:

1. **Catalog** the clothes I own from phone photos (Claude vision).
2. **Discover** new pieces from lesser-known brands that fit my taste, provably exist, and are in stock — within a ~$1,000 build budget.
3. **Build** daily head-to-toe outfits from my closet (cohesion-first, climate-gated for Chicago vs Miami).

Personal use only. Not a product, not multi-user. $0/mo recurring (Vercel Hobby + Neon free + Vercel Blob free + a local Windows worker).

## Status

**Design phase.** No application code yet. The full design is in:

- [`docs/superpowers/specs/2026-06-15-wardrobe-builder-design.md`](docs/superpowers/specs/2026-06-15-wardrobe-builder-design.md)

The design was de-risked with empirical feasibility probes of real retailers before being written; three spec corrections are baked in (tiered stock verification with a curated allowlist, vision never fabricates brand/size, discovery novelty comes from an LLM + editorial listicles rather than popularity-biased shopping search).
