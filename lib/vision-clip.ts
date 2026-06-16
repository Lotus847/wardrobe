// Local AI garment classifier — the no-account / no-key vision upgrade.
//
// Runs a CLIP zero-shot-image-classification model (Xenova/clip-vit-base-patch32)
// fully on-device via @huggingface/transformers. The model weights download ONCE
// to <LOCAL_DATA_DIR>/models (persists across pnpm installs) and then every
// inference is local pixel→logit math — NO per-call network. First load is ~23s
// (one-time download); subsequent inferences are ~150ms on CPU.
//
// Contract: classifyGarment(buf) returns a category mapped to the item_category
// enum plus a pattern and a style/formality word, each with the model's top-label
// score so the catalog handler can decide auto-settle vs. confirm-chip. It NEVER
// touches brand/size (those are tag-OCR-only and never fabricated — enforced by
// the caller).
//
// Module-resolution note (mirrors lib/images.ts): the worker handler imports this
// via a relative `.js` specifier under NodeNext. To keep that resolution clean we
// use ONLY the bare `@huggingface/transformers` specifier here and inline the
// ItemCategory union (it is the canonical 6-value enum from db/ztypes.ts) rather
// than importing it relatively. Node runtime only (onnxruntime-node native addon;
// see next.config.ts serverExternalPackages).
import { pipeline, env, type ZeroShotImageClassificationPipeline } from '@huggingface/transformers';
import { resolve } from 'node:path';

/** Canonical item categories — kept in sync with db/ztypes.ts `item_category`. */
export type ItemCategory =
  | 'tops'
  | 'bottoms'
  | 'outerwear'
  | 'shoes'
  | 'hats'
  | 'accessories';

/** The HF model id (CLIP, ONNX-exported by Xenova) used for zero-shot vision. */
export const CLIP_MODEL = 'Xenova/clip-vit-base-patch32';

// Weights live under $LOCAL_DATA_DIR/models (persists across `pnpm install`).
// LOCAL-ONLY at runtime: `allowRemoteModels = false` so loading NEVER calls fetch
// inside the Next.js server — Next patches global fetch to cache responses and
// chokes trying to buffer the ~350MB model.onnx as a string ("Cannot create a
// string longer than 0x1fffffe8"). The model is pre-downloaded out-of-band by
// scripts/fetch-model.mjs (plain Node, unpatched fetch), run by `pnpm dev` before
// next dev starts. If the cache is somehow absent, getClassifier() rejects and the
// catalog handler fail-softs to color-only (never crashes the upload).
env.cacheDir = resolve(process.env.LOCAL_DATA_DIR ?? './data', 'models');
env.allowLocalModels = true;
env.allowRemoteModels = false;

/**
 * The minimal pipeline surface this module relies on: call it with an image input
 * (we pass a Blob) and a list of candidate labels, get back scored labels sorted
 * descending. Declaring it structurally lets tests inject a fake without the real
 * model (the offline test guard blocks the download).
 */
export type ClipClassifier = (
  image: Blob,
  candidateLabels: string[],
) => Promise<Array<{ label: string; score: number }>>;

// Module-singleton: the pipeline() promise is created at most once per process so
// the ~23s first-load model download happens a single time and is shared by every
// upload in the session.
let classifierPromise: Promise<ZeroShotImageClassificationPipeline> | null = null;

/**
 * Lazily build (and cache) the CLIP zero-shot pipeline. Subsequent calls return
 * the same in-flight/settled promise, so concurrent uploads do not each trigger a
 * separate model load.
 */
export function getClassifier(): Promise<ZeroShotImageClassificationPipeline> {
  if (!classifierPromise) {
    classifierPromise = pipeline('zero-shot-image-classification', CLIP_MODEL);
  }
  return classifierPromise;
}

// --- Label sets + their mapping to schema values ----------------------------
// Each entry is a natural-language CLIP prompt paired with the value we persist.
// CLIP scores the prompts against the image; we map the winning prompt back.

