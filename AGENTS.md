# AGENTS.md

Conventions for working in this repository (DocuSeal Cloud — Cloudflare port of DocuSeal).

## Project shape

- Single Cloudflare Worker app, no workspace packages.
  - `src/` — Worker entry (`worker.ts`), Hono routes (`routes/`), auth, zod schemas, PDF filling
    (`pdf/fill.ts`), submission finalization (`finalize.ts`), D1 row mapping (`store.ts`).
  - `client/` — React + TypeScript SPA (Vite): `pages/`, `components/`, `styles.css` tokens.
  - `shared/types.ts` — types shared by Worker and client; keep one canonical definition here.
  - `migrations/` — D1 SQL migrations. Append new numbered files; never edit an applied migration.
  - `tests/` — Vitest unit tests; `scripts/integration.mjs` — API e2e against a running instance;
    `e2e/` — Playwright flow test and PDF fixture.
  - `.agents/skills/` — code-quality, frontend-code, product-design (adapted from
    ahmadaccino/skill-templates). Follow them for code, UI, and review work.

## Commands

- `npm run build` — Vite build of the client into `dist/client` (Wrangler serves it via assets).
- `npm run typecheck` — `tsc --noEmit`; must pass.
- `npm test` — Vitest unit tests; must pass. Do not weaken tests to get green.
- `npm run db:migrate:local` / `npm run db:migrate:remote` — apply D1 migrations.
- `npm run dev:worker` — local Wrangler dev on port 8787 (requires `npm run build` first for UI
  changes; static assets are not re-bundled by `wrangler dev`).
- `npm run deploy` — builds and deploys with Wrangler.

## Architecture rules

- Target runtime is Cloudflare Workers (workerd). Do not add Node-only APIs (`fs`, `child_process`,
  `Buffer` in `src/`); use Web APIs (`crypto.subtle`, `fetch`, `Request`/`Response`).
- PDF generation and flattening live in `src/pdf/fill.ts` with `pdf-lib`; keep it pure so it is
  unit-tested in Node. Client PDF rendering uses `pdfjs-dist` (worker URL imported via `?url`).
- Field areas are normalized to the page (0..1, origin top-left): `{ documentId, page, x, y, w, h }`.
  Convert to PDF points at draw time (`y_bottom = height * (1 - y - h)`).
- Template fields reference template signer-role ids (`submitters.template_submitter_id` on
  submission submitter rows), not submission submitter ids. Keep this mapping when touching
  submissions/signing.
- Submissions snapshot template fields/submitters/documents; editing a template never changes an
  existing submission.
- The signed PDF is produced only once every submitter has completed (`finalize.ts`), stored in R2
  at `submissions/<id>/signed.pdf`, and the submission marked completed with SHA-256 and size.
- Validate all request input with zod at the route boundary; return `{ error, message }` JSON via
  `fail()`. Fail closed for auth.
- Errors must be explicit; never swallow failures silently. Only documented exception: the signer
  "open" audit ping is best-effort by design.

## UI rules

- Follow `client/styles.css` tokens; no raw hex colours in components. Components live in
  `client/components/`, screens in `client/pages/`.
- Every control needs a label, visible focus style, keyboard operation, and semantic element
  (button for actions, link for navigation). Dialogs use native `<dialog>`; signature canvas
  supports pointer events for mouse/touch/pen.
- Mobile (390 px) and desktop (1440 px) both matter: verify with Playwright or screenshots after
  UI changes. Do not break the single-column layouts.

## Auth, data, and secrets

- Owner bootstrap: only the first signup when `users` is empty (conditional INSERT); sign-up is
  locked afterwards. Never add an open signup path or a default password.
- Passwords: PBKDF2-SHA256 100k iterations with random salt. Session tokens hashed in D1.
- Never commit `.dev.vars`, `.env`, API tokens, or account ids. Deployment credentials come from
  the environment (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`).
- Public signing routes are token-scoped: never expose other submitters' fields, tokens, or values.

## License & attribution

- Keep the AGPL-3.0 `LICENSE` and `LICENSE_ADDITIONAL_TERMS`; keep visible DocuSeal attribution in
  the UI (auth footer, app footer, sign/completed screens). Upstream: https://github.com/docusealco/docuseal.
- Document copied concepts/code in README when adding anything derived from upstream.

## Verification

- Before committing: `npm run typecheck && npm test`. For API/UI changes also run the integration
  script and Playwright flow against a fresh local instance (`rm -rf .wrangler/state`, migrate,
  restart `wrangler dev`). Report what was actually run; do not claim checks that were not executed.
- Leave no dev servers running after a task unless the task requires them.
