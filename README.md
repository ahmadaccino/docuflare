# DocuSeal Cloud — Cloudflare port

A Cloudflare-native port of [DocuSeal](https://github.com/docusealco/docuseal) (open-source document
signing). It uses **DocuSeal's own Vue frontend code, Tailwind/DaisyUI theme and markup** on top of a
TypeScript Worker backend with D1 and R2: upload a PDF, place fields with DocuSeal's template
builder, send signing links, collect signatures in DocuSeal's signing form, and download a flattened
signed PDF with an audit trail page.

> This is an independent port derived from DocuSeal (AGPL-3.0). It is not affiliated with or
> endorsed by DocuSeal, Inc. DocuSeal attribution is kept in every app screen, as required by the
> upstream `LICENSE_ADDITIONAL_TERMS`.

## Attribution, copied upstream code & license

- Derived from **DocuSeal** — <https://github.com/docusealco/docuseal> (AGPL-3.0), studied at commit
  `d1e84d6a2493776a34550b0330c5cfb63ef8db81`.
- License: **AGPL-3.0-or-later**. `LICENSE` is the GNU AGPL v3 text copied from upstream;
  `LICENSE_ADDITIONAL_TERMS` is upstream's Section 7(b) attribution notice, also copied.
- **Copied directly from upstream (unmodified unless noted):**
  - `app/javascript/template_builder/**` — the template builder Vue app (builder, fields, page,
    area, field settings, previews, i18n, styles, etc.).
  - `app/javascript/submission_form/**` — the signing form Vue app (form, areas, signature/initials/
    text/date steps, completed view, signature pad logic via `signature_pad`, i18n, etc.).
  - `app/views/icons/**` — all 150 SVG icon partials (compiled into `src/views/icons.ts` by the
    helper `scripts/gen-upstream-views.mjs`, which reads a local upstream checkout).
  - `public/favicon*.png|ico|svg`, `apple-icon-180x180.png`, `preview.png` — site icons.
  - `tailwind.config.cjs` (upstream `tailwind.config.js`), `tailwind.application.config.cjs`,
    `tailwind.dynamic.config.cjs`, `tailwind.form.config.cjs`, `postcss.config.cjs` — Tailwind 3.4 +
    DaisyUI 3.9 configuration including the upstream `docuseal` theme. Renamed to `.cjs` because this
    package is `"type": "module"`; content globs in `tailwind.application.config.cjs` were extended to
    also scan this repo's `src/views/**/*.ts` and `src/ui/**/*.js`.
  - `app/javascript/application.scss` — upstream Tailwind entry + custom component classes
    (`.base-input`, `.base-button`, `.white-button`, etc.); only the `@config` path was adapted to
    `.cjs`.
  - Logo SVG (`src/views/logo.ts` generated from `app/views/shared/_logo.html.erb`), English UI
    strings (`src/views/i18n.ts` generated from upstream `config/locales/i18n.yml`), and the
    attribution markup (`shared/_powered_by`) are copied from upstream. `scripts/gen-upstream-views.mjs`
    regenerates these three TS files from an upstream checkout (`UPSTREAM_DIR`, default
    `/tmp/docuseal-upstream`).
- **Adapted ERB views**: the Worker-rendered HTML in `src/views/` is a TypeScript translation of the
  upstream ERB templates/layouts for the implemented screens — `layouts/application`, `plain`, `form`,
  `shared/_navbar`, `shared/_title`, `shared/_logo`, `shared/_flash`, `devise/sessions/new`,
  `setup/index`, `templates_dashboard/index`, `templates/_template`, `templates/_dropzone`,
  `templates/_upload_button`, `submissions_dashboard/index`, `templates/_submission`,
  `submissions/new` (adapted send form), `submissions/show` (document preview, signer cards, values,
  event log), `submit_form/show` (signer shell), `submit_form/completed`, and `errors/404`. Rails
  helpers/partials/authorization checks are replaced by plain server-side rendering with the same
  classes and copy; links point at this port's routes. Unimplemented DocuSeal features are omitted.