interface LabeledChoice<T> {
  label: string;
  value: T;
}

/** CATEGORY prompts → item_category enum. */
const CATEGORY_CHOICES: ReadonlyArray<LabeledChoice<ItemCategory>> = [
  { label: 'a shirt or t-shirt or top', value: 'tops' },
  { label: 'pants shorts or trousers', value: 'bottoms' },
  { label: 'a jacket coat or outerwear', value: 'outerwear' },
  { label: 'shoes or sneakers or boots', value: 'shoes' },
  { label: 'a hat cap or beanie', value: 'hats' },
  { label: 'a belt bag or accessory', value: 'accessories' },
];

/** PATTERN prompts → the word we store (label == value). */
const PATTERN_CHOICES: ReadonlyArray<LabeledChoice<string>> = [
  { label: 'solid', value: 'solid' },
  { label: 'striped', value: 'striped' },
  { label: 'plaid', value: 'plaid' },
  { label: 'floral', value: 'floral' },
  { label: 'graphic', value: 'graphic' },
];

/** STYLE / formality prompts → the word we store (label == value). */
const STYLE_CHOICES: ReadonlyArray<LabeledChoice<string>> = [
  { label: 'athletic', value: 'athletic' },
  { label: 'casual', value: 'casual' },
  { label: 'smart-casual', value: 'smart-casual' },
  { label: 'formal', value: 'formal' },
];

export interface GarmentClassification {
  category: ItemCategory;
  categoryConfidence: number;
  pattern: string | null;
  patternConfidence: number;
  style: string | null;
  styleConfidence: number;
}

/**
 * Run a single zero-shot pass over `image` against the given choices and return
 * the winning choice's mapped value + score. The classifier returns labels sorted
 * by score descending; we read the top one and look up its mapped value (falling
 * back to the first choice if the model echoes an unexpected label).
 */
async function classifyOne<T>(
  classify: ClipClassifier,
  image: Blob,
  choices: ReadonlyArray<LabeledChoice<T>>,
): Promise<{ value: T; score: number }> {
  const labels = choices.map((c) => c.label);
  const results = await classify(image, labels);
  const top = results[0];
  if (!top) {
    // Defensive: a well-behaved pipeline always returns one entry per label.
    return { value: choices[0]!.value, score: 0 };
  }
  const matched = choices.find((c) => c.label === top.label) ?? choices[0]!;
  return { value: matched.value, score: top.score };
}

/**
 * Classify a garment photo into {category, pattern, style} with per-axis scores.
 *
 * Runs three independent zero-shot passes over the SAME image (one per label set)
 * so each axis competes only against its own alternatives. The image is wrapped in
 * a Blob (an accepted pipeline input) — no temp file needed.
 *
 * `classify` is injectable (defaults to the singleton pipeline) so tests can pass
 * a deterministic fake; the real model never runs under the offline test guard.
 */
export async function classifyGarment(
  buf: Buffer,
  classify?: ClipClassifier,
): Promise<GarmentClassification> {
  // Resolve the classifier callable. When not injected, adapt the pipeline's
  // (image, labels) call signature to our ClipClassifier shape.
  let run = classify;
  if (!run) {
    const pipe = await getClassifier();
    run = (image, labels) =>
      pipe(image, labels) as Promise<Array<{ label: string; score: number }>>;
  }

  // Wrap the bytes once; reuse the Blob across all three passes.
  const image = new Blob([new Uint8Array(buf)], { type: 'image/jpeg' });

  const category = await classifyOne(run, image, CATEGORY_CHOICES);
  const pattern = await classifyOne(run, image, PATTERN_CHOICES);
  const style = await classifyOne(run, image, STYLE_CHOICES);

  return {
    category: category.value,
    categoryConfidence: category.score,
    pattern: pattern.value,
    patternConfidence: pattern.score,
    style: style.value,
    styleConfidence: style.score,
  };
}
