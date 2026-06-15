import { unstable_cache, revalidateTag } from 'next/cache';

export const TAGS = { items: 'items', jobs: 'jobs' } as const;

/** Phase-0 stub: tagged read-wrapper. Real queries land in Phase 1. */
export const getWorkerLastSeen = unstable_cache(
  async (): Promise<string | null> => null,
  ['worker-last-seen'],
  { tags: [TAGS.jobs] },
);

export function bustItems(): void {
  revalidateTag(TAGS.items);
}