- **Glue patches to copied files** (kept minimal and marked here):
  - `app/javascript/template_builder/dynamic_editor.js`: imports `dynamic_styles.scss?inline`
    (webpack's CSS-module array shape does not exist under Vite) and passes the CSS string to
    `CSSStyleSheet.replaceSync`.
  - `src/ui/builder.js`: custom element wrapper mounting upstream `TemplateBuilder` (in place of
    upstream `elements/template_builder.js`), restricting field types to the five supported by this
    port, hiding unsupported builder affordances (payment, phone, KBA, verification, conditions,
    dynamic documents, revisions, Google Drive, download, upload/add-page inside the builder), and
    supplying client-rendered page previews (pdf.js) as the `preview_images` URLs upstream expects
    from Rails ActiveStorage. The `<template-builder>` host uses `display: block; width: 100%`
    instead of upstream's `class="grid"` so the builder fills the page correctly without upstream's
    webpack CSS environment.
  - `src/ui/sign.js`: custom element wrapper mounting upstream `submission_form/form.vue` (mirroring
    upstream `app/javascript/form.js`) with this port's data attributes.
- The backend (Workers/Hono, D1 schema, R2 storage, PDF flattening with pdf-lib, auth, tests) is an
  original TypeScript implementation that follows upstream's data model and field semantics.

## What works

- **Owner bootstrap auth**: first visit to a fresh instance shows DocuSeal's Initial Setup page; the
  first account created becomes the owner and sign-up is locked afterwards. Later visits show
  DocuSeal's sign-in page. Protected pages redirect to `/login` (no interstitial). Session cookie +
  PBKDF2-SHA256 password hashing.
- **Templates dashboard**: DocuSeal's templates dashboard (toggle view, heading, upload/create
  controls, template cards, empty-state dropzone). Uploading one or more PDFs creates a template and
  opens its builder.
- **Template builder**: upstream `template-builder` Vue app — drag/drop or draw fields
  (Signature, Initials, Text, Date, Checkbox only — other upstream field types are hidden), move and
  resize, edit labels/required, add signer roles, rename the template. Autosave PUTs to
  `/templates/:id` in upstream's payload shape.
