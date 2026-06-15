// poll-guard.ts — enforces min_poll_interval_seconds AND robots.txt BEFORE any
// socket is opened (spec §757). Both negative outcomes are CLEAN: they are NOT
// failures, so `failureIncrement` is false (rate-gating / a robots disallow must
// never trip the consecutive_failures backoff). The caller stamps last_polled_at
// immediately on an allow (claim-before-fetch); this function is pure given its
// inputs (robotsTxt is passed in already-fetched/cached per host per run).
export interface PollGuardInput {
  host: string;
  path: string; // request path incl. query, e.g. '/collections/all/products.json?x=1'
  lastPolledAt: Date | null;
  minPollIntervalSeconds: number;
  honorRobots: boolean;
  /** Already-fetched robots.txt body for the host (cached per run). Optional. */
  robotsTxt?: string;
  /** Injectable clock for deterministic tests. */
  now?: Date;
}

export interface PollGuardResult {
  allowed: boolean;
  reason?: 'interval' | 'robots';
  /** Always false here — neither a rate-gate nor a robots disallow is a failure. */
  failureIncrement: false;
}

const DENY: PollGuardResult = { allowed: false, failureIncrement: false };
const ALLOW: PollGuardResult = { allowed: true, failureIncrement: false };

export async function pollGuard(input: PollGuardInput): Promise<PollGuardResult> {
  const now = input.now ?? new Date();

  // 1) Interval gate (claim-before-fetch happens in the caller on allow).
  if (input.lastPolledAt) {
    const elapsedMs = now.getTime() - input.lastPolledAt.getTime();
    if (elapsedMs < input.minPollIntervalSeconds * 1000) {
      return { ...DENY, reason: 'interval' };
    }
  }

  // 2) robots.txt gate.
  if (input.honorRobots && input.robotsTxt) {
    if (robotsDisallows(input.robotsTxt, input.path)) {
      return { ...DENY, reason: 'robots' };
    }
  }

  return ALLOW;
}

/**
 * Minimal robots.txt evaluator for the `User-agent: *` group. Returns TRUE iff the
 * path is disallowed. Supports Shopify-style `*` wildcards and `$` end-anchors; an
 * empty `Disallow:` allows everything. Matches only the path portion (query
 * included) against the rule pattern as a prefix-with-wildcards.
 */
export function robotsDisallows(robotsTxt: string, path: string): boolean {
  const rules = starGroupDisallows(robotsTxt);
  return rules.some((pattern) => matchesRobotsPattern(pattern, path));
}

/** Collect Disallow patterns under the `User-agent: *` group (ignoring others). */
function starGroupDisallows(robotsTxt: string): string[] {
  const lines = robotsTxt.split(/\r?\n/);
  const disallows: string[] = [];
  let inStarGroup = false;
  // A blank line ends a group; consecutive User-agent lines share the next rules.
  let pendingAgents: string[] = [];

  for (const raw of lines) {
    const line = raw.replace(/#.*$/, '').trim();
    if (line === '') {
      pendingAgents = [];
      continue;
    }
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === 'user-agent') {
      pendingAgents.push(value);
      inStarGroup = pendingAgents.includes('*');
    } else if (field === 'disallow') {
      if (inStarGroup && value !== '') disallows.push(value);
    }
    // Allow / Crawl-delay / Sitemap ignored for this minimal evaluator.
  }
  return disallows;
}

/** Translate a robots pattern (with * and $) into a test against the path. */
function matchesRobotsPattern(pattern: string, path: string): boolean {
  // Escape regex specials except * and $, then translate * -> .*, trailing $ stays.
  let anchoredEnd = false;
  let p = pattern;
  if (p.endsWith('$')) {
    anchoredEnd = true;
    p = p.slice(0, -1);
  }
  const escaped = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  const re = new RegExp('^' + escaped + (anchoredEnd ? '$' : ''));
  return re.test(path);
}
