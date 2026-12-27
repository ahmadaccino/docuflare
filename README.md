# DocuFlare

[![License: AGPL-3.0-or-later](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue.svg)](LICENSE)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-6E56CF)](https://modelcontextprotocol.io)

**Self-hosted e-signing that runs entirely on Cloudflare's edge.** Upload a PDF, place fields with
DocuSeal's real template builder, send one link per signer, collect signatures in DocuSeal's signing
form, and download a flattened signed PDF with an audit-trail page — running on **Cloudflare Workers,
D1 and R2**, with optional **Cloudflare Email Sending** for invitations and notices. No servers, no
containers, no database to babysit. Bundle
several documents into a signing packet so each signer gets one email and one link, let an AI agent
drive the whole flow through the hosted **MCP server at `/mcp`**, and react to signing events with
**HMAC-signed webhooks**.

- Repository: <https://github.com/ahmadaccino/docuflare>
- Live demo: <https://docuflare.ahmad-096.workers.dev> (owner sign-in required; public signer links
  open normally)

> **License & attribution.** DocuFlare is an independent, **AGPL-3.0-or-later** project derived from
> [DocuSeal](https://github.com/docusealco/docuseal). It is not affiliated with or endorsed by
> DocuSeal, Inc. The upstream `LICENSE` and `LICENSE_ADDITIONAL_TERMS` (Section 7(b) attribution
> notice) are kept; the DocuSeal logo and the **"Powered by DocuSeal"** footer are rendered where
> upstream renders them. Full details: [Attribution, copied upstream code &
> license](#attribution-copied-upstream-code--license).

## Key features

- **Edge-hosted e-signing.** A single Cloudflare Worker serves the UI, the REST API, the MCP server
  and the signing links. Documents live in R2, everything else in D1. No Node server, no Postgres,
  no container.
- **DocuSeal's actual UI.** The template builder (`app/javascript/template_builder`) and the signing
  form (`app/javascript/submission_form`) are upstream DocuSeal Vue apps, used as-is and styled with
  the upstream Tailwind + DaisyUI `docuseal` theme. Field placement, the signature pad, page previews,
  the completed view and the attribution are DocuSeal's, not a lookalike.
- **Signing packets.** Send 1–20 documents to 1–20 signers behind **one request, one email and one
  link per signer** at `/packet/<token>`. The signer sees "Document 2 of 3", a progress bar and every
  document's state; finishing one opens the next on the same page, and the last screen gives them a
  signed PDF download for each document. Each document remains a normal submission with its own
  fields, audit trail, signed PDF and webhooks.
- **AI agents via MCP.** A stateless Streamable HTTP MCP server at `/mcp` with **13 tools** lets
  Claude, Cursor, or any MCP client upload a PDF, send it for signature, create and track packets,
  fetch signed PDFs and manage webhooks — authenticated with an API token or OAuth 2.1.
- **Signed webhooks.** `form.*`, `submission.*`, `template.*` and `packet.*` events delivered as JSON
  POSTs signed with the webhook's HMAC secret using DocuSeal's `X-Docuseal-Signature` header plus
  GitHub-style `X-Hub-Signature-256` and Stripe-style `Webhook-Signature`.
- **Real signed documents.** When the last signer finishes, the Worker flattens every field onto the
  PDF (signatures, typed text, dates, check marks, selects, cells and more), merges multi-document
  templates, appends an audit-trail page, stores the result in R2 and records its SHA-256.
- **Self-hosted on your own Cloudflare account.** One Worker, one D1 database, one R2 bucket,
  optional Email Sending binding. Additive SQL migrations; D1 and R2 are the only state.
- **Drop-in REST API and upgradeable UI.** DocuSeal-compatible REST endpoints under `/api/*`
  (`X-Auth-Token`) alongside the session-authenticated UI, plus admin settings for email providers,
  API tokens, webhooks and users.

## Quick start: self-hosting on Cloudflare

Requirements: Node 24+, npm, a Cloudflare account, and `wrangler` v4 (already a dev dependency, so
`npx wrangler` / `npm run` use it).

### 1. Install and log in

```sh
npm install
npx wrangler login
npx wrangler whoami            # confirm the account you are deploying to
```

### 2. Create D1 and R2, then bind them in `wrangler.jsonc`

```sh
npx wrangler d1 create docuseal-db       # copy the printed database_id
npx wrangler r2 bucket create docuseal-docs
```

Edit `wrangler.jsonc` so the bindings match your account:

```jsonc
{
  "name": "docuflare",                    // Worker name; change if you like
  "main": "src/worker.ts",
  "assets": { "directory": "./dist/client", "binding": "ASSETS", "run_worker_first": true },
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "docuseal-db",
      "database_id": "<from wrangler d1 create>",
      "migrations_dir": "migrations"
    }
  ],
  "r2_buckets": [{ "binding": "DOCS", "bucket_name": "docuseal-docs" }]
}
```

The repo's `wrangler.jsonc` also carries the maintainer's `send_email` binding, `EMAIL_FROM` var and
D1 `database_id`; replace those with your own values (or remove the optional email binding).

### 3. Apply D1 migrations

```sh
npm run db:migrate:local    # wrangler d1 migrations apply docuseal-db --local
npm run db:migrate:remote   # wrangler d1 migrations apply docuseal-db --remote
```

Migrations in `migrations/` are `0001_init.sql`, `0002_submitter_role.sql`,
`0003_signer_attachments.sql`, `0004_parity.sql`, `0005_decline_and_email.sql` and
`0006_packets.sql`. All are additive (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN`, new indexes), so
applying new ones to an existing database never rewrites prior data.

### 4. Build and run locally

```sh
npm run build          # Vite build → dist/client + src/generated-assets.ts
npm run dev:worker     # wrangler dev on http://127.0.0.1:8787
```

Open <http://127.0.0.1:8787>. On an empty database `/` redirects to `/login`, which redirects to
`/setup` with DocuSeal's **Initial Setup** page; the first account becomes the owner and sign-up is
locked afterwards.

Re-run `npm run build` after changing `src/ui/*`, `app/javascript/*` or adding Tailwind classes in
`src/views/*` — the CSS is built by Tailwind scanning those files and `src/generated-assets.ts` must
match `dist/client`.

### 5. Optional: Cloudflare Email Sending

Signing links are always shown in the admin UI for copying. To also email invitations and notices
through Cloudflare Email Sending, add a `send_email` binding named `SEND_EMAIL` and an `EMAIL_FROM`
var pointing at a verified sender address:

```jsonc
{
  "send_email": [
    { "name": "SEND_EMAIL", "allowed_sender_addresses": ["signing@your-verified-domain.example"] }
  ],
  "vars": {
    "EMAIL_FROM": "signing@your-verified-domain.example",
    "APP_URL": "https://your-worker.your-subdomain.workers.dev"
  }
}
```

- Without the binding, every link reports `not_configured` and the UI shows copy-link actions; email
  failure never blocks submission creation, signing or declining.
- `APP_URL` is the fallback public origin for absolute links when a request origin is not available.
- You can instead configure Resend, Postmark, Mailgun, a custom HTTP relay, or the Cloudflare
  binding under **Settings → Email** at runtime (providers are stored in D1; optionally set the
  `APP_SECRET` secret with `npx wrangler secret put APP_SECRET` to encrypt stored credentials with
  AES-GCM at rest).

### 6. Deploy

```sh
npm run deploy         # node scripts/build.mjs && wrangler deploy
```

The Worker is deployed as `docuflare` (rename it in `wrangler.jsonc` if you want) and becomes
reachable at `https://<worker-name>.<your-subdomain>.workers.dev`.

### 7. Bootstrap the owner account

Open the deployed URL. With no users, `/setup` renders DocuSeal's Initial Setup form; `POST /setup`
creates the owner only when the users table is empty and signs them in. Every later visit to
`/setup` redirects to `/login`.

To start over on a local database, delete `.wrangler/state`. On a deployed instance, the owner can
be reset deliberately with
`npx wrangler d1 execute docuseal-db --remote --command "DELETE FROM users"` (sessions cascade) —
only do this on an abandoned instance, never on live data.

### 8. API tokens

Go to **Settings → API** and generate a token. It is shown once, stored only as a SHA-256 hash, and
there is one token per user: generating a new one revokes the old one. Use it as `X-Auth-Token` on
the REST API and as `Authorization: Bearer <token>` (or `X-Auth-Token`) on `/mcp`.

### 9. Connect the MCP server

Point any MCP client at `https://<your-worker-url>/mcp` with your API token:

```json
{
  "mcpServers": {
    "docuflare": {
      "type": "http",
      "url": "https://<your-worker-url>/mcp",
      "headers": { "Authorization": "Bearer <API token>" }
    }
  }
}
```

See [MCP server](#mcp-server) for the tool list, transport details and curl examples.

OAuth-only clients such as ChatGPT custom connectors don't need an API token: choose OAuth as the
connector's authentication method and DocuFlare registers the client, signs you in and asks you to
approve access. See [OAuth for OAuth-only clients](#oauth-for-oauth-only-clients-chatgpt-dots-claude).

### 10. Webhooks

Go to **Settings → Webhooks**, enter an https URL, pick the events and copy the generated HMAC
signing secret, then verify deliveries as shown in [Webhook payloads and signatures](#webhook-payloads-and-signatures).
The same webhooks can be created and removed by an agent with the `create_webhook`, `list_webhooks`
and `delete_webhook` MCP tools.

### Bindings, vars and secrets

| Name | Where | Purpose |
| --- | --- | --- |
| `DB` | `d1_databases` (required) | Users, sessions, templates, submissions, submitters, packets, API tokens, webhooks and delivery log, audit events, login attempts |
| `DOCS` | `r2_buckets` (required) | Template PDFs (`documents/<id>.pdf`), signer signature uploads, final signed PDFs (`submissions/<id>/signed.pdf`) |
| `ASSETS` | `assets` (required) | Built Vite assets in `./dist/client`; `run_worker_first: true` keeps app routes on the Worker |
| `SEND_EMAIL` | `send_email` (optional) | Cloudflare Email Sending binding used when no provider is configured in Settings → Email |
| `EMAIL_FROM` | `vars` (optional) | Verified sender address for `SEND_EMAIL` |
| `APP_URL` | `vars` or secret (optional) | Fallback public origin for absolute links |
| `APP_SECRET` | secret (optional) | Encrypts stored email provider credentials at rest (AES-GCM) |

## What works

- **Owner bootstrap auth**: first visit to a fresh instance shows DocuSeal's Initial Setup page; the
  first account created becomes the owner and sign-up is locked afterwards. Later visits show
  DocuSeal's sign-in page. Protected pages redirect to `/login` (no interstitial). Session cookie +
  PBKDF2-SHA256 password hashing.
- **Templates dashboard**: DocuSeal's templates dashboard (toggle view, heading, upload/create
  controls, template cards, empty-state dropzone). Uploading one or more PDFs creates a template and
  opens its builder.
- **Template builder**: upstream `template-builder` Vue app — drag/drop or draw all supported field
  types (signature, initials, text, date, checkbox, number, select, radio, multiple, image, file,
  stamp, cells, phone), move and resize, edit labels/required/options/preferences, add/rename/remove
  signer roles, rename the template, upload/add documents inside the builder, and open a read-only
  form preview (`/templates/:id/form`) and template preferences (`/templates/:id/preferences`).
  Autosave PUTs to `/templates/:id` in upstream's payload shape.
- **Sending**: builder Send / template card Send opens an "Add New Recipients" page (adapted from
  upstream's detailed recipient form) where each signer role gets a name and optional email, plus an
  optional custom subject/message, a preserved/any signing-order option, a `send_email` toggle
  (default on when email is configured; disabled with a copy-link note when not), and "Add New" rows
  to send several submissions at once. Links are generated per signer; invitation emails are sent
  through the configured provider when enabled.
- **Email delivery (Settings → Email)**: configure Resend API, Postmark API, Mailgun API (domain +
  US/EU region), a Custom Webhook / HTTP relay (JSON `{to, from, subject, text, html}` with optional
  Authorization header), or Cloudflare Email Sending when a `send_email` binding is present (the
  legacy `SEND_EMAIL`/`EMAIL_FROM` path still works). Stored credentials are never rendered back
  (masked, blank keeps the stored value) and are AES-GCM encrypted at rest when `APP_SECRET` is set.
  A "Send test email" form reports provider success/error without leaking credentials. Invitations,
  re-sends, completion notifications (owner + submitters) and decline notifications (owner + other
  submitters) are sent when configured and their outcomes are logged in the audit trail; failures
  never block submission creation, signing or declining.
- **Decline flow**: signers can decline from the signing page (upstream copy/modal with an optional
  reason). Declining marks the submitter and submission declined (D1 `declined_at`/`decline_reason`),
  blocks signing for all parties, shows the upstream "Form has been declined on" page on revisit,
  adds a Declined filter tab + badge + reason to the submissions list and detail page, emits the
  `form.declined` webhook with HMAC/delivery logging, logs a `decline_form` audit event, and exposes
  declined fields in the REST API. The decline form POST is CSRF-protected.
- **Template management**: clone, archive + archived list + restore, permanent delete, dashboard
  search, and rename (builder title edit persists).
- **Multi-party & signing order**: add/rename/remove parties in the builder; per-submitter copy
  link, resend email (when configured) and sign in-person on the detail page; preserved signing
  order shows later signers an "Awaiting completion by the other party" page until earlier parties
  finish, then notifies the next signer.
- **Submissions management**: status tabs with counts, search, archive + archived list + restore,
  permanent delete, combined signed-PDF + audit-certificate download, and per-submission event log.
- **Settings**: Profile (name/email + password change with current-password check), API (generate /
  rotate a token shown once, stored hashed), Webhooks (URL + event selection + HMAC secret + last
  delivery status), Email providers, and a Users list.
- **REST API**: DocuSeal-compatible endpoints authenticated with `X-Auth-Token`
  (`GET/POST /api/templates`, `GET /api/templates/:id`, `GET/POST /api/submissions`,
  `GET /api/submissions/:id`, `GET /api/submitters/:id`), with prefill by field name. The existing
  session-cookie `/api/*` endpoints continue to work.
- **Webhooks**: `form.viewed`, `form.started`, `form.completed`, `form.declined`,
  `submission.created`, `submission.completed`, `submission.archived`, `template.created`,
  `template.updated`, `template.archived`, `packet.created` and `packet.completed` events delivered
  via `ctx.waitUntil(fetch(...))` with DocuSeal, GitHub and Stripe style HMAC headers (see
  [Webhook payloads and signatures](#webhook-payloads-and-signatures)); delivery status logged in D1
  and shown on the Webhooks settings page.
- **Signing packets**: send several documents to the same people with one email and one link; they sign
  them one after another on the same page (see [Signing packets](#signing-packets)).
- **MCP server**: `/mcp` lets an AI agent send PDFs for signature, track them and manage webhooks (see
  [MCP server](#mcp-server)).
- **Security**: login rate limiting (5 failures / 15 min per IP and per email, stored in D1),
  security headers (CSP with `frame-ancestors 'none'`, X-Frame-Options, X-Content-Type-Options,
  Referrer-Policy, Permissions-Policy, HSTS on HTTPS), CSRF double-submit token on all
  cookie-authenticated HTML form posts (hidden `_csrf` input injected server-side + `X-CSRF-Token`
  for the Vue apps), and HttpOnly/SameSite=Lax/Secure session cookies. Failed login keeps the email
  and renders the flash with HTTP 200.
- **Submissions dashboard**: DocuSeal's list cards with status badges, per-signer names/badges,
  copy-link buttons, download buttons, All/Pending/Completed/Declined tabs with counts (2×2 grid on
  mobile, single row on desktop), and view toggle. Mobile heading/tabs are tuned so "Submissions"
  and all tab labels render without mid-word truncation at 390px and 360px.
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
  (signature PNGs, fitted text, formatted dates, check marks, cells drawn in a single row per
  upstream `generate_result_attachments.rb` with right-align support and font shrinking), merges
  source PDFs, appends an audit-trail page, stores it in R2 and records its SHA-256. Signers and
  admins can download it.
- **Audit trail**: submission created, link created/sent, signer opened (first page view), signer
  completed, document generated — with IP/user agent where applicable — shown in the admin UI and
  included in the signed PDF.

## Not ported (out of scope for this port)

Multi-tenant accounts/teams/roles; template folders/sharing/versions; dynamic documents/templates;
HTML/DOCX/Google Drive imports; payment/KBA/verification/formula/conditional field types; SMS
verification (phone is a plain input); resubmit/delegate/invite flows; email
templates/reminders/2FA; SSO/MFA; i18n (English only); embedded SDKs; bulk CSV/XLSX sends; PDF
signature verification; S3/GCS/Azure storage; PostgreSQL/MySQL; native iOS/Android shells; the
newsletter/app-tour onboarding prompt. PDF page previews are rendered client-side with pdf.js
rather than Rails ActiveStorage.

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
    mcp.ts         MCP Streamable HTTP endpoint (JSON-RPC, auth, CORS)
    oauth.ts       MCP OAuth 2.1 server (well-known metadata, DCR, authorize/consent, token, revoke)
    packets.ts     Packet signing page (/packet/:token) and dashboard page (/packets/:id)
  mcp/             MCP tools (tools.ts) and PDF -> template creation (pdf-template.ts)
  safe-url.ts      https-only, public-host URL guard and capped PDF download
  urls.ts          Absolute links returned by MCP tools and webhooks
  views/           TypeScript HTML views (layout.ts, pages.ts, packets.ts, base.ts, icons.ts, logo.ts, i18n.ts)
  ui/              Vite entry points: app.js (pages glue + previews), builder.js, sign.js, pdf-preview.js
  compat.ts        Upstream <-> stored template/field/submitter payload translation (builder PUT)
  documents.ts     PDF validation, R2/D1 document storage (shared by upload routes)
  packets.ts       Signing packets: creation, derived status, completion event
  submission-create.ts Shared submission creation + signing links (API and send form)
  signing.ts       Shared signer completion (validation, audit, finalization)
  finalize.ts      Builds/stores the final signed PDF once all signers complete
  pdf/fill.ts      pdf-lib: flatten fields, merge PDFs, append audit trail page
  auth.ts, api-tokens.ts, oauth.ts, webhooks.ts, decline.ts, email.ts, rate-limit.ts, schemas.ts, store.ts,
  sign-validation.ts, lib.ts, http.ts, middleware.ts, env.ts
shared/types.ts    Shared API/data types
migrations/        D1 SQL migrations (0001_init ... 0007_oauth)
tests/             Vitest unit tests (MCP, OAuth, packets, PDF fill, validation, parity, decline/email, auth)
scripts/
  build.mjs        Vite build + manifest -> src/generated-assets.ts (CSS/JS entry map)
  integration.mjs  API end-to-end check against a running instance
  make-fixtures.mjs Generates e2e/fixtures/sample.pdf
  gen-upstream-views.mjs Regenerates icons/logo/i18n from an upstream checkout
e2e/               Playwright flows (flow, parity, run4, signing-packets) + sample PDF fixture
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

## Routes

JSON API (session cookie `ds_session` for admin routes; `/api/sign/:token/*` is token-scoped public):

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/auth/status` | `{ needsSetup, user }` |
| POST | `/api/auth/signup` | Create the owner (only when no users exist; `403 signup_locked` afterwards) |
| POST | `/api/auth/login` / `/api/auth/logout` | Session auth |
| GET | `/api/auth/me` | Current user |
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
| POST | `/api/sign/:token/decline` | Decline with an optional reason |
| GET | `/api/sign/:token/document/final` | Download final signed PDF once complete |

Server-rendered pages and form endpoints (used by the DocuSeal frontend):

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/` , `/templates` | Templates dashboard (302 `/login` when signed out) |
| GET/POST | `/login`, `/logout` | DocuSeal sign-in page / form session auth |
| GET/POST | `/setup` | DocuSeal Initial Setup page (only while no users exist) |
| GET | `/templates/:id/edit` | Template builder shell mounting `<template-builder>` |
| GET | `/templates/:id` | Redirect to builder |
| POST | `/templates_upload` | Dashboard upload (multipart `files[]`) → creates template → builder |
| PUT | `/templates/:id` | Upstream builder autosave (JSON `{template:{name,fields,submitters,…}}`) |
| POST | `/templates/:id/documents` | Upstream builder upload shape (multipart `files[]`) |
| GET | `/templates/:id/preview/documents/:docId` | Source PDF for the builder preview |
| GET | `/templates/:id/submissions/new` | Add New Recipients page |
| POST | `/templates/:id/submissions` | Send form → creates submission → detail |
| GET | `/submissions` | Submissions dashboard (`?status=pending|completed|declined`) |
| GET | `/submissions/:id` | Submission detail with document preview, signer cards, event log |
| GET | `/sign/:token` | Signing form (mounts `<submission-form>`) or completed view |
| POST | `/sign/:token/decline` | Signer decline form POST (CSRF-protected) |
| GET | `/sign/:token/completed` | Completed view after signing |
| GET | `/packet/:token` | One signer's packet: progress, current signing form, final summary (`?document=N` opens one document) |
| POST | `/packet/:token/documents/:position/decline` | Decline one document, then return to the packet |
| GET | `/packets/:id` | Packet progress and signed PDFs (login required) |
| POST | `/s/:token` | Upstream form step/completion endpoint (FormData `values[uuid]`, `completed`) |
| POST | `/s/:token/upload` | Signature/initials image upload from upstream signature pad |
| GET | `/s/:token/attachments/:id` | Serve uploaded signature image preview to the form |
| POST | `/s/:token/view` | No-op view ping used by the upstream form |
| GET/POST | `/templates/:id/preferences` | Template preferences (signing order, message, expiration) |
| GET | `/templates/:id/form` | Read-only signer-form preview of the template |
| POST | `/templates/:id/clone|archive|restore|delete` | Template management |
| GET | `/templates/archived` | Archived templates list |
| POST | `/submissions/:id/archive|restore|delete` | Submission management |
| POST | `/submissions/:id/submitters/:sid/resend` | Re-send a signing email (when configured) |
| GET/POST | `/settings/profile`, `/settings/profile/password` | Profile + password change |
| GET/POST | `/settings/api`, `/settings/api/rotate` | API token (shown once, stored hashed) |
| GET/POST | `/settings/webhooks`, `/settings/webhooks/:id/delete` | Webhook URLs + events + HMAC secret |
| GET | `/settings/email`, `POST /settings/email`, `POST /settings/email/test` | Email provider settings and test email |
| GET | `/settings/users` | Users list |
| GET | `/fonts/:file`, `/robots.txt`, `/logo.svg` | Vendored font / static assets |

REST API (also accepts the session cookie; `X-Auth-Token` selects the DocuSeal-shaped responses):
`GET/POST /api/templates`, `GET /api/templates/:id`, `GET/POST /api/submissions`,
`GET /api/submissions/:id`, `GET /api/submitters/:id`.

## MCP server

`https://<your-worker-url>/mcp` is a stateless [MCP](https://modelcontextprotocol.io) server over
Streamable HTTP. It speaks JSON-RPC 2.0 over `POST` (batches of 1–20 messages accepted), supports
protocol versions `2025-06-18`, `2025-03-26` and `2024-11-05`, and does not open a GET SSE stream
(`GET` returns 405; `DELETE` returns 204). CORS is open (`Access-Control-Allow-Origin: *`) with
`Access-Control-Expose-Headers: Mcp-Session-Id, WWW-Authenticate`.

To connect a client, generate a token in **Settings → API**, then give the client the URL and one
header:

```json
{
  "mcpServers": {
    "docuflare": {
      "type": "http",
      "url": "https://<your-worker-url>/mcp",
      "headers": { "Authorization": "Bearer <API token>" }
    }
  }
}
```

`X-Auth-Token: <API token>` works too. There is one token per user: generating a new one revokes the
old one. The token has the same access as the REST API, so treat it like a password. Browser
sessions are not accepted on `/mcp`.

### OAuth for OAuth-only clients (ChatGPT, Dots, Claude)

Some MCP clients cannot send a static `Authorization` header, so `/mcp` is also an OAuth 2.1
protected resource. In ChatGPT, add a custom connector with URL `https://<your-worker-url>/mcp` and
authentication **OAuth**. The client discovers the endpoints on its own, registers itself (Dynamic
Client Registration), sends you to DocuFlare to sign in, and shows a consent screen to approve
"Read and send documents for signature via MCP". Approval returns an authorization code exchanged
for a one-hour access token plus a rotating 30-day refresh token with PKCE `S256`.

What is served:

- `/.well-known/oauth-protected-resource` (and `/mcp` suffix) — RFC 9728 protected-resource metadata.
- `/.well-known/oauth-authorization-server` and `/.well-known/openid-configuration` — RFC 8414 metadata.
- `POST /oauth/register` — RFC 7591 dynamic client registration (public and confidential clients).
- `GET`/`POST /oauth/authorize` — sign-in redirect, consent screen and code issuance.
- `POST /oauth/token` — authorization-code (PKCE S256) and refresh-token grants.
- `POST /oauth/revoke` — RFC 7009 token revocation.

The `/mcp` 401 response advertises `WWW-Authenticate: Bearer realm="docuflare",
resource_metadata="https://<your-worker-url>/.well-known/oauth-protected-resource"`, which is how
clients like ChatGPT find the flow. Static API tokens keep working unchanged for clients that can
send headers: there is no need to regenerate anything, and existing tokens are never modified.

```sh
curl "https://<your-worker-url>/mcp" \
  -H "Authorization: Bearer $DOCUFLARE_TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'

curl "https://<your-worker-url>/mcp" \
  -H "Authorization: Bearer $DOCUFLARE_TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"send_pdf_for_signature","arguments":{
        "pdf_url":"https://example.com/lease.pdf","title":"Lease",
        "signers":[{"name":"Ada Lovelace","email":"ada@example.com"}],"send_email":false}}}'
```

All **13** tools:

| Tool | Inputs | Returns |
| --- | --- | --- |
| `send_pdf_for_signature` | `pdf_base64` or `pdf_url`, `signers[{name,email,role?}]`, `filename?`, `title?`, `fields?`, `send_email?`, `order?` | `template_id`, `template_edit_url`, `submission_id`, `submission_url`, `status`, `submitters[{id,name,email,role,signing_url,email_status,message_id}]` |
| `list_templates` | `q?`, `archived?`, `limit?` | `total`, `templates[]` |
| `create_template_from_pdf` | `pdf_base64` or `pdf_url`, `roles?`, `fields?`, `filename?`, `title?` | `template_id`, `name`, `page_count`, `builder_url`, `roles`, `field_count` |
| `create_submission` | `template_id`, `signers`, `name?`, `send_email?`, `order?` | `submission_id`, `submission_url`, `status`, `submitters[]` |
| `list_submissions` | `status?` (`pending`, `completed`, `declined`), `q?`, `template_id?`, `limit?` | `total`, `submissions[]` with signer statuses |
| `get_submission` | `submission_id` | Status, `signers[]` (`signing_url`, `signed_at`, `declined_at`, `decline_reason`), `events[]`, `signed_document_url` |
| `get_signed_document` | `submission_id`, `include_base64?` | `signed_document_url`, `filename`, `size_bytes`, `pdf_base64` (files up to 5 MB) |
| `list_webhooks` | none | `webhooks[]` with the last delivery; never the secret |
| `create_webhook` | `url`, `events?` | `webhook_id`, `url`, `events`, `secret` (generated server-side, shown only here) |
| `delete_webhook` | `webhook_id` | `webhook_id`, `deleted` |
| `send_packet_for_signature` | `title`, `documents[{pdf_base64 or pdf_url, filename?, title?, fields?}]` (1 to 20), `signers[{name,email,role?}]` (1 to 20), `send_email?`, `order?` | `packet_id`, `title`, `packet_url`, `status`, `documents[{position,title,template_id,submission_id,submission_url}]`, `signers[{name,email,role,packet_signing_url,email_status,message_id}]` |
| `get_packet` | `packet_id` | `status`, `completed_documents`, `total_documents`, `signers[]` (`packet_signing_url`, own progress), `documents[]` (`submission_id`, `status`, `signed_document_url`) |
| `list_packets` | `status?` (`pending`, `completed`, `declined`), `limit?` | `total`, `packets[]` with progress |

- **Fields** are `{type, role?, page, x, y, w, h, required?, name?, options?}`. `page` starts at 1.
  Coordinates are fractions of the page (0 to 1) from the top-left corner. Types: `signature`, `initials`,
  `text`, `date`, `checkbox`, `number`, `select` (needs `options`), `image`, `file`, `stamp`, `phone`.
- **Automatic fields:** when `send_pdf_for_signature` gets no `fields`, each signer gets a signature and a
  date in their own row at the bottom of the last page. The PDF content is not inspected, so text already
  there can end up underneath; pass `fields` for such documents.
- **Email:** `send_email` defaults to true and only controls signing invitations. Completion and decline
  notices are sent whenever email is configured. `email_status` is `sent`, `failed`, `deferred` (emailed
  when the previous signer finishes), `skipped` or `not_configured`.
- **Order:** `preserved` (the default for `send_pdf_for_signature` and `send_packet_for_signature`) makes
  signers sign in turn; `random` lets anyone sign at any time. `create_submission` uses the template's
  setting unless told otherwise.
- **`pdf_url`** and webhook URLs must be https and must not name a localhost, private or link-local host.
  Redirects are re-checked. PDFs are limited to 25 MB.
- **`signed_document_url`** contains a signer's token and opens without signing in. Share it only with
  people who may see the document.

Bad arguments and failed operations come back as tool results with `isError: true`. The MCP server is
stateless: there are no sessions to resume.

### Agent Skill

DocuFlare ships an installable Agent Skill (`skills/docuflare/SKILL.md`) that teaches an agent how
to use this MCP server — connecting with a static token or OAuth, sending PDFs and packets,
templates, status checks, downloads, webhooks and field placement. Install it with the `skills`
CLI:

```bash
npx skills add ahmadaccino/docuflare --skill docuflare
```

`--skill docuflare` installs just the DocuFlare skill, skipping the internal development skills
that live in this repo.

The skill is a plain `SKILL.md` directory, so it also works by copying
`skills/docuflare/` into `.agents/skills/` (Codex and other Agent Skills clients),
`.claude/skills/` (Claude Code), or the skills directory of your agent (for example Cursor's or
OpenClaw's). It uses `https://<your-worker-url>/mcp` as a placeholder, so it works with any
self-hosted deployment.

## Signing packets

A packet sends several documents to the same people at once. Each signer gets **one email with one link**,
`/packet/<token>`, and signs the documents in turn on that page:

- The top of the page shows the packet name, "Document 2 of 3", a progress bar and every document's state.
  Finishing a document opens the next one at the same address, so reloading or reopening the link resumes at
  the first unfinished document. Signers can also open any document from the list (`?document=N`).
- Declining a document marks only that one as declined (the packet page then offers the next unfinished
  document or the document list) and moves on.
- With `order: "preserved"` (the default), signers take turns on each document. All signers are emailed when
  the packet is sent; a later signer sees "Awaiting completion by the other party" until it is their turn,
  and is not emailed again.
- The last screen lists every document with its own signed PDF download.

Each document is still a normal submission with its own fields, audit trail and signed PDF, so
`get_submission`, `/submissions` and the `form.*` and `submission.*` webhooks work as usual. Completion and
decline notices are also still sent per document. Packets are created with the `send_packet_for_signature`
MCP tool; `/submissions` links each document to its packet page, `/packets/<id>`.

```json
{
  "name": "send_packet_for_signature",
  "arguments": {
    "title": "New client onboarding",
    "documents": [
      { "pdf_url": "https://example.com/w9.pdf", "title": "Form W-9" },
      { "pdf_url": "https://example.com/nda.pdf", "title": "NDA" }
    ],
    "signers": [{ "name": "Ada Lovelace", "email": "ada@example.com" }]
  }
}
```

Packet status comes from its documents: `declined` as soon as any document is declined (even if others are
still open), `completed` when all are signed, otherwise `pending`. `get_packet` and `list_packets` only show
packets created by the API token's user. If any document is rejected, nothing is created or sent.

## Webhook payloads and signatures

Every delivery is a JSON POST of `{event_type, timestamp, data}` with
`User-Agent: DocuSeal.com Webhook`, signed three ways with the webhook's secret (shown in
Settings → Webhooks, or returned once by `create_webhook`):

| Header | Value |
| --- | --- |
| `X-Docuseal-Signature` | `<unix seconds>.<hex HMAC-SHA256 of "<unix seconds>.<raw body>">` |
| `Webhook-Signature` | `t=<unix seconds>,v1=<same HMAC as above>` |
| `X-Hub-Signature-256` | `sha256=<hex HMAC-SHA256 of the raw body>` |

Verify against the raw body, before parsing it. The two timestamped headers also let you reject replays.
For example, in Node:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

// Verify `Webhook-Signature: t=<unix seconds>,v1=<hex>` against the raw request body.
function verifyDocuflare(secret, rawBody, webhookSignatureHeader) {
  const parts = Object.fromEntries(
    webhookSignatureHeader.split(',').map((part) => {
      const [key, ...rest] = part.split('=');
      return [key.trim(), rest.join('=')];
    }),
  );
  const expected = createHmac('sha256', secret).update(`${parts.t}.${rawBody}`).digest();
  const received = Buffer.from(parts.v1 ?? '', 'hex');
  return received.length === expected.length && timingSafeEqual(received, expected);
}
```

### Event types

Deliveries are only made for events a webhook was created with. The webhooks this port emits:

- `form.viewed`, `form.started`, `form.completed`, `form.declined` — about one signer.
- `submission.created`, `submission.completed`, `submission.archived` — about one submission.
- `template.created`, `template.updated`, `template.archived`.
- `packet.created`, `packet.completed` — packet events exist (see below).

`submission.expired` is selectable in **Settings → Webhooks** (it is part of upstream's event list)
but this port does not emit it.

- `submission.*` events: `submission_url` is the owner's page. `submission.completed` also has
  `signed_document_url`, which downloads the PDF without signing in.
- `form.*` events are about one signer: `submission_url` is that signer's signing link, and
  `submission_id` can be passed to `get_submission`. The signed PDF does not exist yet when
  `form.completed` fires, so subscribe to `submission.completed` to know when everyone has signed.
- `packet.created`: `id`, `name`, `status`, `created_at`, `packet_url`, `documents[{position,title,submission_id}]`,
  `signers[{name,email,role}]`.
- `packet.completed` fires once, when every document in the packet is signed, and never for a packet with a
  declined document (use `form.declined` for that). Its data is `id`, `name`, `status`, `completed_at` and
  `documents[{position,title,submission_id,signed_document_url}]`.

Webhooks only receive the events they were created with. The Settings → Webhooks form defaults to
`form.viewed`, `form.started`, `form.completed` and `form.declined`; `create_webhook` defaults to those
plus `submission.completed` and `packet.completed`. Add a new webhook to receive an event at an address
registered earlier.

Deliveries are attempted once, with a 10 second timeout, and the result (status, response status,
truncated response body) is recorded in D1 and shown on the Webhooks settings page.

## Security notes

- Passwords: PBKDF2-HMAC-SHA256, 100,000 iterations (Workers maximum), random 16-byte salt. The
  setup form mirrors the API's minimum 8-character password requirement.
- Sessions: random 32-byte tokens stored as SHA-256 hashes in D1, 30-day expiry, `HttpOnly`,
  `SameSite=Lax`, `Secure` on HTTPS.
- Signing links: random 24-byte URL-safe tokens; submitter access is limited to that token's
  submission and its own fields. Signer uploads are scoped to the token's submission/submitter.
- Uploads: `%PDF-` signature check, pdf-lib parse (encrypted/password-protected PDFs rejected),
  25 MB limit. The signer upload endpoint (`/s/:token/upload`) caps files at 10 MB and serves them
  only through the matching signing link; signature/initials values must be PNG data URLs of at most
  500,000 bytes and are validated server-side (PNG decode, dates, required fields, select options,
  text length).
- All SQL uses bound parameters; request bodies are validated with zod or parsed field-by-field.
- Login rate limiting: 5 failed attempts per 15 minutes, tracked per IP and per email in D1
  (`login_attempts`); a limited login returns HTTP 429 with `Retry-After`. Failed logins keep the
  submitted email and render the flash with HTTP 200 (no console error).
- Security headers on every response: CSP (`default-src 'self'`, `img-src 'self' data: blob:`,
  `worker-src 'self' blob:`, `frame-ancestors 'none'`, …), `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and HSTS on HTTPS.
- CSRF: a double-submit `ds_csrf` cookie; every server-rendered POST form gets a hidden `_csrf`
  input injected by middleware, and the Vue apps send `X-CSRF-Token` from
  `<meta name="csrf-token">`. Cookie-authenticated form posts are rejected (403) without a matching
  token. JSON `/api/*` requests are protected by CORS preflight; signer `/s/*` routes are
  token-scoped and exempt.
- API tokens: random `ds_…` tokens stored only as SHA-256 hashes (shown once at generation);
  `X-Auth-Token` (and `Authorization: Bearer` on `/mcp`) is verified by hash. `/mcp` never reads
  cookies, so it is exempt from CSRF checks and allows cross-origin callers. Webhook deliveries are
  HMAC-signed.

## Tests

- `npm test` — Vitest tests: the MCP endpoint and tools against real SQLite with the repo's
  migrations, the URL guard, PDF flattening for all field types (values land on pages, signature/
  image embedded, audit page appended, text extracted back with pdf.js), field validation, schema
  bounds, password hashing, compat options round-trip, login rate limiting, API-token auth, and
  webhook HMAC signing.
  `tests/packets.test.ts` covers signing packets.
- `node scripts/integration.mjs` — JSON API end-to-end against a fresh running instance:
  bootstrap/lock, login/logout, template + upload, two-signer submission, invalid/forged/duplicate
  submit rejection, final PDF generation, audit events, download, list summaries, plus the
  DocuSeal-compatible REST API (`X-Auth-Token`), webhook delivery to a local receiver with HMAC
  verification, and the MCP endpoint. Works with the default config (`wrangler dev` simulates the
  `send_email` binding, so nothing is really sent) and with `--var EMAIL_FROM:` (email unconfigured).
- `npm run typecheck` — `tsc --noEmit`.
- `BASE_URL=... npm run test:e2e` (Playwright) — browser flows at 1440×900 and 390×844: setup/sign-in,
  failed login + rate limit, security headers, icon-centering audit, 404 font; all field types placed
  in the builder and filled on the signer page (draw/type/upload) with signed-PDF text + image checks;
  two-party preserved signing order (the email test expects an unconfigured start, so run
  `wrangler dev --var EMAIL_FROM:`); template rename/clone/archive/restore/delete/search;
  submissions filters/search/archive; settings profile/password/API token/webhook; signing packets
  (`e2e/signing-packets.spec.ts`); and a mobile all-types signer pass. Asserts zero unexpected
  console/page errors and 4xx/5xx responses.
- `node scripts/make-fixtures.mjs` — regenerate `e2e/fixtures/sample.pdf`.

## Attribution, copied upstream code & license

- Derived from **DocuSeal** — <https://github.com/docusealco/docuseal> (AGPL-3.0), studied at commit
  `d1e84d6a2493776a34550b0330c5cfb63ef8db81`.
- License: **AGPL-3.0-or-later**. `LICENSE` is the GNU AGPL v3 text copied from upstream;
  `LICENSE_ADDITIONAL_TERMS` is upstream's Section 7(b) attribution notice, also copied.
- The **"Powered by DocuSeal"** footer (`shared/_powered_by`, rendered by `poweredBy()` in
  `src/views/base.ts`) appears on the signing, completed, declined, awaiting and packet pages, and
  the upstream DocuSeal logo (`src/views/logo.ts`) is used in the app header and page banners, as
  required by the upstream license terms.
- **Copied directly from upstream (unmodified unless noted):**
  - `app/javascript/template_builder/**` — the template builder Vue app (builder, fields, page,
    area, field settings, previews, i18n, styles, etc.).
  - `app/javascript/submission_form/**` — the signing form Vue app (form, areas, signature/initials/
    text/date steps, completed view, signature pad logic via `signature_pad`, i18n, etc.).
  - `app/views/icons/**` — all 150 SVG icon partials (compiled into `src/views/icons.ts` by the
    helper `scripts/gen-upstream-views.mjs`, which reads a local upstream checkout).
  - `public/favicon*.png|ico|svg`, `apple-icon-180x180.png`, `preview.png`, `public/robots.txt`,
    `public/logo.svg` — site icons / static assets.
  - `public/fonts/DancingScript-Regular.otf` + `public/fonts/OFL.txt` — the Dancing Script font
    (SIL OFL 1.1) vendored from <https://github.com/impallari/DancingScript> (the same source
    upstream's Docker image downloads), served at `/fonts/DancingScript-Regular.otf` so the typed
    signature renders in the correct font instead of falling back to a serif.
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
    upstream `elements/template_builder.js`) into an inner `<div>` (upstream's `ResizeObserver`
    queries `div[data-v-app]`, which Vue only sets on the mount container), enabling all field types
    this port can store/flatten (signature, initials, text, date, checkbox, number, select, radio,
    multiple, image, file, stamp, cells, phone) and the in-builder upload button, hiding unsupported
    affordances (payment, KBA, verification, conditions, dynamic documents, revisions, Google Drive,
    download/add-page), and supplying client-rendered page previews (pdf.js) as the `preview_images`
    URLs upstream expects from Rails ActiveStorage (also for documents uploaded inside the builder).
    The `<template-builder>` host uses `display: block; width: 100%` instead of upstream's
    `class="grid"`. The CSRF token from `<meta name="csrf-token">` is passed as `authenticityToken`
    so the builder's `X-CSRF-Token` header passes the Worker's CSRF check.
  - `src/ui/sign.js`: custom element wrapper mounting upstream `submission_form/form.vue` (mirroring
    upstream `app/javascript/form.js`) with this port's data attributes, including `dryRun` for the
    read-only template preview, plus a small listener opening the server-rendered decline modal
    (the copied Vue app does not render a decline control under this port's props). The decline
    button/modal markup lives in `src/views/pages.ts` `signerBody` (adapted from upstream
    `submit_form/show.html.erb` + `_decline_form.html.erb` + `shared/html_modal.html.erb`), posting to
    the port's CSRF-protected `/sign/:token/decline` route; no upstream Vue file was changed.
  - `app/javascript/submission_form/phone_step.vue`: one guarded early-return in `submit()` so a
    phone field with `preferences.no_verification` (set by `src/compat.ts` for this port) is
    collected as a plain international number without SMS verification, since no SMS provider is
    configured. All other upstream behaviour is unchanged.
- The backend (Workers/Hono, D1 schema, R2 storage, PDF flattening with pdf-lib, auth, MCP, packets,
  tests) is an original TypeScript implementation that follows upstream's data model and field
  semantics.
