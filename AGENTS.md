# AGENTS.md

Conventions for working in this repository (DocuFlare — Cloudflare port of DocuSeal).

## Project shape

- Single Cloudflare Worker app, no workspace packages.
  - `app/javascript/` — copied upstream DocuSeal Vue frontend (`template_builder/`, `submission_form/`,
    `application.scss`). Treat these as upstream code: change only as minimal, documented glue
    (see README "Glue patches") and keep AGPL/attribution intact.
  - `app/views/icons/` — copied upstream SVG icon partials; `public/` — copied upstream favicons.
  - `tailwind.config.cjs`, `tailwind.application.config.cjs`, `tailwind.dynamic.config.cjs`,
    `tailwind.form.config.cjs`, `postcss.config.cjs` — upstream Tailwind/DaisyUI configs (commonjs,
    content globs extended to `src/views/**/*.ts` and `src/ui/**/*.js`).
  - `src/ui/` — Vite entry points: `app.js` (page glue: autosubmit uploads, copy, previews),
    `builder.js` (mounts upstream `TemplateBuilder` as `<template-builder>`), `sign.js` (mounts
    upstream `SubmissionForm` as `<submission-form>`), `pdf-preview.js` (pdf.js page previews).
  - `src/views/` — server-rendered HTML in TypeScript, adapted from upstream ERB: `layout.ts`
    (application/plain/form layouts, navbar, flash, 404), `pages.ts` (setup, sign-in, dashboard,
    submissions, detail, send, signer shell, completed, builder shell), `base.ts` (escaping, dates,
    attribution), `icons.ts`/`logo.ts`/`i18n.ts` (generated from upstream; regenerate with
    `scripts/gen-upstream-views.mjs`).
  - `src/routes/pages.ts` — page routes, form posts, upstream-compatible builder endpoints
    (`PUT /templates/:id`, `POST /templates/:id/documents`, `POST /templates_upload`) and signer
    form endpoints (`/s/:token`, `/s/:token/upload`, `/s/:token/attachments/:id`, `/s/:token/view`).
  - `src/routes/{auth,templates,submissions,sign}.ts` — JSON API under `/api/*` (used by tests and
    available to integrations); `src/compat.ts` translates upstream builder payload shapes to/from
    the stored template shape; `src/signing.ts` is the single owner of signer completion;
    `src/submission-create.ts` is the single owner of submission creation + signing links;
    `src/packets.ts` groups submissions into packets (status is always derived from the submissions);
    `src/documents.ts` owns PDF validation/storage; `src/routes/mcp.ts` + `src/mcp/` are the MCP server
    (`/mcp`, static API-token or OAuth 2.1 bearer auth), which reuses those owners; `src/oauth.ts` +
    `src/routes/oauth.ts` are the MCP OAuth authorization server (well-known metadata, dynamic client
    registration, consent, PKCE S256 token exchange, revocation).
  - `migrations/` — D1 SQL migrations. Append new numbered files; never edit an applied migration.
    Keep migrations additive on the live instance (never DELETE/DROP/reseed remote data).
  - `tests/` — Vitest unit tests; `scripts/integration.mjs` — JSON API e2e against a running
    instance; `e2e/` — Playwright full flow (upstream UI) + PDF fixture.
  - `.agents/skills/` — code-quality, frontend-code, product-design (adapted from
    ahmadaccino/skill-templates). Follow them for code, UI, and review work.

## Commands

- `npm run build` (`node scripts/build.mjs`) — Vite build of the copied Vue apps + Tailwind CSS into
  `dist/client` and regenerates `src/generated-assets.ts` from the Vite manifest. Required after
  changing `src/ui/*`, `app/javascript/*`, or when adding new Tailwind classes in `src/views/*`.
- `npm run typecheck` — `tsc --noEmit`; must pass.
- `npm test` — Vitest unit tests; must pass. Do not weaken tests to get green.
- `npm run db:migrate:local` / `npm run db:migrate:remote` — apply D1 migrations.
- `npm run dev:worker` — local Wrangler dev on port 8787 (run `npm run build` first for UI changes).
- `npm run deploy` — builds and deploys with Wrangler.
- `UPSTREAM_DIR=/path/to/docuseal node scripts/gen-upstream-views.mjs` — regenerate icons/logo/English
  strings from an upstream checkout.

## Architecture rules

- Target runtime is Cloudflare Workers (workerd). Do not add Node-only APIs (`fs`, `child_process`,
  `Buffer` in `src/`); use Web APIs (`crypto.subtle`, `fetch`, `Request`/`Response`).
- Two template shapes exist: stored (`shared/types.ts`: `id`, `type`, `required`, `submitterId`,
  `areas[{documentId,page,x,y,w,h}]`) and upstream (`uuid`, `submitter_uuid`, `required`,
  `areas[].attachment_uuid`, `submitters[].uuid/name`, `schema[].attachment_uuid`). Translate only at
  the builder/signing boundaries in `src/compat.ts` / `src/views/pages.ts`; never leak upstream-only
  shapes into the stored format.
