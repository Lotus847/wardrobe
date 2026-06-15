import { getWorkerPool } from '@wardrobe/db/client.js';
import { assertSecrets } from './env.js';
import { connectWithRetry } from './connect.js';
import { runTick } from './tick.js';
import { appendRunLog } from './log.js';
import { hostname } from 'node:os';

/** One-shot tick: assert secrets → connect → runTick → done. Caller maps to exit code. */
export async function main(): Promise<void> {
  assertSecrets();
  const pool = getWorkerPool();
  const client = await connectWithRetry(() => pool.connect());
  try {
    await runTick(client, `${hostname()}:${process.pid}`);
  } finally {
    client.release();
    await pool.end();
  }
}

// Auto-run only when executed directly (tsx worker/src/index.ts), not when imported in tests.
if (process.env.VITEST !== 'true') {
  main()
    .then(() => process.exit(0))
    .catch((err) => {
      appendRunLog(`tick FAILED: ${(err as Error).message}`);
      process.exit(1);
    });
}
