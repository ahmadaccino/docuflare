---
name: "code-quality"
description: "Review and write TypeScript and repository architecture for canonical ownership, parsed boundaries, package direction, explicit failures, earned abstractions, verified reuse, dead code, pattern alignment, brittle coupling, and tests that can fail. Use whenever writing, reviewing, or refactoring TypeScript in this repository, backend or frontend. For UI code also load `frontend-code`; for design decisions `product-design`, `visual-design`, or `mobile`."
---

# Code Quality

The repository-wide TypeScript and architecture lens for this repository: a single Cloudflare
Worker app (`src/` worker + API, `client/` React UI, `shared/` types, `migrations/` D1 schema,
`tests/` vitest unit tests, `e2e/` Playwright, `scripts/` tooling). There are no workspace
packages; shared code lives in `shared/` and `client/components/`. Runtime: Cloudflare Workers
with D1 and R2, built with Vite and Wrangler.

## Workflow

1. Read the nearest `AGENTS.md` and identify the app or package that owns the change. A nested
   `AGENTS.md` wins over the root where they differ.
2. Set the evidence boundary: a diff-only review may use only the diff; a full-tree review must
   search before making repository-wide claims.
3. Find the current owner, primitive, and neighboring pattern before adding a helper, type,
   constant, dependency, or abstraction. If it exists in a shared package, import it.
4. Review success, failure, cleanup, and compatibility paths together.
5. Run the smallest targeted checks that prove the changed behavior, then report any validation
   gap explicitly.

## Rule 1: Keep One Canonical Owner

Each datum, schema, type, configuration value, and business rule has one authoritative home.

- Derive TypeScript types from runtime schemas when the schema owns the contract.
- Generate indexes and summaries from their source data instead of maintaining parallel copies.
- Import existing shared constants, types, and utilities rather than recreating them.
- Do not create a second owner merely to make one consumer more convenient.

## Rule 2: Share Behavior Only When Ownership Is Shared

Search before writing. Extract repeated behavior when the sites implement the same concept,
serve independent consumers, and can drift if maintained separately.

- Keep app-specific behavior inside its app and package-specific behavior inside its package.
- Move cross-app behavior into a workspace package; never import across app boundaries.
- Do not abstract coincidental similarity, speculative reuse, or two call sites with different
  domain ownership.

## Rule 3: Parse and Type Boundaries

Treat external input, environment values, stored data, and provider responses as untrusted until
a schema or typed adapter establishes the contract.

- Validate untrusted input with a schema (e.g. zod) before allocation, persistence, or another
  side effect.
- Keep environment bindings, command results, and API responses explicit through the call chain.
- Do not hide uncertainty behind `any`, broad `unknown` contracts, chained assertions, or lint
  suppressions. Specifically:
  - No `unknown` parameters (except an error `cause`), `unknown` / `Promise<unknown>` returns, or
    type aliases that resolve to `unknown`; decode at the I/O boundary instead.
  - No dictionary types whose values are `unknown`, `any`, `object`, or `{}`.
  - No hand-rolled runtime `typeof` narrowing of external values; decode them into meaningful
    types at the boundary. A real type-guard predicate is the acceptable escape.
  - No widening a known value to a broad type and then asserting it back narrower.
  - No `Reflect.get` / `Reflect.apply`; use typed access, or model dynamic dispatch behind an
    interface.
  - No conditional empty-object spreads (`...(cond ? { a } : {})`) to omit fields.
- When a non-const assertion is genuinely unavoidable, put an immediate `SAFETY:` comment above
  it that names the checked invariant TypeScript cannot express.
- Lint findings in this family mean "parse at the boundary", not "add an assertion".

## Rule 4: Use Project Primitives

Inspect the current packages and dependencies before implementing common behavior.

- Use the shared env, schema, utility, logging, error, and UI packages at their intended
  boundaries.
- Consumers use the repository wrapper when one exists; the package that owns a primitive may
  implement it with native elements or the upstream library.
- Prefer an established dependency or helper over a local partial reimplementation.
- Add no dependency when the existing platform already provides the capability.
- A dependency more than one workspace needs gets one shared version (e.g. a root `catalog:`).

## Rule 5: Remove Proven Dead Weight, Preserve Useful Evidence