- The upstream builder expects `preview_images` URLs; Workers cannot rasterize PDFs, so page previews
  are rendered client-side with pdf.js (`src/ui/pdf-preview.js`) into JPEG data URLs before/after
  mount. Server HTML renders placeholder containers with `data-pdf-page`, `data-document-pdf-url`.
- Signing form flow (upstream `submission_form`): the Vue app posts FormData `values[fieldUuid]` to
  `/s/:slug` (partial steps without `completed=true`, the last with `completed=true`); signatures and
  initials are uploaded as images to `/s/:token/upload` first and referenced by attachment id, which
  `/s/:token` resolves from `signer_attachments` + R2 into PNG data URLs before validation/PDF fill.
  All completion logic goes through `submitSignerValues` in `src/signing.ts`.
- Template builder saves via `PUT /templates/:id` with `{ template: { name, fields, submitters, ... } }`;
  `builderSaveSchema` in `src/compat.ts` validates it and `fromBuilderTemplate` converts it. Only the
  five supported field types (`signature`, `initials`, `text`, `date`, `checkbox`) are accepted/stored;
  the builder entry restricts the palette with the `fieldTypes` prop.
- The signed PDF is produced only once every submitter has completed (`finalize.ts`), stored in R2 at
  `submissions/<id>/signed.pdf`, and the submission marked completed with SHA-256 and size.
- Validate all untrusted input (zod or explicit per-field parsing at the route boundary). Return JSON
  `{ error, message }` for API failures; HTML pages render upstream-style error/flash UI.
- Field areas are normalized to the page (0..1, origin top-left): `{ documentId, page, x, y, w, h }`.
  Convert to PDF points at draw time (`y_bottom = height * (1 - y - h)`).
- Submissions snapshot template fields/roles/documents; editing a template never changes an existing
  submission. Submitters store `template_submitter_id` (the role id fields reference).
- Web routes use upstream paths; the JSON API lives under `/api/*`. Keep both working when changing
  template/submission logic. `/` and protected pages redirect to `/login` when signed out (no
  interstitial).
- Errors must be explicit; never swallow failures silently. Only documented exception: the signer
  "open" audit ping and form `/view` ping are best-effort by design.

## Frontend & UI rules

- Use DocuSeal's upstream Vue apps and Tailwind/DaisyUI `docuseal` theme as-is. Do not invent a new
  visual language: page markup lives in `src/views/*.ts` and should mirror the upstream ERB classes
  and copy (English strings from `src/views/i18n.ts`). No raw hex colours in views; reuse `.base-input`,
  `.base-button`, `.white-button`, DaisyUI `btn`/`badge`/`dropdown` classes.
- `src/ui/builder.js` and `src/ui/sign.js` are thin custom-element wrappers around the copied
  components; keep them free of app logic beyond data-attribute parsing, preview injection and props.
- Client-rendered previews must be progressive: pages stay usable (fields, signing, downloads) while
  PDF previews load, and failures log to console without breaking the form.
- Both mobile (390 px) and desktop (1440 px) layouts come from upstream's responsive classes; verify
  with Playwright/screenshots after UI changes. Builder uses `display:block; width:100%` on its host
  element (not upstream's `class="grid"`).
- Keep the DocuSeal attribution footer (`poweredBy`) and logo on signer/completed pages; keep
  `LICENSE_ADDITIONAL_TERMS` intact.

## Auth, data, and secrets

- Owner bootstrap: only the first account when `users` is empty (conditional INSERT); `/setup` renders
  upstream's Initial Setup page and redirects to `/login` once an owner exists. Never add an open
  signup path or a default password.
- Passwords: PBKDF2-SHA256 100k iterations with random salt. Session tokens hashed in D1.
- Never commit `.dev.vars`, `.env`, API tokens, or account ids. Deployment credentials come from
  the environment (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`).
- Public signing routes are token-scoped (`/sign/:token`, `/s/:token/*`): never expose other
  submitters' fields, tokens, or values. Never wipe or reseed live D1/R2 data; migrations must be
  additive on the live database.

## License & attribution

- Keep the AGPL-3.0 `LICENSE` and `LICENSE_ADDITIONAL_TERMS`; keep visible DocuSeal attribution in
  the UI (auth footer, app footer, signer/completed pages). Upstream: https://github.com/docusealco/docuseal.
- Document copied/adapted upstream files in README when adding anything derived from upstream.

## Verification

- Before committing: `npm run typecheck && npm test`. For API/UI changes also run the integration
  script and Playwright flow against a fresh local instance (`rm -rf .wrangler/state`, migrate,
  restart `wrangler dev`, `node scripts/build.mjs` if assets changed). Report what was actually run;
  do not claim checks that were not executed.
- Leave no dev servers running after a task unless the task requires them.
