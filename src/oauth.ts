import type { AuthUser } from '@shared/types';
import type { Env } from './env';
import { timingSafeEqualStrings } from './auth';
import { base64Decode, base64UrlEncode, nowIso, randomToken, sha256Hex, toArrayBuffer } from './lib';

/** Scope required for the MCP server. */
export const MCP_SCOPE = 'mcp:tools';

export const ACCESS_TOKEN_PREFIX = 'dfoa_';
export const REFRESH_TOKEN_PREFIX = 'dfor_';
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;
export const AUTH_CODE_TTL_SECONDS = 5 * 60;

export const MAX_REDIRECT_URIS = 10;
export const MAX_CLIENT_NAME_LENGTH = 200;

/** Dynamic client registration rate limit: at most 20 clients per IP per hour. */
export const DCR_WINDOW_MS = 60 * 60 * 1000;
export const DCR_MAX_PER_IP = 20;
/** Hard ceiling on stored clients so anonymous registration cannot grow the table forever. */
export const DCR_MAX_CLIENTS = 10_000;

export type TokenEndpointAuthMethod = 'none' | 'client_secret_post' | 'client_secret_basic';
export const TOKEN_ENDPOINT_AUTH_METHODS: readonly TokenEndpointAuthMethod[] = [
  'none',
  'client_secret_post',
  'client_secret_basic',
];
const SUPPORTED_GRANT_TYPES = ['authorization_code', 'refresh_token'] as const;
const SUPPORTED_RESPONSE_TYPES = ['code'] as const;

/** Desktop/deep-link clients that hand the code back through a private-use URI scheme. */
const PRIVATE_USE_SCHEMES = new Set([
  'cursor',
  'vscode',
  'vscode-insiders',
  'claude',
  'zed',
  'windsurf',
  'jetbrains',
  'mcp',
  'inspector',
  'raycast',
]);

export interface OAuthClientRow {
  client_id: string;
  client_secret_hash: string | null;
  client_name: string | null;
  redirect_uris_json: string;
  grant_types_json: string;
  response_types_json: string;
  token_endpoint_auth_method: string;
  created_ip: string | null;
  created_at: string;
}

export interface OAuthCodeRow {
  code_hash: string;
  client_id: string;
  user_id: string;
  redirect_uri: string;
  code_challenge: string;
  scope: string;
  resource: string;
  expires_at: string;
  used: number;
  created_at: string;
}

export interface OAuthTokenRow {
  token_hash: string;
  kind: 'access' | 'refresh';
  client_id: string;
  user_id: string;
  scope: string;
  resource: string;
  expires_at: string;
  revoked: number;
  code_hash: string | null;
  pair_hash: string | null;
  last_used_at: string | null;
  created_at: string;
}

/* ------------------------------------------------------------------ */
/* Discovery metadata (RFC 9728 / RFC 8414)                            */
/* ------------------------------------------------------------------ */

export function protectedResourceMetadata(origin: string) {
  return {
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    bearer_methods_supported: ['header'],
    scopes_supported: [MCP_SCOPE],
  };
}

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    response_types_supported: [...SUPPORTED_RESPONSE_TYPES],
    grant_types_supported: [...SUPPORTED_GRANT_TYPES],
    token_endpoint_auth_methods_supported: [...TOKEN_ENDPOINT_AUTH_METHODS],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: [MCP_SCOPE],
  };
}

/** Value of the WWW-Authenticate header advertising the protected-resource metadata (RFC 9728). */
export function wwwAuthenticateHeader(origin: string, error?: string): string {
  const suffix = error ? `, error="${error}"` : '';
  return `Bearer realm="docuflare", resource_metadata="${origin}/.well-known/oauth-protected-resource"${suffix}`;
}

/* ------------------------------------------------------------------ */
/* Redirect URI validation (RFC 7591)                                  */
/* ------------------------------------------------------------------ */

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

/** Returns an error description when `raw` is not an acceptable OAuth redirect URI, else null. */
export function redirectUriError(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0) return 'redirect_uris must be non-empty strings';
  if (raw.length > 2000) return 'redirect_uri is too long';
  if (raw.includes('#')) return 'redirect_uri must not contain a fragment';
  if (/[\u0000-\u0020\u007f]/.test(raw)) return 'redirect_uri must not contain whitespace or control characters';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'redirect_uri must be an absolute URI';
  }
  if (url.protocol === 'https:') return null;
  if (url.protocol === 'http:') {
    return isLoopbackHost(url.hostname)
      ? null
      : 'redirect_uri must use https (plain http is only allowed for localhost)';
  }
  const scheme = url.protocol.slice(0, -1);
  if (PRIVATE_USE_SCHEMES.has(scheme)) return null;
  return 'redirect_uri scheme is not allowed';
}