Delete code, props, exports, branches, and compatibility paths only after proving they have no
runtime, generated, string-keyed, or external consumer. Delete dead code in the change that makes
it dead.

- Delete commented-out code and accidental debug output.
- Preserve intentional CLI output, structured operational logs, and compatibility required by a
  published or provider-facing contract.
- Do not request comments or JSDoc as coverage. Remove comments that only restate names, types, or
  syntax; keep comments that carry a non-obvious invariant, safety argument, or operational
  decision that the code cannot encode.

## Rule 6: Make Failures Loud, Faithful, and Bounded

Every failure path must produce an explicit outcome and finish the operation it abandons.

- Never swallow a failure: no empty `catch {}`, discarded rejection, or ignored non-OK
  `fetch`/binding response.
- Fail fast on missing required configuration — throw during Worker or server initialization
  rather than defaulting.
- Fail closed on anything security-relevant: a missing or unverifiable auth token, signature, or
  access assertion is a rejection, not a fall-through.
- Preserve meaningful upstream status and error categories (401 stays 401) instead of collapsing
  them into a catch-all 500. Never answer "your credential is invalid" to what is really "this
  deployment is misconfigured" — only the operator can fix the second.
- Never return an ambiguous empty value or continue after partial failure.
- If a path deliberately degrades, retain diagnostic evidence and return a typed degraded result.
- Clear timers, abort controllers, release disposables, and settle promises on every exit path.
- Keep messages actionable — name the resource and the violated constraint — without exposing
  the secret, token, or payload that failed.
- Scripts and CLIs exit non-zero on failure; never print an error and return success.

## Rule 7: Respect Package and Runtime Boundaries

- Shared code belongs in `packages/`; deployable composition belongs in `apps/`.
- Import through workspace package entrypoints, not another package's internals or an app path.
- Put runtime dependencies in `dependencies` and build/test-only tools in `devDependencies`.
- Read environment only through the owning env package. Composition roots may read `process.env`
  or Worker bindings, but must immediately parse them through that schema before passing typed
  configuration onward.
- Confirm the actual runtime before recommending a cache, storage API, deployment primitive, or
  provider-specific optimization. Reuse the runtime's existing client instead of creating a
  parallel layer.
- Worker bundle size: in Worker-reachable code import zod as `import * as z from "zod"` directly,
  not through a re-export; named and re-exported namespace imports retain unused locales. Treat
  patches to upstream packages as temporary — reassess on upgrade and remove when upstream fixes it.

## Rule 8: Make Abstractions Earn Their Cost

An abstraction must own a real semantic boundary, invariant, lifecycle, protocol, or shared
behavior.

- Inline forwarding wrappers and one-use helpers when doing so is shorter and equally clear.
- Avoid generic options, slots, or configuration objects with only one supported variant.
- Keep an abstraction when it centralizes cleanup, enforces a type contract, protects a package
  boundary, or gives multiple consumers one stable owner.

## Rule 9: Follow Verified Patterns

Find the current implementation of the same concept before adding a route, integration, tool,
registry entry, error surface, or data flow.

- Follow the canonical pattern unless the change deliberately replaces it.
- Make a necessary deviation visible through types, ownership, and structure.
- A diff-only reviewer may report pattern drift only when the diff itself proves the competing
  patterns. Whole-repository claims require a full-tree search.

## Rule 10: Reject Brittle Coupling With a Failure Story

Flag coupling only when a plausible nearby edit can break behavior silently.

- Prefer typed discriminants and explicit keys over string matching, array position, or insertion
  order.
- Connect files through shared types or generated contracts instead of matching undocumented
  formats independently.
- Put business constants with the domain owner; put deploy-time configuration in the typed
  environment boundary.
- For every brittleness finding, name the plausible edit and the observable failure it would
  cause. Without both, the finding is speculative.

## Rule 11: Correctness Over Symptoms

- Fix the class, not the symptom: when you find a bug, search for its siblings and fix them in the
  same change.
- Verify behavior from implementations, not names: a function called `sanitize` does only what its
  body does.
- Treat a refactor as guilty until proven behavior-preserving; diff the error and loading paths too.
- Prove the mechanism. "The error went away" is not a root cause.
- Text that promises a capability is a contract — a tool description, prompt, API description, or
  doc needs a code path in the same change. Remove the promise when you remove the path.

