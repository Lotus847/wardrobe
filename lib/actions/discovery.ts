'use server';

// Discovery Server Action (Part 7 / D3). `runDiscoveryNow()` mirrors the upload
// action's inline pattern: `pnpm dev` runs no background worker loop, so we both
//   1. enqueueJob('discovery_run', {}) — for PARITY with the cloud path (a real
//      worker draining it later is an idempotent no-op: the handler dedupes
//      recommendations by product_url), and
//   2. invoke the handler INLINE (await discoveryRunLocal(job, pool, {…})) so the
//      deck is populated immediately, using the app's pooled pool + a real polite
//      live fetch (the seeded allowlist tier-1 stores' public products.json).
//
// Then revalidateTag(TAGS.deck) so the discover screen re-reads the fresh deck.
import { revalidateTag } from 'next/cache';
import type { Job } from '@wardrobe/db/types.js';
import { enqueueJob } from '@wardrobe/db/queue.js';
import { getPool } from '@/lib/db';
import { TAGS } from '@/lib/queries';
import { discoveryRunLocal } from '../../worker/src/handlers/discovery-run-local';

export interface RunDiscoveryResult {
  ok: boolean;
  error?: string;
}

export async function runDiscoveryNow(): Promise<RunDiscoveryResult> {
  const pool = getPool();

  // Enqueue for parity (dedupe so a double-click does not stack runs).
  await enqueueJob(pool, 'discovery_run', {}, { dedupeKey: 'discovery:run' });

  // Invoke INLINE (dev has no worker loop). The handler owns its own transaction
  // when handed a Pool; it fails soft per brand, so this resolves even if a store
  // is unreachable. Live polite fetch (real browser UA) for the allowlisted tier-1
  // brands; tier-4 brands never fetch.
  const job = {
    id: 'inline-discovery',
    type: 'discovery_run',
    status: 'running',
    priority: 0,
    payload: {},
    dedupe_key: 'discovery:run',
    run_after: new Date(),
    attempts: 0,
    max_attempts: 5,
    locked_by: 'inline',
    last_error: null,
    created_at: new Date(),
    started_at: new Date(),
    finished_at: null,
  } satisfies Job;

  try {
    await discoveryRunLocal(job, pool, { honorRobots: false });
  } catch (err) {
    // Belt-and-suspenders: never surface a thrown discovery error to the UI.
    return { ok: false, error: err instanceof Error ? err.message : 'discovery failed' };
  }

  revalidateTag(TAGS.deck);
  return { ok: true };
}
