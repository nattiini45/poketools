# Backgrounds

Halftone and signature-pattern backgrounds built from a player's Pokémon, for the Showdown client and
the PokéTools profile header. No generative AI: every image is our own render of a 3D figure,
turned into a halftone print.

Status: the engine and the offline plate bake exist. The preference API, the settings chooser, the
profile header and the Showdown client come in later changes; nothing ships to users yet.

## File Structure

```
src/lib/backgrounds/
├── engine/              # self-contained: imports only its own files
│   ├── index.ts         # public surface
│   ├── types.ts         # Plate, Surface, BackgroundSpec, ARRANGEMENTS, EFFECTS, INKS, MAX_FIGURES, defaults
│   ├── compose.ts       # composeBackground(spec, surface): the entry point
│   ├── layout.ts        # where figures go per arrangement and surface family
│   ├── settle.ts        # moves heads on screen and out from behind other figures
│   ├── figure.ts        # one figure as a halftone (base tone + 15° dot screen)
│   ├── effects.ts       # rays, focus lines, rings, cards (B)
│   ├── pattern.ts       # the signature pattern
│   ├── raster.ts        # RGBA raster with clipping and optional per-pixel owner
│   ├── visibility.ts    # measureVisibility: how much of each head shows
│   ├── plate-source.ts  # plate manifests and sources (3D now, 2D later)
│   └── color.ts         # colour helpers
└── __tests__/           # engine, plate source, opt-in baked plates; synthetic plates in fixtures.ts
scripts/backgrounds/     # offline plate bake (README.md there)
```

## The engine

`composeBackground(spec, surface)` returns a transparent RGBA raster of `width × dpr` by
`height × dpr`; the host paints its own ground under it.

- **Portable on purpose.** The engine folder imports nothing outside itself: no `@/` alias, no React,
  no DOM, no Node APIs. It typechecks with the plain ES2022 library. The Showdown client gets a copy
  of the folder (code moves from PokéTools into the client, never the reverse, so no AGPL code enters
  this repository). The host decodes images: `createManifestPlateSource` takes a `decode` callback
  (a canvas in the browser, sharp in Node).
- **Spec.** `halftone`: 1–6 figures (`MAX_FIGURES`), an arrangement, any set of effects, an ink and
  the paper colour. `pattern`: 0–6 figures, ink and paper; 0 draws nothing, so the ground stays as it is.
- **Arrangements.** `single` (the first Pokémon only), `poster` (A, team poster: lead in front, the
  team climbing behind it), `cards` (B, a −10° card per Pokémon, matching the site's `--skew`), `peek`
  (C, big crops peeking in from the edges, a back row of small heads above). The default is C with
  rings (`DEFAULT_ARRANGEMENT`, `DEFAULT_EFFECTS`).
- **Effects.** `rays`, `focus` (focus lines), `rings`, `offset` (an offset-print second plate). Each
  one switches on and off on its own; the list's order does not matter.
- **Ink.** `light`: dark dots over the figure's own colours. `dark`: bright dots over a darkened base.
- **Surface.** Size, device pixel ratio, the **zone** the figures fill, an optional **clip**, the
  **covered** rects the host draws its own UI over, and `fit: 'edges'` for a phone screen whose centre
  is covered. A landscape zone, a portrait zone and an edge surface each get their own layout family.

### Keeping every Pokémon readable

Layouts place figures by the zone alone, but plates differ in where the head sits (wide arms, a tail,
leaves above the head). `settleHeads` runs after the layout:

1. each head (a disc around the plate's **focus**, radius 0.16 × figure height) moves the least
   distance that puts it inside the zone and the clip and off every covered rect; where the free strip
   is narrower than the head (a phone margin), the head sits against the screen edge;
2. from the front back, a figure whose head the figures (or cards) in front of it hide by more than
   20% moves sideways or up to the nearest spot where it shows.

`measureVisibility` checks the result: with `trackOwner`, every figure and card records which figure
owns each pixel, and a head counts as shown where it is on screen, uncovered and owned by its own figure.

## Plates

A plate is straight-alpha RGBA pixels of one Pokémon, trimmed, with a focus point. The bake
(`scripts/backgrounds/bake-plates.mjs`) renders them from the 3D figures: a dry run writes a plan,
`--render --expect-plan` refuses unless the inputs still match it, plates get content-hashed names and
`plates.v1.json` comes last. Plates are local only for now: publishing them, and a 2D source for the
species without a 3D figure (`PlateKind` `'2d'`, `chainPlateSources`), are open decisions.

## Testing

- `engine.test.ts` (`src/lib/backgrounds/__tests__`, CI): synthetic plates of different shapes on the four
  surfaces measured in the look rounds (Showdown desktop and phone, profile header desktop and phone
  band). Every arrangement × 1–6 Pokémon × light and dark ink keeps every head on screen and at least
  60% visible; every effect toggles on its own in all 16 combinations; the pattern shows every signature.
- `plate-source.test.ts` (CI): manifests, decode caching and retry, the 3D → 2D chain.
- `baked-plates.test.ts` (opt-in, `BACKGROUND_PLATES=1` after a local bake): every baked plate in every
  slot of every arrangement on every surface.
- `scripts/backgrounds/__tests__/lib.test.mjs` (CI): inputs, plan checks, hashed names, focus estimate.