/* ------------------------------------------------------------------ */
/* PKCE (RFC 7636, S256 only)                                          */
/* ------------------------------------------------------------------ */

const PKCE_VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
const PKCE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;

export function isValidCodeChallenge(value: string): boolean {
  return PKCE_CHALLENGE_RE.test(value);
}

export function isValidCodeVerifier(value: string): boolean {
  return PKCE_VERIFIER_RE.test(value);
}

/** BASE64URL(SHA-256(ASCII(verifier))) — the S256 code challenge. */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(new TextEncoder().encode(verifier)));
  return base64UrlEncode(new Uint8Array(digest));
}

/* ------------------------------------------------------------------ */
/* Clients                                                             */
/* ------------------------------------------------------------------ */

export function parseClientJsonArray(raw: string): string[] {
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export async function getOAuthClient(db: D1Database, clientId: string): Promise<OAuthClientRow | null> {
  return db.prepare('SELECT * FROM oauth_clients WHERE client_id = ?').bind(clientId).first<OAuthClientRow>();
}

export async function createOAuthClient(
  db: D1Database,
  input: {
    redirectUris: string[];
    grantTypes: string[];
    responseTypes: string[];
    tokenEndpointAuthMethod: TokenEndpointAuthMethod;
    clientName: string | null;
    ip: string;
  },
): Promise<{ client: OAuthClientRow; clientSecret: string | null }> {
  const clientId = `dfl_${randomToken(18)}`;
  const confidential = input.tokenEndpointAuthMethod !== 'none';
  const clientSecret = confidential ? `dfs_${randomToken(32)}` : null;
  const secretHash = clientSecret ? await sha256Hex(clientSecret) : null;
  const row: OAuthClientRow = {
    client_id: clientId,
    client_secret_hash: secretHash,
    client_name: input.clientName,
    redirect_uris_json: JSON.stringify(input.redirectUris),
    grant_types_json: JSON.stringify(input.grantTypes),
    response_types_json: JSON.stringify(input.responseTypes),
    token_endpoint_auth_method: input.tokenEndpointAuthMethod,
    created_ip: input.ip,
    created_at: nowIso(),
  };
  await db
    .prepare(
      `INSERT INTO oauth_clients
         (client_id, client_secret_hash, client_name, redirect_uris_json, grant_types_json,
          response_types_json, token_endpoint_auth_method, created_ip, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      row.client_id,
      row.client_secret_hash,
      row.client_name,
      row.redirect_uris_json,
      row.grant_types_json,
      row.response_types_json,
      row.token_endpoint_auth_method,
      row.created_ip,
      row.created_at,
    )
    .run();
  return { client: row, clientSecret };
}

export interface ClientAuthSuccess {
  ok: true;
  client: OAuthClientRow;
}
export interface ClientAuthFailure {
  ok: false;
  status: 401;
  error: string;
  description: string;
  wwwAuthenticate: string | null;
}

/**
 * Authenticates the client on a token/revocation request (RFC 6749 §2.3).
 * Public clients (`token_endpoint_auth_method: none`) identify themselves with `client_id` only;
 * confidential clients must send their secret via `client_secret_post` or HTTP Basic.
 */
export async function authenticateClient(
  db: D1Database,
  params: URLSearchParams,
  authorizationHeader: string | undefined,
): Promise<ClientAuthSuccess | ClientAuthFailure> {
  const failure = (description: string, basic: boolean): ClientAuthFailure => ({
    ok: false,
    status: 401,
    error: 'invalid_client',
    description,
    wwwAuthenticate: basic ? 'Basic realm="docuflare"' : null,
  });

  let authMethod: TokenEndpointAuthMethod = 'none';
  let clientId = params.get('client_id') ?? '';
  let clientSecret = params.get('client_secret') ?? '';
  const header = (authorizationHeader ?? '').trim();

  if (header) {
    const match = /^Basic\s+(\S+)$/i.exec(header);
    if (!match) return failure('Unsupported client authentication scheme', false);
    let decoded = '';
    try {
      decoded = new TextDecoder().decode(base64Decode(match[1]!));
    } catch {
      return failure('Malformed Basic authorization header', true);
    }
    const sep = decoded.indexOf(':');
    if (sep < 0) return failure('Malformed Basic authorization header', true);
    const basicId = decodeFormComponent(decoded.slice(0, sep));
    const basicSecret = decodeFormComponent(decoded.slice(sep + 1));
    if (clientId && clientId !== basicId) return failure('client_id in the body does not match the Authorization header', true);
    clientId = basicId;
    clientSecret = basicSecret;
    authMethod = 'client_secret_basic';
  } else if (clientSecret) {
    authMethod = 'client_secret_post';
  }

  if (!clientId) return failure('client_id is required', false);
  const client = await getOAuthClient(db, clientId);
  if (!client) return failure('Unknown client', authMethod === 'client_secret_basic');

  if (client.token_endpoint_auth_method === 'none') {
    if (clientSecret) return failure('This client is public and must not send a client_secret', authMethod === 'client_secret_basic');
    return { ok: true, client };
  }

  // Confidential client: a secret must be presented and match the stored hash.
  if (authMethod === 'none' || !clientSecret) {
    return failure('Client authentication is required', authMethod === 'client_secret_basic');
  }
  if (!client.client_secret_hash) return failure('Client has no secret configured', authMethod === 'client_secret_basic');
  const presentedHash = await sha256Hex(clientSecret);
  if (!timingSafeEqualStrings(presentedHash, client.client_secret_hash)) {
    return failure('Invalid client credentials', authMethod === 'client_secret_basic');
  }
  return { ok: true, client };
}

/** RFC 6749 §2.3.1: Basic credentials are form-urlencoded before base64. */
function decodeFormComponent(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

/* ------------------------------------------------------------------ */
/* Tokens                                                              */
/* ------------------------------------------------------------------ */

export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

export async function issueTokenPair(
  db: D1Database,
  input: { clientId: string; userId: string; scope: string; resource: string; codeHash: string | null },
): Promise<TokenResponse> {
  const now = Date.now();
  const createdAt = new Date(now).toISOString();
  const accessToken = `${ACCESS_TOKEN_PREFIX}${randomToken(32)}`;
  const refreshToken = `${REFRESH_TOKEN_PREFIX}${randomToken(32)}`;
  const accessHash = await sha256Hex(accessToken);
  const refreshHash = await sha256Hex(refreshToken);
  await db
    .prepare(
      `INSERT INTO oauth_tokens
         (token_hash, kind, client_id, user_id, scope, resource, expires_at, revoked, code_hash, pair_hash, last_used_at, created_at)
       VALUES (?, 'access', ?, ?, ?, ?, ?, 0, ?, ?, NULL, ?)`,
    )
    .bind(
      accessHash,
      input.clientId,
      input.userId,
      input.scope,
      input.resource,
      new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString(),
      input.codeHash,
      refreshHash,
      createdAt,
    )
    .run();
  await db
    .prepare(
      `INSERT INTO oauth_tokens
         (token_hash, kind, client_id, user_id, scope, resource, expires_at, revoked, code_hash, pair_hash, last_used_at, created_at)
       VALUES (?, 'refresh', ?, ?, ?, ?, ?, 0, ?, ?, NULL, ?)`,
    )
    .bind(
      refreshHash,
      input.clientId,
      input.userId,
      input.scope,
      input.resource,
      new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString(),
      input.codeHash,
      accessHash,
      createdAt,
    )
    .run();
  return {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refreshToken,
    scope: input.scope,
  };
}

/** Resolves an OAuth access token to its user; null when unknown, revoked or expired. */
export async function verifyOAuthAccessToken(env: Env, token: string): Promise<AuthUser | null> {
  if (!token.startsWith(ACCESS_TOKEN_PREFIX) || token.length < 20 || token.length > 200) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT t.token_hash AS token_hash, t.expires_at AS expires_at, t.revoked AS revoked,
            u.id AS id, u.email AS email, u.name AS name
       FROM oauth_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ? AND t.kind = 'access'`,
  )
    .bind(tokenHash)
    .first<{ token_hash: string; expires_at: string; revoked: number; id: string; email: string; name: string }>();
  if (!row || row.revoked || row.expires_at <= nowIso()) return null;
  await env.DB.prepare('UPDATE oauth_tokens SET last_used_at = ? WHERE token_hash = ?')
    .bind(nowIso(), row.token_hash)
    .run();
  return { id: row.id, email: row.email, name: row.name };
}

/** Revokes the given token row and, for a refresh token, its paired access token too. */
export async function revokeTokenRow(db: D1Database, row: OAuthTokenRow): Promise<void> {
  await db.prepare('UPDATE oauth_tokens SET revoked = 1 WHERE token_hash = ?').bind(row.token_hash).run();
  if (row.kind === 'refresh' && row.pair_hash) {
    await db.prepare('UPDATE oauth_tokens SET revoked = 1 WHERE token_hash = ?').bind(row.pair_hash).run();
  }
}

/** Revokes every token issued from an authorization code (used when a code is replayed). */
export async function revokeTokensFromCode(db: D1Database, codeHash: string): Promise<void> {
  await db.prepare('UPDATE oauth_tokens SET revoked = 1 WHERE code_hash = ? AND revoked = 0').bind(codeHash).run();
}
