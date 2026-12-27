---
name: docuflare
description: Send PDFs and multi-document signing packets for signature, manage reusable templates, check signing status, download signed PDFs, and configure signing webhooks via a DocuFlare MCP server.
---

# DocuFlare

DocuFlare is a self-hosted e-signing app (Cloudflare Worker) with an MCP server at `/mcp`.
Use it to send PDFs for signature, send packets of several PDFs at once, manage templates,
track status, download signed PDFs, and manage webhooks.

All examples below use `https://<your-docuflare-worker>.workers.dev/mcp` as a placeholder.
Ask the user for their DocuFlare base URL and credentials if they are not already configured.

## Connect to DocuFlare MCP

Transport: stateless Streamable HTTP, JSON-RPC 2.0 over `POST` to `/mcp` only.
`GET` returns 405 (no SSE stream), `DELETE` returns 204. Batches of 1–20 JSON-RPC messages are
accepted. Protocol versions: `2025-06-18`, `2025-03-26`, `2024-11-05`.

### Option A — OAuth 2.1 (recommended for ChatGPT, Dots, Claude, and other OAuth-capable clients)

The client discovers everything from the server's metadata:

- `/.well-known/oauth-protected-resource` (also served at `/mcp` suffix) — RFC 9728.
- `/.well-known/oauth-authorization-server` and `/.well-known/openid-configuration` — RFC 8414.
- `POST /oauth/register` — RFC 7591 dynamic client registration (public clients with
  `token_endpoint_auth_method: "none"`, or confidential clients using `client_secret_post` /
  `client_secret_basic`). This server supports DCR only; there is no client-ID-metadata-document
  (CIMD) flow, so a client without a dynamic registration step cannot use OAuth here.
- `GET /oauth/authorize` — the user signs in to DocuFlare and approves the consent screen.
  PKCE `S256` is required; the only scope is `mcp:tools`.
- `POST /oauth/token` — authorization-code and refresh-token grants. Access tokens last 1 hour;
  refresh tokens last 30 days and rotate on use.
- `POST /oauth/revoke` — RFC 7009 token revocation.

The `/mcp` 401 response includes a `WWW-Authenticate: Bearer realm="docuflare",
resource_metadata="https://<your-docuflare-worker>.workers.dev/.well-known/oauth-protected-resource"`
header. No token generation is needed by the agent; the user completes the sign-in and consent.

### Option B — Static API token (clients that can send headers)

Create or view the token in DocuFlare: **Settings → API**. Send it as either header:

```json
{
  "mcpServers": {
    "docuflare": {
      "type": "http",
      "url": "https://<your-docuflare-worker>.workers.dev/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

`X-Auth-Token: <token>` works too. A token starts with `ds_` and has the same access as the REST
API — treat it like a password. Browser session cookies are not accepted on `/mcp`.

**Never regenerate (rotate) an existing user API token unless the user explicitly asks.**
Each user has one token; generating a new one immediately revokes the old one and disconnects
every existing integration. If authentication fails, report it and ask the user to check their
token instead of rotating it.

## Workflows

Every tool returns JSON (`structuredContent` plus a JSON text copy). Invalid arguments and failed
operations return `isError: true` with an actionable message; fix the arguments and retry.

### Send one PDF (`send_pdf_for_signature`)

Arguments:

- `pdf_base64` **or** `pdf_url` — exactly one. Base64 may be a `data:application/pdf;base64,` URL.
  `pdf_url` must be a public https URL (no localhost/private/link-local hosts; redirects are
  re-checked). PDFs are limited to **25 MB**.
- `filename?`, `title?` — document name shown to signers (defaults to the file name; max 120 chars).
- `signers` — 1–20 objects `{name, email, role?}`. Roles must be unique. If `role` is omitted the
  role is named `First Party`, `Second Party`, … (`Tenth Party`, then `Party N`).
- `fields?` — 1–300 field objects (see Field placement). **If omitted**, each signer gets an
  automatic signature and a date in their own row at the bottom of the last page. The PDF content
  is not inspected, so pass `fields` when text already sits there.
- `send_email?` — default `true`: email each signer their signing link. Set `false` to get the
  returned `signing_url` values without emailing (share them yourself).
- `order?` — `"preserved"` (default; signers sign one after another in the given order) or
  `"random"` (anyone can sign at any time).

Returns `template_id`, `template_edit_url`, `submission_id`, `submission_url`, `status` (`pending`)
and `submitters[{id, name, email, role, signing_url, email_status, message_id}]`. `email_status` is
`sent`, `failed`, `deferred` (emailed when the previous signer finishes), `skipped`, or
`not_configured`. Completion and decline notices are still emailed when email is configured, even
with `send_email: false`.

Every signer role needs at least one field, or the submission can never complete.

### Send a multi-document packet (`send_packet_for_signature`)

Sends 1–20 PDFs to the same people as one packet. Each signer gets one email and one link, and
signs the documents one after another on the same page. Every document keeps its own signed PDF.

Arguments: `title` (required, max 120), `documents` (1–20 of
`{pdf_base64 | pdf_url, filename?, title?, fields?}`), `signers` (1–20, same shape as above),
`send_email?` (default `true`), `order?` (`"preserved"` default or `"random"`).

- Each document PDF is limited to 25 MB. The whole JSON request body is limited to about 34 MB
  (headers and surrounding JSON included); use `pdf_url` for large files.
- All documents are validated before anything is created or emailed; a bad document rolls back the
  whole packet.
- Returns `packet_id`, `title`, `packet_url`, `status`, `documents[{position, title, template_id,
  submission_id, submission_url}]`, `signers[{name, email, role, packet_signing_url, email_status,
  message_id}]`.

### Reusable templates

- `list_templates` — `{q?, archived? (default false), limit? (1–100, default 50)}`. Returns
  `total` and `templates[{template_id, name, roles, field_count, document_count, submission_count,
  builder_url, created_at, updated_at, archived_at}]`, newest first.
- `create_template_from_pdf` — `{pdf_base64 | pdf_url, filename?, title?, roles? (1–20 strings,
  default ["First Party"]), fields?}`. Creates a reusable template without sending it. Without
  `fields` the template has none — give the user `builder_url` to place fields in the browser
  before sending. Returns `template_id`, `name`, `page_count`, `builder_url`, `roles`, `field_count`.
- `create_submission` — `{template_id, signers, name?, send_email? (default true), order?}`. Send
  an existing template. Provide one signer per template role; `role` matches a role name
  (case-insensitive), and signers without `role` fill remaining roles in order. `order` defaults
  to the template's own setting. Returns the same shape as `send_pdf_for_signature` minus
  `template_id`/`template_edit_url`.

### Track status and download signed PDFs

- `list_submissions` — `{status?, q?, template_id?, limit?}`; `status` is `pending`, `completed`,
  or `declined`; `q` matches submission/template name or signer name/email. Returns `total` and
  `submissions[]` with each signer's status, newest first.
- `get_submission` — `{submission_id}`. Returns `status`, `submission_url`, `decline_reason`,
  `signers[]` (with `signing_url`, `opened_at`, `signed_at`, `declined_at`, `decline_reason`),
  `events[]`, and `signed_document_url` once every signer has signed.
- `list_packets` — `{status?, limit?}`. Returns `total` and `packets[]` with
  `completed_documents`, `total_documents`, `status`.
- `get_packet` — `{packet_id}`. Returns `status`, `completed_documents`, `total_documents`,
  `signers[]` (each with progress and `packet_signing_url`) and `documents[]` (each with
  `submission_id`, `status`, `signed_document_url`). Only packets created by the token's user are
  visible. A packet is `declined` as soon as any document is declined and `completed` when every
  document is signed.
- `get_signed_document` — `{submission_id, include_base64? (default false)}`. Returns
  `signed_document_url`, `filename`, `size_bytes`; with `include_base64: true` also returns
  `pdf_base64` for signed PDFs up to **5 MB**. Larger files return an error pointing at
  `signed_document_url`. The URL contains a signer token and opens without signing in — share it
  only with people allowed to see the document.

### Webhooks

- `list_webhooks` — no arguments. Returns `webhooks[{webhook_id, url, events, created_at,
  last_delivery}]`. Secrets are never returned.
- `create_webhook` — `{url, events?, secret?}`. `url` must be a public https URL. `secret` is
  16–256 characters; generated server-side when omitted. Returns `webhook_id`, `url`, `events`,
  `secret` (shown only in this response) and `created_at`. Default events:
  `form.viewed`, `form.started`, `form.completed`, `form.declined`, `submission.completed`,
  `packet.completed`.
- `delete_webhook` — `{webhook_id}`. Permanently removes the webhook and its delivery log.

Accepted event names: `form.viewed`, `form.started`, `form.completed`, `form.declined`,
`submission.created`, `submission.completed`, `submission.expired`, `submission.archived`,
`template.created`, `template.updated`, `template.archived`, `packet.created`, `packet.completed`.
(`submission.expired` is accepted by `create_webhook` but this server does not emit it.)
`submission.completed` fires when everyone has signed a document and carries the signed document
link; `packet.completed` fires once every document in a packet is signed.

Delivery: a JSON `POST` with body `{"event_type", "timestamp", "data"}` and
`User-Agent: DocuSeal.com Webhook`, signed three ways with the webhook's secret (the `secret`
returned by `create_webhook`):

| Header | Value |
| --- | --- |
| `X-Docuseal-Signature` | `<unix seconds>.<hex HMAC-SHA256 of "<unix seconds>.<raw body>">` |
| `Webhook-Signature` | `t=<unix seconds>,v1=<same HMAC as above>` |
| `X-Hub-Signature-256` | `sha256=<hex HMAC-SHA256 of the raw body>` |

Verify against the raw body before parsing it, with a constant-time compare. The two timestamped
headers let a receiver reject old deliveries (for example older than 5 minutes). Deliveries time
out after 10 seconds; failed deliveries are logged and visible in `list_webhooks`.

## Field placement

Every field is an object:

```json
{ "type": "signature", "role": "Client", "page": 1,
  "x": 0.08, "y": 0.8, "w": 0.36, "h": 0.06,
  "required": true, "name": "Client signature" }
