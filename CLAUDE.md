# wardrobe — Claude Code operating manual

Personal single-user wardrobe app (catalog + discovery + outfits), Next.js + local AI
vision — fully built, no accounts, runs via `pnpm install && pnpm dev`.

## The landmine that keeps biting (re-litigated 5+ sessions — believe this)

The local vision stack (`@huggingface/transformers` → `onnxruntime-node`, `sharp`) is
**native `.node` addons** and must stay OUT of the Next.js client/server-action bundle:
- Vision inference runs ONLY behind `app/api` **route handlers** — never imported from
  `'use client'` pages or server actions.
- Keep the `webpack isServer externals` block in `next.config.ts` — removing it breaks
  the build in non-obvious ways.
- Model weights persist under **`$LOCAL_DATA_DIR/models`** — never in `node_modules`
  cache (blown away by every `pnpm install`).

## Conventions
- `windowsHide: true` on every spawned child process (`scripts/dev.ts`) — no stray
  console windows.
- Single-user local app: no auth/accounts scaffolding; keep it that way.

Long-term project state lives in the Obsidian vault note [[project-wardrobe]].

## Graphify — code knowledge graph (token saver)

This repo has a prebuilt code knowledge graph at `graphify-out/graph.json`
(built with [graphify](https://github.com/Graphify-Labs/graphify), code-only mode — local AST parse, no API key).
Use it BEFORE grepping/reading files for **structural** questions — "what depends on X",
"how is A wired to B", "what's in this module" — it answers in ~20–250 tokens instead of
whole-file reads, and points to the exact `file:line` to read for behavioral detail.

**With the CLI** (install once per machine: `uv tool install "git+https://github.com/Graphify-Labs/graphify@v8"`), run from repo root:

- `graphify explain "SymbolOrFile"` — a node + all its connections (best first move)
- `graphify path "A" "B"` — shortest dependency path between two symbols
- `graphify query "question" --budget 2000` — broad BFS sweep (noisier; prefer explain/path)

**Without the CLI**, the graph is plain JSON — query directly, e.g.
`jq '.nodes[] | select(.label | test("Session"))' graphify-out/graph.json`

**Freshness:** after significant code changes run `graphify update . --code-only`
(seconds, no LLM) and commit the updated `graphify-out/graph.json`; add `--force` if files
were deleted. The graph is a navigation index, not ground truth — edges marked `INFERRED`
are derived, so verify at the cited source location before acting on them.

Do **not** run `graphify claude install` (it adds global PreToolUse hooks) — this section is the intended integration.