## Rule 12: Tests Must Be Able to Fail

**Prove the test fails for the right reason.** Break the code under test and watch the new test go
red before trusting it. A spec that passes without your change tests nothing.

**Every assertion must be able to fail.** A loop over a possibly-empty collection asserts nothing;
assert the length first. An `expect` inside an `if`, `.then`, or callback that may never fire is a
silent pass. `await` async expectations — a bare `expect(p).rejects.toThrow()` can never fail.

**Never restate text you own.** Reject tests that read a checked-in file, generated artifact, or
composed prompt and assert literal strings from it: workflow YAML, Dockerfiles, stylesheets, SQL
migrations, docs, prompts, log lines, CLI help. Reject assertions on incidental shape: prose
wording, key order, whitespace, a hard-coded count of files or entries, a snapshot of generated
configuration.

- Test the effect instead: run the migration and assert the constraint rejects the write, build or
  execute the artifact, call the parser, assert the behavior a prompt clause exists to produce.
- When no runtime surface exists, parse the artifact and assert the one semantic fact a consumer
  depends on — never a substring of prose.
- The fix for a text mirror is deletion, not a looser matcher. Say which behavioral test, if any,
  has to exist first.

**Assert specifics, not shapes.** Prefer `toBe`/`toEqual` over `toContain` when you know the
value. Never a bare `toThrow()`: name the error class, `code`, or message.

**Await observable state, never the clock.** No `setTimeout` to let things settle — await the
promise, query, or DOM. Use fake timers when you must drive time.

**Keep tests hermetic.** Mock at the `fetch` or binding boundary; no live network. Replace
dependencies through real interfaces (dependency injection, a faithful test implementation)
rather than module mocking. Release every resource (close servers, abort controllers, unmount)
and restore patched globals in `afterEach`. Drain a subprocess's stdout and stderr concurrently —
an unread pipe deadlocks once the OS buffer fills.

**Never weaken a test to get green.** No silent `skip`, no `.only`, no loosened assertion, no
deletion. If a test is genuinely wrong, fix it deliberately and say why. Deleting a text mirror
because it asserts nothing is such a fix; deleting a test because it started failing is not.

Colocate tests as `*.test.ts` next to the code they cover.

## Verification

- Choose verification proportional to the change. Run the smallest checks that prove the claim and
  targeted tests for changed behavior; reserve the full `lint && type-check && test` suite for
  broad or high-risk changes, release readiness, or an explicit request.
- Conflict-only work: validate the resolved hunks, not every upstream file the merge brought in.
  If the sole conflict is generated, ignored, or non-code state, checking for unmerged paths and
  `git diff --check` is normally enough.
- Report the real output of whatever was run, and which gates were skipped.
- With a task runner (e.g. turbo), read the task summary — a green tail can hide unrun tasks. A
  package with no build script is not a missing task if it exports source.
- Never change the lint rule configuration to pass, and never suppress a type error.
- Lint backlog: gate new and cleaned workspaces at `error` from the first commit; quarantine
  existing violations per package as `warn` with a recorded count. Work counts to zero and delete
  the override. Never add a rule to an override to get a commit green — fix the code.

## Secrets and Evidence

- Never commit `.env`, `.dev.vars`, or any credential file. Secrets live in an encrypted store with
  example/store key parity enforced by a hook.
- Do not commit generated reports, screenshots, traces, local logs, or scratch diagrams. Keep local
  evidence in gitignored directories and remove it when the investigation and review are done.
- Never put credentials or real user data in evidence or logs.
- Plans, decision ledgers, and scratch artifacts stay local; durable documentation belongs in
  `docs/`.

## Commits and Pull Requests

- Use only the pinned package manager version.
- Conventional Commit subjects (`feat(scope): …`) within 72 characters; technical context in the
  body. Commit only when asked; branch first if HEAD is on `main`.
- No AI or agent attribution: no `Co-Authored-By` naming a model or tool, no "Generated with"
  footer, no session link.
- PRs describe scope, name the touched apps and packages, and state which gates ran and which were
  skipped. Split large branches: one reviewable concern per PR.

## Done

The change has one owner for each concept, parsed boundaries, explicit failure behavior, respected
package direction, justified abstractions, no proven dead weight, tests that can fail, and
validation evidence proportional to its risk.
