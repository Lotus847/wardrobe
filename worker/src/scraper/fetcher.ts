// fetcher.ts — the shared polite-fetch primitive (spec §711).
//
// Header injection (real browser UA), timeout, bounded retry, fail-soft. NEVER
// throws: a network error or a 403/429/5xx is returned as { ok:false } so callers
// branch on the return value (the adapter contract puts failure in the type, not
// in exceptions). The actual `fetch` is injected so tests run fully offline
// against the recorded fixture (the offline interceptor blocks live network).
export interface PoliteFetchOptions {
  userAgent: string;
  /** Injected fetch. Defaults to globalThis.fetch in the app (live), a fixture in tests. */
  fetchImpl?: typeof fetch;
  /** Per-attempt timeout. */
  timeoutMs?: number;
  /** Retries AFTER the first attempt (so total attempts = maxRetries + 1). */
  maxRetries?: number;
  /** Delay between retries (0 in tests). */
  retryDelayMs?: number;
  /** Extra headers merged over the defaults. */
  headers?: Record<string, string>;
}

export interface PoliteFetchResult {
  ok: boolean;
  status?: number;
  body?: string;
  error?: string;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Fetch with a real-UA header, a per-attempt timeout, and bounded retry. Returns
 * a result object; on any thrown error or a non-2xx status it fails soft to
 * { ok:false }. The caller (adapter / service) decides whether that increments
 * consecutive_failures.
 */
export async function politeFetch(
  url: string,
  opts: PoliteFetchOptions,
): Promise<PoliteFetchResult> {
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
  const retryDelayMs = opts.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;

  const headers: Record<string, string> = {
    'User-Agent': opts.userAgent,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    ...opts.headers,
  };

  let lastError: string | undefined;
  let lastStatus: number | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0 && retryDelayMs > 0) await sleep(retryDelayMs);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { headers, signal: controller.signal });
      clearTimeout(timer);
      lastStatus = res.status;
      if (res.ok) {
        const body = await res.text();
        return { ok: true, status: res.status, body };
      }
      // 403/429/5xx — soft failure; retry only on 429/5xx (transient), not 4xx.
      lastError = `HTTP ${res.status}`;
      if (res.status < 500 && res.status !== 429) {
        return { ok: false, status: res.status, error: lastError };
      }
    } catch (err) {
      clearTimeout(timer);
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return { ok: false, status: lastStatus, error: lastError ?? 'fetch failed' };
}
