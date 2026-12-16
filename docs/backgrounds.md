# Backgrounds

Halftone and signature-pattern backgrounds built from a player's Pokémon, for the Showdown client and
the PokéTools profile header. No generative AI: every image is our own render of a 3D figure,
turned into a halftone print.

Status: the engine, the offline plate bake, the preference API, the settings chooser and the profile header exist.
The Showdown client comes in a later change. Plates are not published, so a deployment without
`NEXT_PUBLIC_BACKGROUND_PLATES_URL` draws no background anywhere and shows no chooser.

## File Structure

```
src/lib/backgrounds/
├── preference.ts        # kinds, the request schema, the D5 default, resolveBackground (client-safe)
├── species.ts           # species ids checked against the Dex; signature species (server)
├── load.server.ts       # a player's stored background and what it resolves to (server)
├── save.server.ts       # body parse and the write shared by the settings and Showdown PUTs (server)
├── canvas.ts            # browser host: plate base URL, decode, type inks, paint on a canvas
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
└── __tests__/           # engine, plate source, preference, species, opt-in baked plates; synthetic plates in fixtures.ts
scripts/backgrounds/     # offline plate bake (README.md there)
```

Also: `src/components/backgrounds/BackgroundArt.tsx` (the canvas), `src/components/profile/ProfileHeader.tsx`,
`src/app/(player)/dashboard/settings/BackgroundSettings{Section,Form}.tsx` (the chooser), the `backgrounds` i18n
namespace, `supabase/migrations/20261216120000_player_backgrounds.sql`, `src/lib/supabase/queries/player-backgrounds.ts`,
`src/app/api/players/me/background/route.ts`, `src/app/api/showdown/background/route.ts` and the cached read
`publicReads.playerBackground`.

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

## Preference

`player_backgrounds` holds one row per player (RLS on, no policies, service role only). The row keeps the settings of
every kind, so switching kinds and back restores them.

