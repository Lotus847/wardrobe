import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

function dataDir(): string {
  return process.env.WORKER_DATA_DIR ?? 'C:\\Users\\chiov\\.wardrobe-worker';
}

/** Append-only heartbeat line to data/run_log.txt (one per tick event). */
export function appendRunLog(line: string): void {
  const dir = join(dataDir(), 'data');
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, 'run_log.txt'), `${new Date().toISOString()} ${line}\n`, 'utf8');
}