- **Sending**: builder Send / template card Send opens an "Add New Recipients" page (adapted from
  upstream's detailed recipient form) where each signer role gets a name and optional email. Links
  are generated per signer; email is attempted only when the optional Cloudflare Email Sending
  binding is configured.
- **Submissions dashboard**: DocSeal's list cards with status badges, per-signer names/badges,
  copy-link buttons, download buttons, All/Pending/Completed tabs, and view toggle.
- **Submission detail**: upstream-style header with submitter preview, logo/download actions,
  rendered PDF pages with overlaid submitted values, signer cards (role, name, email, status, Copy
  Link / Sign in-person actions, submitted values incl. signature image), and an Event Log.
- **Signing page**: upstream `submission-form` Vue app — document pages with field overlays, DocuSeal
  logo header, sticky bottom sheet with text/date/checkbox steps, signature draw pad + typed
  signature (PNG uploaded to `/s/:token/upload`), progress dots, Complete / Sign and Complete, then
  redirect to the completed page.
- **Completed page**: upstream completed view (DocuSeal logo, signed card, Download documents
  button) with attribution.
- **Signed PDF**: when every signer has finished, the Worker flattens all values onto the source PDF
  (signature PNGs, fitted text, formatted dates, check marks), merges source PDFs, appends an
  audit-trail page, stores it in R2 and records its SHA-256. Signers and admins can download it.
- **Audit trail**: submission created, link created/sent, signer opened (first page view), signer
  completed, document generated — with IP/user agent where applicable — shown in the admin UI and
  included in the signed PDF.

## Not ported (out of scope for this port)

Multi-tenant accounts/teams/roles; template folders, sharing, cloning, archiving, versions; dynamic
documents/templates; HTML/DOCX/Google Drive imports; field types beyond signature, initials, text,
date, checkbox (radio/multiple/file/payment/phone/KBA/verification/stamp/image/cells/formula/
conditional fields are hidden in the builder); field options/formatting; enforced signing order;
decline/resubmit/delegate/invite flows; email templates/reminders/SMS/2FA; SSO/MFA; i18n (English
only); embedded SDKs; bulk CSV/XLSX sends; API keys, DocuSeal-compatible REST API and webhooks;
PDF signature verification; S3/GCS/Azure storage; PostgreSQL/MySQL; native iOS/Android shells; the
settings/profile/account/admin screens; the newsletter/app-tour onboarding prompt. Uploading or
adding pages from inside the builder is disabled — uploads happen from the dashboard; PDF page
previews are rendered client-side with pdf.js rather than Rails ActiveStorage.

## Architecture

```
app/javascript/    Copied upstream DocuSeal frontend source:
  template_builder/  template builder Vue app (used as-is by src/ui/builder.js)
  submission_form/   signing form Vue app (used as-is by src/ui/sign.js)
  application.scss   upstream Tailwind entry + component classes
app/views/icons/   Copied upstream SVG icon partials
public/            Copied upstream favicons / preview image (Vite copies to dist/client)
tailwind.*.cjs     Copied upstream Tailwind/DaisyUI configs (CJS-renamed, content globs adapted)
postcss.config.cjs PostCSS config (tailwindcss + autoprefixer + nesting)
src/
  worker.ts        Worker entry (Hono): /api/* JSON API + server-rendered pages + assets fallback
  routes/
    pages.ts       Server-rendered pages, form posts, builder-compatible endpoints, signer routes
    auth.ts        JSON auth API (owner bootstrap, sessions)
    templates.ts   JSON templates API (list/create/detail/update/upload/file)
    submissions.ts JSON submissions API (list/create/detail/download)
    sign.ts        JSON signer API (sign page data, open, upload, submit, final PDF)
  views/           TypeScript HTML views (layout.ts, pages.ts, base.ts, icons.ts, logo.ts, i18n.ts)
  ui/              Vite entry points: app.js (pages glue + previews), builder.js, sign.js, pdf-preview.js
  compat.ts        Upstream <-> stored template/field/submitter payload translation (builder PUT)
  documents.ts     PDF validation, R2/D1 document storage (shared by upload routes)
  submission-create.ts Shared submission creation + signing links (API and send form)
  signing.ts       Shared signer completion (validation, audit, finalization)
  finalize.ts      Builds/stores the final signed PDF once all signers complete
  pdf/fill.ts      pdf-lib: flatten fields, merge PDFs, append audit trail page
  auth.ts, schemas.ts, store.ts, sign-validation.ts, email.ts, lib.ts, http.ts, middleware.ts, env.ts
shared/types.ts    Shared API/data types
migrations/        D1 SQL migrations (0001_init, 0002_submitter_role, 0003_signer_attachments)
tests/             Vitest unit tests (PDF fill/text extraction, validation, password hashing)
scripts/
  build.mjs        Vite build + manifest -> src/generated-assets.ts (CSS/JS entry map)
  integration.mjs  API end-to-end check against a running instance
  make-fixtures.mjs Generates e2e/fixtures/sample.pdf
e2e/               Playwright full-flow test + sample PDF fixture
.agents/skills/    code-quality, frontend-code, product-design (adapted from skill-templates)
AGENTS.md          Repo conventions for agents
```

Data flow: template PDFs live in R2 under `documents/<id>.pdf`; templates store fields in this
port's normalized shape (`id`, `type`, `required`, `submitterId`, `areas[{documentId,page,x,y,w,h}]`)
and are translated to/from upstream's shape (`uuid`, `submitter_uuid`, `areas[].attachment_uuid`,
`submitters[].uuid/name`, `schema[].attachment_uuid`) at the builder and signing boundaries in
`src/compat.ts`. Submissions snapshot template fields/roles/documents. Signer values are stored on
the `submitters` row; signature/initials images uploaded by the upstream pad are kept in R2 and
recorded in `signer_attachments` so they can be converted into data URLs for PDF flattening. The
final PDF lives at `submissions/<submissionId>/signed.pdf`. Static assets are served by the Worker's
assets binding (`run_worker_first: true`, HTML/pages handled by the Worker, `/assets/*` and files
served from the assets binding).

PDF manipulation uses `pdf-lib` (pure JavaScript, runs in the Workers runtime). Client-side page
previews and the builder/signer page images use `pdfjs-dist` rendered to JPEG data URLs in the
browser (`src/ui/pdf-preview.js`), because Workers cannot rasterize PDFs and this port has no Rails
ActiveStorage preview pipeline.

