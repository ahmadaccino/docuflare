# DocuSeal Cloud — Cloudflare port

A Cloudflare-native port of [DocuSeal](https://github.com/docusealco/docuseal) (open-source document
signing). Upload a PDF, place fields with a drag-and-drop builder, send signing links, collect
signatures, and download a flattened signed PDF with an audit trail page — all running on
Cloudflare Workers, D1, and R2.

> This is an independent port derived from DocuSeal (AGPL-3.0). It is not affiliated with or
> endorsed by DocuSeal, Inc. DocuSeal attribution is kept in every app screen, as required by the
> upstream `LICENSE_ADDITIONAL_TERMS`.

## Attribution & license

- Derived from **DocuSeal** — <https://github.com/docusealco/docuseal> (AGPL-3.0).
- License: **AGPL-3.0-or-later**. `LICENSE` is the GNU AGPL v3 text copied from the upstream
  repository; `LICENSE_ADDITIONAL_TERMS` is upstream's Section 7(b) attribution notice, also copied.
- The upstream data model (templates / fields / submitters / submissions / audit events) and field
  concepts (signature, initials, text, date, checkbox; normalized page areas) were studied and
  reimplemented in TypeScript. No Ruby or Vue source files were copied; the Vue UI was rewritten as
  a React + TypeScript app with its own styling. Upstream repository studied at commit
  `d1e84d6a2493776a34550b0330c5cfb63ef8db81`.

## What works (MVP)

- **Owner bootstrap auth**: first sign-up on a fresh instance creates the owner account and locks
  further sign-ups. Sign in / sign out with a PBKDF2-hashed password and an HttpOnly session cookie.
- **Templates**: upload one or more PDFs (up to 25 MB each), add signer roles, and place
  signature, initials, text, date, and checkbox fields on PDF pages. Fields can be dragged,
  resized, renamed, marked required/optional, reassigned to another signer, and removed.
- **Submissions**: snapshot a template, add one signer per role with name and optional email,
  generate an unguessable per-signer signing link, and copy/share the links. Email sending is used
  automatically when the optional Cloudflare Email Sending binding is configured; otherwise links
  are shown for manual sharing.
- **Signing page**: PDF preview with field overlays plus a field checklist (mobile-first). Text,
  date, and checkbox inputs; signature/initials via draw pad or typed signature, stored as PNG.
  Required fields are validated client- and server-side.
- **Signed PDF**: when every signer has finished, the Worker flattens all values onto the source
  PDF (signature images, fitted text, formatted dates, check marks), merges multiple source PDFs,
  appends an audit-trail page, stores the result in R2, and records its SHA-256. Both signers and
  the admin can download it.
- **Audit trail**: submission created, link created/sent, signer opened, signer completed, and
  document generated events, with IP address and user agent, shown in the admin UI and included
  in the signed PDF.
- **Dashboard**: template list and submission list with progress (`x / y signed`) and status, plus a
  submission detail page with signer links, audit trail, and download.
- **Responsive UI**: verified at 1440 px and 390 px viewports.

## Not ported (out of scope for this port)

DocuSeal features intentionally left out: multi-tenant accounts/teams and roles, template folders
and sharing, template cloning/archiving/versions, dynamic documents and HTML/DOCX/Google Drive
import, rich field types (radio, multiple, file attachments, payment, phone, KBA, verification,
stamp, image, cells, formula/conditional fields), field options/formatting beyond a single text
value, signing order enforcement, decline/resubmit flows, email templates and reminders, SMS/2FA,
SSO/MFA, i18n/localization, embedded signing/builder SDKs, bulk sends from spreadsheets, API keys
and the DocuSeal-compatible REST API, webhooks, document verification, S3/other storage backends,
and PostgreSQL/MySQL. Everything runs in English only.

## Architecture

```
client/            React 18 + TypeScript SPA (Vite), React Router, pdf.js rendering
  pages/           Auth, Templates, TemplateBuilder, Submissions, NewSubmission, SubmissionDetail, Sign
  components/      AppLayout, PdfViewer, SignatureDialog, BuilderField, StatusBadge, CopyButton, …
  styles.css       Design tokens + component styles (system fonts, light theme)
shared/types.ts    Shared API/data types (fields, areas, submissions, sign page data)
src/               Cloudflare Worker (Hono) — API + business logic
  worker.ts        Entry point; routes /api/auth, /api/templates, /api/submissions, /api/sign
  routes/          auth.ts, templates.ts, submissions.ts, sign.ts
  auth.ts          PBKDF2-SHA256 password hashing (WebCrypto), sessions in D1
  schemas.ts       zod validation of request bodies and template shapes
  pdf/fill.ts      pdf-lib: flatten fields, merge PDFs, append audit trail page
  finalize.ts      Completes a submission once every signer has signed
  store.ts         Row types and mapping helpers
migrations/        D1 SQL migrations (0001_init.sql, 0002_submitter_role.sql)
tests/             Vitest unit tests (pdf fill + text extraction, validation, password hashing)
scripts/           integration.mjs (API end-to-end check), make-fixtures.mjs
e2e/               Playwright full-flow test + sample PDF fixture
.agents/skills/    Project skills copied from ahmadaccino/skill-templates (code-quality,
                   frontend-code, product-design), adapted to this repo's names
```

