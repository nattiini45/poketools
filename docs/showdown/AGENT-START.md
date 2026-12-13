# Showdown integration: agent start

> Status: the PokéTools side is built (module doc [Showdown](../showdown.md)); what remains is the hosted rollout, the build-plan steps marked owner go. An agent starting here runs that rollout or changes the built module, and reads the module doc before the spec.

You are building the self-hosted Pokémon Showdown integration of PokéTools from these documents alone. Nobody who wrote them is available to ask about intent; the owner (PawCommit Studio) is available for decisions and approvals through whoever started you.

## Read order

1. `AGENTS.md` at the repository root, in full, then the nested `AGENTS.md` of `src/app/`, `src/components/` and `src/lib/` before touching those folders. They win over anything here.
2. [README.md](./README.md): the spec (decisions, architecture, contracts).
3. [build-plan.md](./build-plan.md): the ordered steps, acceptance criteria and open questions.
4. [ops.md](./ops.md): the VPS runbook.
5. Only for the step at hand: `docs/ruleset-studio.md`, `docs/replays.md`, `docs/security-patterns.md`, `docs/match.md`, `docs/i18n.md`, `docs/state-machine.md`, `docs/season.md` (league recycle bin), routed through `docs/modules-index.md`.
6. Upstream: the server and client forks' READMEs and the files the spec cites with line numbers. Re-read those lines at the commit you build on; if they moved, update the spec in your change.

## Rules

- Steps in order; a step is done only when its acceptance criteria are met and verified.
- Ask, do not guess, on every open question in the build plan and on anything the spec does not settle. Ask once, batched, with a recommended answer.
- Hosted writes need an explicit yes from the owner per step: Supabase migrations on the hosted project, Vercel env vars, Vercel deploys (production has a deploy hold; never lift or restore it yourself), DNS, the VPS, and GitHub repository creation or visibility changes.
- Never query the hosted Supabase project or its Storage, from automation, tests or CI. Local stack (`supabase start`) only.
- Secrets (the RSA private key, the sync and webhook secrets) are generated and stored by the owner in Vercel env and on the VPS. Never in a repository, a log, an issue, a PR body or a message.
- No AGPL client code in this repository or the private companion. PokéTools links to and frames the client only.
- No personal names, IP addresses, device names or production league or tournament names or ids in any public repository (this one and the client fork). Use made-up fixture data.
- Every PokéTools change follows AGENTS.md: live `require*` guards, `safeErrorResponse()` and distinct error codes, en + de strings through `src/i18n`, the cache and tag rules, migrations with RLS and service_role-only grants, the league-trash inventory, type regen, the state-machine registry, and the docs guards.
- One pull request per step or per small group of steps, opened against main, never merged by you. Push only what passes the local gates (`npm run typecheck`, `npm run lint`, `npm run test` and the scripts AGENTS.md names).

## Done per phase

- **Phase 1:** a two-player battle in a PokéTools format works on https://showdown.plc-toolkit.com with a valid certificate; the PS process runs under systemd with pools at 1 and stays under 450 MB RSS; the public client fork serves its "Source" link to the deployed commit; the PokéTools nav item PR is green.
- **Phase 2:** a signed-in PokéTools player opening plc-toolkit.com/showdown is logged into PS as their Showdown name without typing anything; staff groups follow PokéTools roles within 10 minutes; a signed-out or banned player gets no assertion; all PokéTools PRs green, CSP carries `frame-src` only when configured.
- **Phase 3:** formats for every pinned live ruleset version appear on the server without a hand edit and without private data in any repository; a finished league battle becomes a game in PokéTools exactly once, through the normal write path (aggregates, cache expiry, state machine, audit); unmatched and ambiguous battles are visible and resolvable by admins; module docs and `docs/modules-index.md` updated, docs tests green.

## Reporting

After each step: one short report with the step number, what changed (PR links, VPS commits, client artifact hash), how it was verified (commands and their results; screenshots for UI), and the next owner go you need, named as one line ("Add SHOWDOWN_SYNC_SECRET to Vercel Preview"). At each phase end: a summary against the "Done" list above, what could not be verified and why, and any change you made to these docs. Blocked: say exactly what blocks you and what you need; keep working on steps that do not depend on it.