## Local development

Requirements: Node 24+, npm, wrangler v4 (dev dependency).

```sh
npm install
npm run build                         # Vite build (upstream Vue apps, Tailwind CSS, manifest → src/generated-assets.ts)
npm run db:migrate:local              # apply D1 migrations to the local miniflare database
npm run dev:worker                    # wrangler dev on http://127.0.0.1:8787
```

Open <http://127.0.0.1:8787>. On an empty local database `/` redirects to `/login`, which redirects to
`/setup` showing DocuSeal's **Initial Setup** page; the first account becomes the owner and
sign-up is locked afterwards.

Note: the CSS is built by Tailwind scanning `src/views/*.ts`, `src/ui/*.js` and the copied Vue apps,
so run `npm run build` after adding new Tailwind classes or UI code (server-only HTML logic changes
do not need a rebuild). Re-run `npm run build` also after changing `src/ui/*` entries — the generated
asset map (`src/generated-assets.ts`) must match `dist/client`.

Useful checks:

```sh
npm test                              # Vitest unit tests
npm run typecheck                     # tsc --noEmit
node scripts/make-fixtures.mjs        # regenerate e2e/fixtures/sample.pdf
```

### Admin bootstrap & lock-out

- On a fresh instance with no users, `/setup` renders upstream's Initial Setup form; `POST /setup`
  inserts the owner only if `users` is empty (single conditional INSERT, so concurrent sign-ups
  cannot both win) and signs them in. Every later visit to `/setup` redirects to `/login`.
  `POST /api/auth/signup` also returns `403 signup_locked` once an owner exists.
- To start over on a fresh local database, delete `.wrangler/state`. On a deployed instance, the
  owner can be reset deliberately with `wrangler d1 execute docuseal-db --remote --command
  "DELETE FROM users"` (sessions cascade) — only do this on an abandoned instance, never on live data.

## Deploying to Cloudflare

```sh
export CLOUDFLARE_API_TOKEN=...       # scoped token for the agomi account (Workers, D1, R2 edit)
export CLOUDFLARE_ACCOUNT_ID=...      # agomi account id
npx wrangler whoami                   # confirm the account name before creating resources
npx wrangler d1 create docuseal-db    # put the returned database_id into wrangler.jsonc
npx wrangler r2 bucket create docuseal-docs
npx wrangler d1 migrations apply docuseal-db --remote
npm run deploy                        # scripts/build.mjs + wrangler deploy → https://docuseal-cloudflare.<subdomain>.workers.dev
```