Data flow: template PDFs live in R2 under `documents/<id>.pdf`; submissions snapshot their
template's fields, roles, and document references; a submitter's field values are stored as JSON
on the `submitters` row; the final PDF lives at `submissions/<submissionId>/signed.pdf`. D1 holds
all relational data. Static assets are served by the Worker's assets binding; `/api/*` runs the
Worker first, and other routes fall back to the SPA (`index.html`).

PDF manipulation uses `pdf-lib` (pure JavaScript, runs in the Workers runtime); client-side PDF
rendering uses `pdfjs-dist` with its worker bundled as a static asset.

## Local development

Requirements: Node 24+, npm, wrangler v4 (installed as a dev dependency).

```sh
npm install
npm run build                         # build client assets into dist/client
npm run db:migrate:local              # apply D1 migrations to the local miniflare database
npm run dev:worker                    # wrangler dev on http://127.0.0.1:8787
```

Open <http://127.0.0.1:8787>. On an empty local database the login page shows **Create your owner
account**; the first account becomes the owner and sign-up is locked afterwards.

Useful checks:

```sh
npm test                              # Vitest unit tests
npm run typecheck                     # tsc --noEmit
node scripts/make-fixtures.mjs        # regenerate e2e/fixtures/sample.pdf
```

### Admin bootstrap & lock-out

- The first `POST /api/auth/signup` inserts the owner only if `users` is empty (single conditional
  INSERT, so concurrent sign-ups cannot both win). Every later sign-up returns `403 signup_locked`.
- To start over on a fresh local database, delete `.wrangler/state`. On a deployed instance, the
  owner can be reset deliberately with `wrangler d1 execute docuseal-db --remote --command
  "DELETE FROM users"` (this also invalidates sessions via cascade) — only do this before real use.

## Deploying to Cloudflare

```sh
export CLOUDFLARE_API_TOKEN=...       # scoped token for the agomi account (Workers, D1, R2 edit)
export CLOUDFLARE_ACCOUNT_ID=...      # agomi account id
npx wrangler whoami                   # confirm the account name before creating resources
npx wrangler d1 create docuseal-db    # put the returned database_id into wrangler.jsonc
npx wrangler r2 bucket create docuseal-docs
npx wrangler d1 migrations apply docuseal-db --remote
npm run deploy                        # vite build + wrangler deploy → https://docuseal-cloudflare.<subdomain>.workers.dev
```

The Worker name is `docuseal-cloudflare`, the D1 database is `docuseal-db`, and the R2 bucket is
`docuseal-docs` (see `wrangler.jsonc`). No custom domain is required. After deploying to a fresh
instance, open the Worker URL and create the owner account in the browser.

### Optional email sending

Signing links are always returned to the admin UI so they can be copied. To additionally send
signing emails through Cloudflare Email Sending, configure a verified sending domain and add a
`send_email` binding named `SEND_EMAIL` plus an `EMAIL_FROM` var in `wrangler.jsonc`:

```jsonc
"send_email": [{ "name": "SEND_EMAIL", "destination_address": "..." }],
"vars": { "EMAIL_FROM": "signing@your-verified-domain.example" }
```

If the binding is absent, every link reports `not_configured` and the UI shows a "Share manually"
chip instead. Email failure never blocks submission creation.

## API overview

All admin routes require the session cookie (`ds_session`); `/api/sign/:token/*` routes are public
and scoped to the token.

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
| GET | `/api/sign/:token` | Signing page data (fields for this signer) |
| POST | `/api/sign/:token/open` | Record first open (audit) |
| GET | `/api/sign/:token/documents/:docId` | Source PDF for the signer preview |
| POST | `/api/sign/:token/submit` | Submit field values; finalizes when last signer finishes |
| GET | `/api/sign/:token/document/final` | Download final signed PDF once complete |

## Security notes

- Passwords: PBKDF2-HMAC-SHA256, 100,000 iterations (Workers maximum), random 16-byte salt.
- Sessions: random 32-byte tokens stored as SHA-256 hashes in D1, 30-day expiry, `HttpOnly`,
  `SameSite=Lax`, `Secure` on HTTPS.
- Signing links: random 24-byte URL-safe tokens; submitter access is limited to that token's
  submission and only to fields owned by the matching template signer role.
- Uploads: `%PDF-` signature check, pdf-lib parse (encrypted/password-protected PDFs rejected),
  25 MB limit. Signature images must be valid PNG data URLs under 500 KB.
- All SQL uses bound parameters; request bodies are validated with zod before persistence.

## Tests

- `npm test` — 22 Vitest tests: PDF flattening (values land on pages, signature image embedded,
  audit page appended and paginated, text extracted back with pdf.js), field validation, schema
  bounds, password hashing.
- `node scripts/integration.mjs` — API end-to-end against a fresh running instance:
  bootstrap/lock, template + upload, two-signer submission, invalid submit rejection, final PDF
  generation, audit events, download.
- `BASE_URL=... npx playwright test` — browser flow at 1440×900 and 390×844 (sign up or sign in,
  build template, send, sign, download signed PDF, verify admin views).
