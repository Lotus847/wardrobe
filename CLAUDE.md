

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