The Worker name is `docuseal-cloudflare`, the D1 database is `docuseal-db`, the R2 bucket is
`docuseal-docs` (see `wrangler.jsonc`). Asset routing is `run_worker_first: true`; the Worker renders
HTML for app routes, serves the JSON API under `/api/*`, and falls back to the assets binding for
`/assets/*` and static files (unknown routes render upstream's 404 page). Migrations are additive:
`0003_signer_attachments.sql` only creates a new table.

### Optional email sending

Signing links are always shown in the admin UI for copying. To additionally send signing emails
through Cloudflare Email Sending, configure a verified sending domain and add a `send_email` binding
named `SEND_EMAIL` plus an `EMAIL_FROM` var in `wrangler.jsonc`:

```jsonc
"send_email": [{ "name": "SEND_EMAIL", "destination_address": "..." }],
"vars": { "EMAIL_FROM": "signing@your-verified-domain.example" }
```

Without the binding, every link reports `not_configured` and the UI shows copy-link actions. Email
failure never blocks submission creation.

## Routes

JSON API (session cookie `ds_session` for admin routes; `/api/sign/:token/*` is token-scoped public):

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/auth/status` | `{ needsSetup, user }` |
| POST | `/api/auth/signup` | Create the owner (only when no users exist) |
| POST | `/api/auth/login` / `/api/auth/logout` | Session auth |
| GET/POST | `/api/templates` | List / create templates |
| GET/PUT | `/api/templates/:id` | Template detail / save name, signers, fields |
| POST | `/api/templates/:id/documents` | Upload a PDF (multipart `file`) |
| GET | `/api/templates/:id/documents/:docId/file` | Fetch a template PDF |
| GET/POST | `/api/submissions` | List / create submissions (returns signing links) |
| GET | `/api/submissions/:id` | Detail with submitters, events, documents |
| GET | `/api/submissions/:id/document` | Download final signed PDF |
| GET | `/api/sign/:token` | Signing page data |
| POST | `/api/sign/:token/open` | Record first open (audit) |
| GET | `/api/sign/:token/documents/:docId` | Source PDF for the signer preview |
| POST | `/api/sign/:token/submit` | Submit JSON values; finalizes when last signer finishes |
| GET | `/api/sign/:token/document/final` | Download final signed PDF once complete |

Server-rendered pages and form endpoints (used by the DocuSeal frontend):

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/` | Templates dashboard (302 `/login` when signed out) |
| GET/POST | `/login`, `/logout` | DocuSeal sign-in page / form session auth |
| GET/POST | `/setup` | DocuSeal Initial Setup page (only while no users exist) |
| GET | `/templates/:id/edit` | Template builder shell mounting `<template-builder>` |
| GET | `/templates/:id` | Redirect to builder |
| POST | `/templates_upload` | Dashboard upload (multipart `files[]`) → creates template → builder |
| PUT | `/templates/:id` | Upstream builder autosave (JSON `{template:{name,fields,submitters,…}}`) |
| POST | `/templates/:id/documents` | Upstream builder upload shape (multipart `files[]`) |
| GET | `/templates/:id/submissions/new` | Add New Recipients page |
| POST | `/templates/:id/submissions` | Send form → creates submission → detail |
| GET | `/submissions` | Submissions dashboard (`?status=pending|completed`) |
| GET | `/submissions/:id` | Submission detail with document preview, signer cards, event log |
| GET | `/sign/:token` | Signing form (mounts `<submission-form>`) or completed view |
| GET | `/sign/:token/completed` | Completed view after signing |
| POST | `/s/:token` | Upstream form step/completion endpoint (FormData `values[uuid]`, `completed`) |
| POST | `/s/:token/upload` | Signature/initials image upload from upstream signature pad |
| GET | `/s/:token/attachments/:id` | Serve uploaded signature image preview to the form |
| POST | `/s/:token/view` | No-op view ping used by the upstream form |

## Security notes

- Passwords: PBKDF2-HMAC-SHA256, 100,000 iterations (Workers maximum), random 16-byte salt. The
  setup form mirrors the API's minimum 8-character password requirement.
- Sessions: random 32-byte tokens stored as SHA-256 hashes in D1, 30-day expiry, `HttpOnly`,
  `SameSite=Lax`, `Secure` on HTTPS.
- Signing links: random 24-byte URL-safe tokens; submitter access is limited to that token's
  submission and its own fields. Signer uploads are scoped to the token's submission/submitter.
- Uploads: `%PDF-` signature check, pdf-lib parse (encrypted/password-protected PDFs rejected),
  25 MB limit. Signature uploads (PNG/JPEG/WebP) are limited to 2 MB and served only to the matching
  signing link; values are validated (PNG magic bytes, dates, required fields) server-side.
- All SQL uses bound parameters; request bodies are validated with zod or parsed field-by-field.

## Tests

- `npm test` — 22 Vitest tests: PDF flattening (values land on pages, signature image embedded,
  audit page appended and paginated, text extracted back with pdf.js), field validation, schema
  bounds, password hashing.
- `node scripts/integration.mjs` — JSON API end-to-end against a fresh running instance:
  bootstrap/lock, login/logout, template + upload, two-signer submission, invalid/forged/duplicate
  submit rejection, final PDF generation, audit events, download, list summaries.
- `BASE_URL=... npx playwright test` — browser flow at 1440×900 and 390×844 against the upstream-style
  UI: setup/sign-in, upload PDF, place Signature/Text/Date/Checkbox fields in DocuSeal's builder,
  send to a signer, complete DocuSeal's signing form (typed signature), reach the completed page,
  download and inspect the signed PDF (flattened text + audit trail page), then check the admin
  submissions list, submission detail/event log and admin PDF download.
