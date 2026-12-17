# Background plates

Bakes the plates the background engine (`src/lib/backgrounds/engine`, [docs/backgrounds.md](../../docs/backgrounds.md))
draws: one toon-shaded render per 3D figure, trimmed to its silhouette, at most 512 px on the
long side, saved as WebP with alpha, plus a manifest. Species without a 3D figure get a 2D plate from their Pokémon
HOME render (below).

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
- **Left to 2D.** A figure whose file is another form's model (`sourceForm` differs from `form` in the world
  manifest) and every species in `TWO_D_ONLY` (`lib.mjs`: GLBs that render as sticks, untextured or faceless) get
  no 3D plate; the dry run lists them, and the HOME bake gives them a 2D one.
- **Output.** `<form>/<dexId>.<sha256[:12]>.webp`: the name changes whenever the bytes do, so a
  published plate can carry a one-year cache. `plates.v1.json` is written last and lists each plate
  with its species, types, size and **focus** (the estimated head centre, which layouts keep on
  screen). A plate whose source hash and renderer version are unchanged is reused, not re-rendered.
  Bump `RENDERER_VERSION` in `lib.mjs` when the render or the focus estimate changes.
- **Never committed.** `public/models/backgrounds/` is git-ignored, like the figures it is baked from. The bake
  scripts upload nothing; `publish-plates.mjs` (below) is the one step that writes to Storage.

## 2D plates from Pokémon HOME renders

Every species a player may pick that has no 3D plate gets a 2D plate baked from its Pokémon HOME render. Run it after
the 3D bake: it reads the 3D plates from `<out>/plates.v1.json` and merges into it.

```bash
# 1. DRY RUN (default): lists the targets, what is cached and what a bake would fetch; writes <out>/home-plan.json, fetches nothing
node scripts/backgrounds/bake-home.mjs [--out public/models/backgrounds] [--cache scripts/backgrounds/.cache/home] [--only pikachu,onix]
# 2. BAKE: refuses unless the targets still equal the dry run's plan (pass the same --only, if any)
node scripts/backgrounds/bake-home.mjs --bake --expect-plan public/models/backgrounds/home-plan.json
```

- **Source.** `https://img.pokemondb.net/sprites/home/normal/<name>.png`, the URL the site's `home` sprite style
  builds (`homeSpriteUrl`; `home.test.mjs` checks the two agree for every species). The name is PokemonDB's
  (`homeRenderName` in `src/lib/pkmn/sprites.ts`): G-Max forms are `-gigantamax`, a totem uses its form's render,
  and the forms PokemonDB names differently are listed in `src/lib/pkmn/home-names.json`. The renders are
  third-party material (NOTICE.md) and never enter the repository.
- **Fetching.** Only `--bake` fetches, and only renders that are not cached yet: one request per species, an
  identifying User-Agent naming this repository, at most 2 requests in flight, exponential backoff (honouring
  `Retry-After`) on 429, 5xx and network errors. A 404 is cached too, so a re-run fetches nothing. A URL is
  fetched once: species that share a render (a totem and its form) reuse the cached one, and a species whose URL
  changed is fetched again. A fetch that
  still fails after retries is not cached; the bake exits 1 and the next run tries it again.
- **Cache.** `scripts/backgrounds/.cache/home/` (git-ignored): `<id>.png` and `index.json` (URL, status, sha256).
- **Output.** `2d/<id>.<sha256[:12]>.webp` (trimmed, at most 512 px, never enlarged) with a head point from
  `estimateHomeFocus`, entries with `source: '2d'` in `plates.v1.json` (written last; the 3D entries are kept and a 3D
  plate wins over a 2D one), and `home-missing.json`, the species HOME has no render for (they keep "Art coming
  soon"). A plate whose render and `HOME_BAKE_VERSION` are unchanged is reused. Bump `HOME_BAKE_VERSION` in
  `home.mjs` when the trim, size or head estimate changes.
- **`--only`** narrows the run to a few species (a trial); 2D plates of other species already in the manifest stay.
- The full run fetches about a thousand renders: run it once, with the maintainers' go, the dry run first.

The engine's tests use synthetic plates, so CI needs none of this. With a local bake, the opt-in suite
checks every baked plate in every slot of every arrangement:

```bash
BACKGROUND_PLATES=1 npx vitest run src/lib/backgrounds/__tests__/baked-plates.test.ts
```

## Publishing

```bash
# 1. DRY RUN (default): checks the bake, lists the objects, writes <from>/publish-plan.json; reads no env
node scripts/backgrounds/publish-plates.mjs [--from public/models/backgrounds]
# 2. LIVE, with a maintainer's approval only: refuses unless the bake still equals the dry run's plan
node scripts/backgrounds/publish-plates.mjs --live --expect-plan public/models/backgrounds/publish-plan.json
```

- **Where.** The public bucket `world-assets`, prefix `backgrounds/`: `backgrounds/<form>/<dexId>.<hash>.webp`,
  `backgrounds/2d/<id>.<hash>.webp` and `backgrounds/plates.v1.json`. `NEXT_PUBLIC_BACKGROUND_PLATES_URL` (and the
  Showdown client's `Config.plcBackgroundPlatesUrl`) is `<supabase url>/storage/v1/object/public/world-assets/backgrounds`;
  the live run prints it.
- **Checks.** Every plate the manifest lists must exist and its name must carry the sha256 of its bytes.
- **Order and caching.** Plates first, content-hashed, `max-age=31536000`, uploaded with `upsert: false`: a hashed
  name that already exists holds the same bytes and is counted, never overwritten. `plates.v1.json` goes last with
  `max-age=0`, and only when every plate is there. `--live` reads `NEXT_PUBLIC_SUPABASE_URL` and
  `SUPABASE_SERVICE_ROLE_KEY` from the environment or `.env.local`.
