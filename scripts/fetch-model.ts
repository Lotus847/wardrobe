// Pre-download the local CLIP vision model OUTSIDE Next.js.
//
// Next patches global fetch to cache responses and cannot buffer the ~350MB
// model.onnx (it tries to make a >512MB string and throws). So we download the
// weights here in plain Node (unpatched fetch) into $LOCAL_DATA_DIR/models, and
// the runtime classifier (lib/vision-clip.ts) loads them LOCAL-ONLY — never
// fetching inside the server. `pnpm dev` calls ensureModel() before next dev.
//
// Idempotent: a fast filesystem check skips the (transformers) import + load
// entirely once the weights are cached, so repeat `pnpm dev` runs pay nothing.
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const MODEL = 'Xenova/clip-vit-base-patch32';

function modelCached(cacheDir: string): boolean {
  const dir = resolve(cacheDir, 'Xenova', 'clip-vit-base-patch32');
  if (!existsSync(dir)) return false;
  const hasOnnx = (d: string): boolean => {
    try {
      return readdirSync(d, { withFileTypes: true }).some((e) =>
        e.isDirectory() ? hasOnnx(resolve(d, e.name)) : e.name.endsWith('.onnx'),
      );
    } catch {
      return false;
    }
  };
  return hasOnnx(dir);
}

export async function ensureModel(): Promise<void> {
  const cacheDir = resolve(process.env.LOCAL_DATA_DIR ?? './data', 'models');
  if (modelCached(cacheDir)) {
    console.log(`[model] CLIP already cached (${cacheDir})`);
    return;
  }
  console.log(`[model] downloading CLIP vision model once (~350MB) to ${cacheDir} ...`);
  const { pipeline, env } = await import('@huggingface/transformers');
  env.cacheDir = cacheDir;
  env.allowLocalModels = true;
  env.allowRemoteModels = true; // plain-Node fetch is fine here (not patched by Next)
  const t = Date.now();
  await pipeline('zero-shot-image-classification', MODEL);
  console.log(`[model] CLIP ready in ${Math.round((Date.now() - t) / 1000)}s`);
}

// CLI entry: `tsx scripts/fetch-model.ts`
if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}`) {
  process.loadEnvFile?.('.env.local');
  ensureModel().then(
    () => process.exit(0),
    (e) => {
      console.error('[model] download failed (cataloging will fall back to color-only):', e?.message ?? e);
      process.exit(0); // non-fatal: the app fail-softs
    },
  );
}
