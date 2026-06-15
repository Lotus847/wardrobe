import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendRunLog } from '../src/log.js';
import { MAX_JOBS_PER_TICK, MAX_TICK_WALL_MS, STALE_RUNNING_MINUTES, ADVISORY_LOCK_KEY } from '../src/constants.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'wlog-')); process.env.WORKER_DATA_DIR = dir; });
afterEach(() => { delete process.env.WORKER_DATA_DIR; rmSync(dir, { recursive: true, force: true }); });

describe('appendRunLog', () => {
  it('appends a timestamped line to data/run_log.txt, creating the dir', () => {
    appendRunLog('tick start');
    appendRunLog('tick done drained=3');
    const path = join(dir, 'data', 'run_log.txt');
    expect(existsSync(path)).toBe(true);
    const lines = readFileSync(path, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^\d{4}-\d{2}-\d{2}T.*tick start$/);
    expect(lines[1]).toContain('drained=3');
  });
});

describe('bounded-sweep constants', () => {
  it('match the canonical values', () => {
    expect(MAX_JOBS_PER_TICK).toBe(25);
    expect(MAX_TICK_WALL_MS).toBe(4 * 60_000);
    expect(STALE_RUNNING_MINUTES).toBe(15);
    expect(typeof ADVISORY_LOCK_KEY).toBe('bigint');
  });
});
