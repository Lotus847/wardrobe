// Side-effect-only module: point local image storage at an isolated temp dir so
// the vision-catalog test never creates a stray ./data/uploads under the worker
// cwd. Imported FIRST (before any module that loads lib/storage.ts) so this env
// is in place when storage's module-load UPLOAD_DIR is computed — ESM evaluates
// imported modules in import order, depth-first, so an earlier side-effect import
// runs before a later import's transitive load of lib/storage.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (!process.env.LOCAL_DATA_DIR?.includes('wardrobe-vc-')) {
  process.env.LOCAL_DATA_DIR = mkdtempSync(join(tmpdir(), 'wardrobe-vc-'));
}