| Field | Values |
|---|---|
| `kind` | `off`, `native` (Showdown's own art), `halftone`, `pattern` (signature pattern) |
| `native_art` | `horizon`, `ocean`, `shaymin`, `charizards`; required for `native` |
| `source` | `signatures` (slot order) or `pick` |
| `species` | 0–6 `@pkmn` ids, picked freely; at least one for a picked halftone |
| `figure_count` | 1–6: how many signatures a halftone from signatures shows |
| `arrangement`, `effects` | the engine's lists; default C (`peek`) with rings |

Ink is not stored: it follows the viewer's light or dark theme.

**Default.** A player without a row gets the signature pattern when they have signatures, and the
cream ground (`off`) otherwise. `resolveBackground` (`preference.ts`) applies it and resolves a stored row against
the signatures the viewer sees (the same set the profile shows, `selectSignatureSet`). A halftone from signatures with
no signature yet resolves to `off`.

**Routes.**
- `GET /api/players/me/background`: the stored row (null until chosen) and what it resolves to.
- `PUT /api/players/me/background`: replaces the row. The live `requirePlayer()` guard names the row; the body is the
  strict zod schema (2 KB cap), every species must be a real Dex entry (no CAP or Pokéstar), 30 writes per minute per
  player. After the write it expires the player's public reads (`expirePlayerBackgroundReads`), so the profile header
  shows the change on the next view.
- `publicReads.playerBackground(playerId)`: the stored row for public pages, tagged `player:<id>` (30 s TTL).

## PokéTools surfaces

**Plates.** `NEXT_PUBLIC_BACKGROUND_PLATES_URL` is the base of the baked plates (`plates.v1.json` and the hashed
files), root-relative or https; `backgroundPlatesUrl()` (`canvas.ts`) reads it and returns null for anything else.
Unset means no surface draws a background: the profile page does not even read the preference, and the settings card
is hidden (a choice would show nowhere: the Showdown client does not read it yet). Off, Showdown art and a
background without figures render the profile card exactly as before, gate or not. Dev servers started
with `.claude/local-assets.cjs` set `/models/backgrounds` once a local bake has written `plates.v1.json`.

**Drawing.** `BackgroundArt` (client) measures its element, loads the manifest once per page, decodes the figures'
plates (a species without a plate, or a failed decode, is skipped), composes for the element's size at up to 2×
device pixels, and puts the pixels on a canvas. Ink follows the viewer's resolved theme; the paper is the element's
computed background (`bg-sunken`), so palettes and dark mode print on their own ground. Each figure's colour is its
first type's site token. The canvas is decorative (`aria-hidden`) and fades in only when something was drawn.
Showdown's own art (`native`) is the client's alone: PokéTools surfaces draw nothing for it.

**Profile header.** `/players/[id]` reads `publicReads.playerBackground` (only where plates are served) and resolves
it against the signatures the page shows, so the pattern and "my signatures" match the visible slots. With figures:

- the art covers the whole card, edge to edge, on every width: behind the identity block, the stats and the
  signature tiles. The arrangement composes for the full card (about 1368×326 on a desktop, 354×741 on a phone);
- the blocks that carry text are marked `data-bg-cover`, and `BackgroundArt` (`coverSelector`) hands their rects
  to the layout as `covered`, so heads settle off them where the card leaves room;
- text stays readable through `readability`: `plates` (the default) puts the identity block, the form row and the
  signature heading on see-through plates (`bg-surface/55`, a 3 px blur, as on the Showdown panels) and turns the
  stat and signature plates see-through; `scrim` instead lays a `--sunken` gradient over the art where text sits
  and keeps the plates solid;
- the signature side loses its solid panel and the amber slash, so the card reads as one surface.

Without figures the card renders exactly as before.

**Settings chooser.** `/dashboard/settings` has a "Background" card built on UI SDK (radio groups, a checkbox group
for effects, a multiple combobox for picked Pokémon backed by `/api/pkmn/search`, at most six). It shows a live
preview at the header's real proportions, desktop and phone (`composeSize`), with the header's text blocks as ghost
plates, so heads settle where they do on the profile. It reports unsaved changes to the page's save bar; a save sends the whole preference to
`PUT /api/players/me/background`. A player who never saved sees the default (the signature pattern with
signatures, off without) marked as such; a halftone without signatures switches to picking, and an empty pick is
refused before any request. Every Pokémon can be picked; one without a plate (2D comes later) keeps its chip with an
"Art coming soon" mark, the preview names it, and the preview and the profile draw the rest. The choice saves as is,
so it fills in once that art exists.

## Showdown client

`/api/showdown/background` is how the self-hosted client reads and changes the signed-in player's background. It
mirrors `POST /api/showdown/assertion`: the client calls it cross-origin with the PokéTools session cookie, so CORS
allows exactly `SHOWDOWN_CLIENT_ORIGIN` with credentials (`Vary: Origin`, never cached), the live `requirePlayer()`
guard decides, and any other origin (or none) gets 403 before the guard runs; with the integration off it answers 503.

- `GET` (60 per 10 minutes per player) returns the same view as `GET /api/players/me/background`: the stored
  preference (null until the player chooses), what it resolves to, and the signature species in slot order.
- `PUT` takes the same body as `PUT /api/players/me/background`, with the same checks (`parseBackgroundBody` in
  `src/lib/backgrounds/save.server.ts`), the same write limit (the `player-background` bucket, 30 a minute, shared
  by both routes) and the same tag expiry, so a change made in Showdown shows on the profile on the next view.

```json
{ "success": true, "data": { "stored": null, "resolved": { "kind": "pattern", "isDefault": true, "species": ["gible", "litten"] }, "signatures": ["gible", "litten"] } }
```

Deploying the client change needs the Vercel firewall bypass for this path widened to `GET`, `PUT` and `OPTIONS`.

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
- `preference.test.ts` (CI): the D5 default, resolution of every kind, the request schema.
- `species.test.ts` (CI): Dex checks and signature species in slot order.
- `src/lib/supabase/queries/__tests__/player-backgrounds.test.ts` (CI) and `player-backgrounds.local.test.ts` (local
  stack, `npm run test:db`): round trip, CHECK constraints, the cascade, and that the anon key reads and writes nothing.
- Route tests: `src/app/api/players/me/background/__tests__/route.test.ts`, `src/app/api/showdown/background/__tests__/route.test.ts`.
- `canvas.test.ts` (CI): the plate base URL check, which backgrounds draw, type inks, computed colours, figure loading
  (order, skips, at most six) and the engine spec.
- `ProfileHeader-background.test.tsx` and the profile page test (CI): the full-card art, the cover marks, both
  readability treatments, nothing for off or Showdown art, no read without plates, resolution against the shown signatures.
- `BackgroundSettingsForm.test.tsx` (CI, jsdom): defaults, the halftone options, the PUT body, the empty pick,
  chips, the "Art coming soon" mark, Showdown art and a German API error. `BackgroundSettingsSection.test.tsx`: the
  card is hidden and reads nothing without plates.
- `baked-plates.test.ts` (opt-in, `BACKGROUND_PLATES=1` after a local bake): every baked plate in every
  slot of every arrangement on every surface.
- `scripts/backgrounds/__tests__/lib.test.mjs` (CI): inputs, plan checks, hashed names, focus estimate.
