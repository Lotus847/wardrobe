# Wardrobe Builder & Outfit Curator

A single-user, personal wardrobe app:

1. **Catalog** the clothes you own from photos.
2. **Discover** new pieces from lesser-known brands that fit your taste, provably exist, and are in stock — within a ~$1,000 build budget.
3. **Build** daily head-to-toe outfits from your closet (cohesion-first, climate-gated for Chicago vs Miami).

Personal use only. Not a product, not multi-user.

## Run it locally (no accounts, no Docker, $0)

Everything runs on your machine with **zero external accounts or API keys**:

```bash
pnpm install          # if you haven't yet
cp .env.local.example .env.local   # localhost-only values; no real secrets
pnpm dev              # boots a local Postgres -> migrates -> seeds -> next dev
```

Then open **http://localhost:3000** and unlock with the passphrase **`local`**.

The first launch seeds a demo wardrobe so every screen is populated immediately. On the **Discover** screen, "Find more" runs a live scrape of public Shopify storefronts (needs internet) to surface real, in-stock products.

### How the "no accounts" backend works

- **Database:** a real local PostgreSQL via [`embedded-postgres`](https://www.npmjs.com/package/embedded-postgres) (persistent cluster under `data/pgdata`, port 54329) — no Neon, no Docker.
- **Images:** stored on disk under `data/uploads`, served by `/api/images`; seed items use generated `/placeholder` SVG swatches — no Vercel Blob.
- **Weather** (outfit climate gate): [Open-Meteo](https://open-meteo.com/) — free, no key.
- **Cataloging:** an uploaded photo's dominant color is extracted locally with `sharp`; the rest are quick confirm fields (brand/size are never fabricated — scan the care tag). Structured so a Claude vision key can later auto-fill.
- **Discovery:** the seeded brand allowlist is scraped via each store's public Shopify `/products.json` for real price + per-size stock; hard-anti-bot brands (Lululemon, A&F, Uniqlo, …) are one-click manual deep-links. No LLM/SerpApi.

## Screens

Outfits (home), Wardrobe, Discover (swipe deck), Cart, Purchases, Settings.

## Design & history

- Spec: [`docs/superpowers/specs/2026-06-15-wardrobe-builder-design.md`](docs/superpowers/specs/2026-06-15-wardrobe-builder-design.md)
- Foundation plan: [`docs/superpowers/plans/2026-06-15-phase-0-foundation.md`](docs/superpowers/plans/2026-06-15-phase-0-foundation.md)
- Local build plan: [`docs/superpowers/plans/2026-06-15-local-frontend-build.md`](docs/superpowers/plans/2026-06-15-local-frontend-build.md)

The design was de-risked with empirical feasibility probes of real retailers; three corrections are baked in: tiered stock verification over a curated allowlist, vision never fabricates brand/size, and discovery surfaces from the allowlist (not popularity-biased shopping search). Tested with `pnpm test` (258 tests; DB tests use embedded-postgres, no Docker).
