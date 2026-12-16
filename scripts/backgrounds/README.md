# Background plates

Bakes the plates the background engine (`src/lib/backgrounds/engine`, [docs/backgrounds.md](../../docs/backgrounds.md))
draws: one toon-shaded render per 3D figure, trimmed to its silhouette, at most 512 px on the
long side, saved as WebP with alpha, plus a manifest.

```bash
# 1. DRY RUN (default): lists the figures with their sha256, writes <out>/bake-plan.json, renders nothing
node scripts/backgrounds/bake-plates.mjs [--src public/models/draft-room] [--out public/models/backgrounds]
# 2. RENDER: refuses unless the inputs and renderer still equal the dry run's plan
node scripts/backgrounds/bake-plates.mjs --render --expect-plan public/models/backgrounds/bake-plan.json [--chrome <path>]
```

- **Inputs.** A folder laid out `<form>/<dexId>.glb` (the draft-room figures that
  `scripts/download-draft-models.mjs` fetches) or a world mirror with `manifest.v3.json`. Species
  and types come from `@pkmn/dex`. Both sources are third-party assets that are not distributed
  with this repository (NOTICE.md), so a public checkout has no inputs and nothing to bake.
- **Render.** Headless Chrome (Playwright) with three.js from `node_modules`, served through request
  interception: no server, no network. Each figure gets a three-step toon ramp, an 8° elevated front
  camera and its idle pose when the file has one (the draft-room figures have none, so they stand in
  bind pose). `--chrome` (or `CHROME_PATH`) points at a local Chrome when Playwright's own browser
  is not installed.
- **Output.** `<form>/<dexId>.<sha256[:12]>.webp`: the name changes whenever the bytes do, so a
  published plate can carry a one-year cache. `plates.v1.json` is written last and lists each plate
  with its species, types, size and **focus** (the estimated head centre, which layouts keep on
  screen). A plate whose source hash and renderer version are unchanged is reused, not re-rendered.
  Bump `RENDERER_VERSION` in `lib.mjs` when the render or the focus estimate changes.
- **Never committed, never published.** `public/models/backgrounds/` is git-ignored, like the
  figures it is baked from. Nothing here uploads: publishing plates to Storage is a separate,
  owner-approved step that does not exist yet (AGENTS.md, "Automation never spends the Supabase quota").

The engine's tests use synthetic plates, so CI needs none of this. With a local bake, the opt-in suite
checks every baked plate in every slot of every arrangement:

```bash
BACKGROUND_PLATES=1 npx vitest run src/lib/backgrounds/__tests__/baked-plates.test.ts
```