```

- `type` — one of `signature`, `initials`, `text`, `date`, `checkbox`, `number`, `select`
  (`options` required), `image`, `file`, `stamp`, `phone`.
- `role` — the signer role that fills the field. Required when there are several signers; optional
  (and defaults to the only role) with one signer.
- `page` — 1-based page number. A page past the document's page count is an error.
- `x`, `y`, `w`, `h` — fractions from `0` to `1` of the page width/height, measured from the
  **top-left** corner. `w` and `h` must be at least `0.004`. Example: a 0.2-wide box 10% from the
  left and 10% from the top on page 2 is `page: 2, x: 0.1, y: 0.1, w: 0.2, h: 0.05`.
- `required` — default `true`.
- `name` — optional label shown to the signer (max 100 chars).
- `options` — required for `select`; an array of 1–200 option strings (1–500 chars each).

Omitted `fields` on `send_pdf_for_signature`, `send_packet_for_signature` documents, or
`create_template_from_pdf` means no explicit placement: the send tools put a signature and a date
per signer at the bottom of the last page; `create_template_from_pdf` leaves the template empty
for the builder.

## Safety rules for the agent

- **Confirm before emailing.** Before any tool call with `send_email: true` (the default),
  read back the recipient names/emails, the document(s), the signing order, and the signer count,
  and get the user's explicit go-ahead. Sending emails is an outbound action. When the user wants
  a preview, use `send_email: false` and share the returned links instead.
- **Never delete webhooks** (`delete_webhook`) or other data unless the user explicitly asks.
  Deleting a webhook also erases its delivery log.
- **Never regenerate or rotate the user's API token.** It revokes their current token and breaks
  existing connections. Only do this if the user explicitly asks for it in the conversation.
- **Never create webhooks** pointing at URLs the user did not provide and approve; treat a
  returned `secret` as a secret and only share it with the user who asked. Never print API tokens.
- Treat returned `signing_url`, `packet_signing_url`, and `signed_document_url` values as
  confidential: they grant access to sign or download documents without a login.
- Do not invent tool names, argument names, or statuses. Tool list: `send_pdf_for_signature`,
  `list_templates`, `create_template_from_pdf`, `create_submission`, `list_submissions`,
  `get_submission`, `get_signed_document`, `list_webhooks`, `create_webhook`, `delete_webhook`,
  `send_packet_for_signature`, `get_packet`, `list_packets`.
