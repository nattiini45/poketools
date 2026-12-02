# Showdown Module

> Module doc for `src/lib/showdown/`. Spec and architecture: [Showdown integration](./showdown/README.md).

## Overview

The Showdown module owns PokéTools' integration with a self-hosted Pokémon Showdown server: URL and feature-flag helpers, RSA-SHA256 login assertion signing, format export, staff synchronization, and battle-result ingestion.

## File Structure

```
src/lib/showdown/
└── public-url.ts  # Client-safe URL normalization and ENABLE_SHOWDOWN gate
```

## Core Functions/Classes

- `normalizeShowdownUrl(raw)` (`public-url.ts`) — validates an `http:` or `https:` URL and returns its origin without a trailing slash, or `null`.
- `getShowdownPublicUrl(enabled?, rawUrl?)` (`public-url.ts`) — returns the normalized Showdown origin only when both `NEXT_PUBLIC_ENABLE_SHOWDOWN=true` and a valid `NEXT_PUBLIC_SHOWDOWN_URL` are set.

## Data Flows

- Navigation (`src/components/shared/nav/links.ts`, `MoreMenu.tsx`, `NavBar.tsx`, `BottomTabBar.tsx`) reads `showdownNavLink()` and renders the Showdown link only when both `NEXT_PUBLIC_ENABLE_SHOWDOWN` and `NEXT_PUBLIC_SHOWDOWN_URL` are configured.

## Dependencies

- **External Libraries**: None (client-safe).
- **Internal Modules**: [Feature Flags](./feature-flags.md).

## API Routes

None in Phase 1 (assertion, staff, formats, and battle-result endpoints are added in Phases 2 and 3).

## Usage Examples

```ts
import { getShowdownPublicUrl } from '@/lib/showdown/public-url';

const showdownOrigin = getShowdownPublicUrl();
```

## Testing

- `src/lib/showdown/__tests__/public-url.test.ts` (1 test file) — URL validation, origin normalization, and feature-flag gating.

## Related Modules

- [Showdown integration spec](./showdown/README.md)
- [Feature Flags](./feature-flags.md)
