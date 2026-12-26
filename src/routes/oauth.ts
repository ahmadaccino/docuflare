import { Hono } from 'hono';
import type { AuthUser } from '@shared/types';
import { getSessionUser, timingSafeEqualStrings } from '../auth';
import type { AppBindings, AppContext } from '../http';
import { nowIso, randomToken, sha256Hex } from '../lib';
import {
  AUTH_CODE_TTL_SECONDS,
  DCR_MAX_CLIENTS,
  DCR_MAX_PER_IP,
  DCR_WINDOW_MS,
  MAX_CLIENT_NAME_LENGTH,
  MAX_REDIRECT_URIS,
  MCP_SCOPE,
  TOKEN_ENDPOINT_AUTH_METHODS,
  authorizationServerMetadata,
  authenticateClient,
  createOAuthClient,
  getOAuthClient,
  isValidCodeChallenge,
  isValidCodeVerifier,
  issueTokenPair,
  parseClientJsonArray,
  pkceChallenge,
  protectedResourceMetadata,
  redirectUriError,
  revokeTokenRow,
  revokeTokensFromCode,
  type OAuthClientRow,
  type OAuthCodeRow,
  type OAuthTokenRow,
  type TokenEndpointAuthMethod,
} from '../oauth';
import { clientIpFromHeaders } from '../rate-limit';
import { standardPage } from '../views/layout';
import { oauthConsentBody, simpleMessageBody } from '../views/pages';

/**
 * OAuth 2.1 authorization server for the MCP endpoint:
 *   - RFC 9728 protected-resource metadata
 *   - RFC 8414 authorization-server metadata
 *   - RFC 7591 dynamic client registration
 *   - authorization code + PKCE S256, rotating refresh tokens
 *   - RFC 7009 revocation
 * Static API tokens (src/api-tokens.ts) keep working unchanged; this only adds a second way in.
 */
export const oauthRoutes = new Hono<AppBindings>();

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version',
  'Access-Control-Max-Age': '86400',
};

const AUTHORIZE_FIELDS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'state',
  'scope',
  'resource',
  'code_challenge',
  'code_challenge_method',
] as const;

const SCOPE_LABEL = 'Read and send documents for signature via MCP';

function originOf(c: AppContext): string {
  return new URL(c.req.url).origin;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function preflight(c: AppContext): Response {
  return c.body(null, 204, CORS_HEADERS);
}

/* ------------------------------------------------------------------ */
/* Discovery                                                           */
/* ------------------------------------------------------------------ */

oauthRoutes.options('/.well-known/oauth-protected-resource', preflight);
oauthRoutes.get('/.well-known/oauth-protected-resource', (c) =>
  c.json(protectedResourceMetadata(originOf(c)), 200, { ...CORS_HEADERS, 'Cache-Control': 'public, max-age=300' }),
);
oauthRoutes.options('/.well-known/oauth-protected-resource/mcp', preflight);
oauthRoutes.get('/.well-known/oauth-protected-resource/mcp', (c) =>
  c.json(protectedResourceMetadata(originOf(c)), 200, { ...CORS_HEADERS, 'Cache-Control': 'public, max-age=300' }),
);

for (const path of ['/.well-known/oauth-authorization-server', '/.well-known/openid-configuration']) {
  oauthRoutes.options(path, preflight);
  oauthRoutes.get(path, (c) =>
    c.json(authorizationServerMetadata(originOf(c)), 200, { ...CORS_HEADERS, 'Cache-Control': 'public, max-age=300' }),
  );
}

/* ------------------------------------------------------------------ */
/* Dynamic client registration (RFC 7591)                              */
/* ------------------------------------------------------------------ */

function registrationError(c: AppContext, status: 400 | 429 | 503, error: string, description: string, headers: Record<string, string> = {}) {
  return c.json({ error, error_description: description }, status, {
    ...CORS_HEADERS,
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
    ...headers,
  });
}

function stringList(value: unknown): string[] | null | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value ? [value] : null;
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.length === 0) return null;
    out.push(item);
  }
  return out;
}

async function readRegistrationBody(c: AppContext): Promise<Record<string, unknown> | null> {
  const contentType = (c.req.header('content-type') ?? '').toLowerCase();
  try {
    if (contentType.includes('application/x-www-form-urlencoded') || contentType.includes('multipart/form-data')) {
      const body = await c.req.parseBody();
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(body)) {
        if (key === 'redirect_uris') {
          const list = Array.isArray(value) ? value : [value];
          out.redirect_uris = list.filter((item): item is string => typeof item === 'string');
        } else if (key === 'grant_types' || key === 'response_types') {
          const list = Array.isArray(value) ? value : [value];
          out[key] = list.filter((item): item is string => typeof item === 'string');
        } else if (typeof value === 'string') {
          out[key] = value;
        }
      }
      return out;
    }
    const body: unknown = await c.req.json();
    return isRecord(body) ? body : null;
  } catch {
    return null;
  }
}

oauthRoutes.options('/oauth/register', preflight);

oauthRoutes.post('/oauth/register', async (c) => {
  const ip = clientIpFromHeaders(c.req.raw.headers);
  const since = new Date(Date.now() - DCR_WINDOW_MS).toISOString();
  const recent = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM oauth_clients WHERE created_ip = ? AND created_at > ?')
    .bind(ip, since)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= DCR_MAX_PER_IP) {
    return registrationError(c, 429, 'too_many_requests', 'Too many client registrations from this address; try again later.', {
      'Retry-After': String(Math.ceil(DCR_WINDOW_MS / 1000)),
    });
  }
  const total = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM oauth_clients').first<{ n: number }>();
  if ((total?.n ?? 0) >= DCR_MAX_CLIENTS) {
    return registrationError(c, 503, 'temporarily_unavailable', 'Client registration is temporarily full.');
  }

  const body = await readRegistrationBody(c);
  if (!body) {
    return registrationError(c, 400, 'invalid_client_metadata', 'Request body must be a JSON object');
  }

  const rawRedirectUris = body.redirect_uris;
  if (!Array.isArray(rawRedirectUris) || rawRedirectUris.length === 0) {
    return registrationError(c, 400, 'invalid_redirect_uri', 'redirect_uris must be a non-empty array of absolute URIs');
  }
  if (rawRedirectUris.length > MAX_REDIRECT_URIS) {
    return registrationError(c, 400, 'invalid_redirect_uri', `At most ${MAX_REDIRECT_URIS} redirect_uris may be registered`);
  }
  const redirectUris: string[] = [];
  for (const candidate of rawRedirectUris) {
    const error = redirectUriError(candidate);
    if (error) return registrationError(c, 400, 'invalid_redirect_uri', error);
    const uri = candidate as string;
    if (!redirectUris.includes(uri)) redirectUris.push(uri);
  }

  const rawAuthMethod = body.token_endpoint_auth_method;
  let tokenEndpointAuthMethod: TokenEndpointAuthMethod = 'none';
  if (rawAuthMethod !== undefined && rawAuthMethod !== null) {
    if (
      typeof rawAuthMethod !== 'string' ||
      !(TOKEN_ENDPOINT_AUTH_METHODS as readonly string[]).includes(rawAuthMethod)
    ) {
      return registrationError(
        c,
        400,
        'invalid_client_metadata',
        'token_endpoint_auth_method must be one of: none, client_secret_post, client_secret_basic',
      );
    }
    tokenEndpointAuthMethod = rawAuthMethod as TokenEndpointAuthMethod;
  }

  const grantTypesInput = stringList(body.grant_types);
  if (grantTypesInput === null) {
    return registrationError(
      c,
      400,
      'invalid_client_metadata',
      'grant_types must be an array containing authorization_code and/or refresh_token',
    );
  }
  const grantTypes = grantTypesInput ?? ['authorization_code', 'refresh_token'];
  if (grantTypes.length === 0 || grantTypes.some((item) => item !== 'authorization_code' && item !== 'refresh_token')) {
    return registrationError(
      c,
      400,
      'invalid_client_metadata',
      'grant_types must contain only authorization_code and refresh_token',
    );
  }

  const responseTypesInput = stringList(body.response_types);
  if (responseTypesInput === null) {
    return registrationError(c, 400, 'invalid_client_metadata', 'response_types must be an array containing code');
  }
  const responseTypes = responseTypesInput ?? ['code'];
  if (responseTypes.length === 0 || responseTypes.some((item) => item !== 'code')) {
    return registrationError(c, 400, 'invalid_client_metadata', 'response_types must contain only code');
  }

  let clientName: string | null = null;
  if (typeof body.client_name === 'string') {
    const trimmed = body.client_name.trim().slice(0, MAX_CLIENT_NAME_LENGTH);
    clientName = trimmed.length > 0 ? trimmed : null;
  }

  const { client, clientSecret } = await createOAuthClient(c.env.DB, {
    redirectUris,
    grantTypes: [...new Set(grantTypes)],
    responseTypes: [...new Set(responseTypes)],
    tokenEndpointAuthMethod,
    clientName,
    ip,
  });

  const response: Record<string, unknown> = {
    client_id: client.client_id,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    redirect_uris: JSON.parse(client.redirect_uris_json) as string[],
    grant_types: JSON.parse(client.grant_types_json) as string[],
    response_types: JSON.parse(client.response_types_json) as string[],
    token_endpoint_auth_method: client.token_endpoint_auth_method,
  };
  if (client.client_name) response.client_name = client.client_name;
  if (clientSecret) {
    response.client_secret = clientSecret;
    response.client_secret_expires_at = 0;
  }
  return c.json(response, 201, { ...CORS_HEADERS, 'Cache-Control': 'no-store', Pragma: 'no-cache' });
});

/* ------------------------------------------------------------------ */
/* Authorization endpoint (browser, session cookie + CSRF)             */
/* ------------------------------------------------------------------ */

interface AuthorizeRequest {
  client: OAuthClientRow;
  clientId: string;
  redirectUri: string;
  state: string | null;
  scope: string;
  resource: string;
  codeChallenge: string;
}

type AuthorizeOutcome =
  | { kind: 'fatal'; message: string }
  | { kind: 'redirect'; redirectUri: string; error: string; description: string; state: string | null }
  | { kind: 'ok'; request: AuthorizeRequest };

async function validateAuthorize(
  db: D1Database,
  origin: string,
  params: URLSearchParams,
): Promise<AuthorizeOutcome> {
  const clientId = (params.get('client_id') ?? '').trim();
  if (!clientId) return { kind: 'fatal', message: 'Missing client_id.' };
  const client = await getOAuthClient(db, clientId);
  if (!client) {
    return { kind: 'fatal', message: 'Unknown client. Register the client at /oauth/register before authorizing.' };
  }

  const registered = parseClientJsonArray(client.redirect_uris_json);
  const requestedRedirect = params.get('redirect_uri') ?? '';
  let redirectUri: string;
  if (requestedRedirect) {
    if (!registered.includes(requestedRedirect)) {
      return { kind: 'fatal', message: 'redirect_uri does not match any redirect URI registered for this client.' };
    }
    redirectUri = requestedRedirect;
  } else if (registered.length === 1) {
    redirectUri = registered[0]!;
  } else {
    return { kind: 'fatal', message: 'redirect_uri is required.' };
  }

  const redirectError = (error: string, description: string, state: string | null) =>
    ({ kind: 'redirect', redirectUri, error, description, state }) as const;

  const rawState = params.get('state') ?? '';
  if (rawState.length > 2000) {
    return redirectError('invalid_request', 'state is too long', null);
  }
  const state = rawState.length > 0 ? rawState : null;

  if ((params.get('response_type') ?? '') !== 'code') {
    return redirectError('unsupported_response_type', 'Only response_type=code is supported', state);
  }

  const codeChallenge = params.get('code_challenge') ?? '';
  const codeChallengeMethod = params.get('code_challenge_method') ?? '';
  if (!codeChallenge || codeChallengeMethod !== 'S256') {
    return redirectError('invalid_request', 'PKCE is required: code_challenge with code_challenge_method=S256', state);
  }
  if (!isValidCodeChallenge(codeChallenge)) {
    return redirectError('invalid_request', 'code_challenge is malformed', state);
  }

  let scope = MCP_SCOPE;
  const rawScope = (params.get('scope') ?? '').trim();
  if (rawScope) {
    const requested = [...new Set(rawScope.split(/\s+/).filter(Boolean))];
    if (requested.length === 0 || requested.some((item) => item !== MCP_SCOPE)) {
      return redirectError('invalid_scope', `Unsupported scope. This server supports: ${MCP_SCOPE}`, state);
    }
    scope = requested.join(' ');
  }

  const expectedResource = `${origin}/mcp`;
  const rawResource = (params.get('resource') ?? '').trim();
  if (rawResource && rawResource.replace(/\/+$/, '') !== expectedResource) {
    return redirectError('invalid_target', `resource must be ${expectedResource}`, state);
  }

  return {
    kind: 'ok',
    request: { client, clientId, redirectUri, state, scope, resource: expectedResource, codeChallenge },
  };
}

function redirectTargetLabel(redirectUri: string): string {
  try {
    const url = new URL(redirectUri);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.host;
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return redirectUri;
  }
}

function safeOrigin(uri: string): string | null {
  try {
    const url = new URL(uri);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
  } catch {
    return null;
  }
}

function redirectWith(
  c: AppContext,
  redirectUri: string,
  params: Record<string, string | null | undefined>,
  status: 302 | 303 = 302,
): Response {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined) url.searchParams.set(key, value);
  }
  return new Response(null, { status, headers: { Location: url.toString(), 'Cache-Control': 'no-store' } });
}

function authorizeErrorPage(message: string): Response {
  const html = standardPage({
    title: 'Authorization error',
    user: null,
    path: '/oauth/authorize',
    body: simpleMessageBody('Authorization request error', message),
  });
  return new Response(html, {
    status: 400,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function redirectToLogin(authorizePathAndQuery: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: `/login?redirect=${encodeURIComponent(authorizePathAndQuery)}`,
      'Cache-Control': 'no-store',
    },
  });
}

function consentPage(c: AppContext, request: AuthorizeRequest, user: AuthUser): Response {
  const hidden: Record<string, string> = {
    response_type: 'code',
    client_id: request.clientId,
    redirect_uri: request.redirectUri,
    scope: request.scope,
    resource: request.resource,
    code_challenge: request.codeChallenge,
    code_challenge_method: 'S256',
  };
  if (request.state) hidden.state = request.state;

  const redirectOrigin = safeOrigin(request.redirectUri);
  if (redirectOrigin) c.set('formActionOrigins', [redirectOrigin]);

  const clientName = request.client.client_name?.trim() || 'An application';
  const html = standardPage({
    title: `Authorize ${clientName}?`,
    user,
    path: '/',
    body: oauthConsentBody({
      clientName,
      redirectTarget: redirectTargetLabel(request.redirectUri),
      email: user.email,
      hidden,
      scopeLabel: SCOPE_LABEL,
    }),
  });
  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

oauthRoutes.get('/oauth/authorize', async (c) => {
  const origin = originOf(c);
  const url = new URL(c.req.url);
  const outcome = await validateAuthorize(c.env.DB, origin, url.searchParams);
  if (outcome.kind === 'fatal') return authorizeErrorPage(outcome.message);
  if (outcome.kind === 'redirect') {
    return redirectWith(c, outcome.redirectUri, {
      error: outcome.error,
      error_description: outcome.description,
      state: outcome.state,
    });
  }
  const user = await getSessionUser(c);
  if (!user) return redirectToLogin(`${url.pathname}${url.search}`);
  return consentPage(c, outcome.request, user);
});

async function readFormBody(c: AppContext): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    const body = await c.req.parseBody();
    for (const [key, value] of Object.entries(body)) {
      if (typeof value === 'string') out.set(key, value);
      else if (Array.isArray(value) && typeof value[0] === 'string') out.set(key, value[0]);
    }
  } catch {
    // Malformed body: treated as an empty form and re-validated as such.
  }
  return out;
}

oauthRoutes.post('/oauth/authorize', async (c) => {
  const origin = originOf(c);
  // The consent form posts its parameters back; every value is re-validated here from scratch.
  const form = await readFormBody(c);
  const params = new URLSearchParams();
  for (const key of AUTHORIZE_FIELDS) {
    const value = form.get(key);
    if (typeof value === 'string' && value.length > 0) params.set(key, value);
  }

  const outcome = await validateAuthorize(c.env.DB, origin, params);
  if (outcome.kind === 'fatal') return authorizeErrorPage(outcome.message);
  if (outcome.kind === 'redirect') {
    return redirectWith(c, outcome.redirectUri, {
      error: outcome.error,
      error_description: outcome.description,
      state: outcome.state,
    });
  }
  const request = outcome.request;

  const user = await getSessionUser(c);
  if (!user) {
    const query = params.toString();
    return redirectToLogin(query ? `/oauth/authorize?${query}` : '/oauth/authorize');
  }

  if (form.get('decision') !== 'approve') {
    return redirectWith(c, request.redirectUri, {
      error: 'access_denied',
      error_description: 'The user denied the authorization request',
      state: request.state,
    });
  }

  const code = randomToken(32);
  const codeHash = await sha256Hex(code);
  const now = Date.now();
  await c.env.DB.prepare(
    `INSERT INTO oauth_codes
       (code_hash, client_id, user_id, redirect_uri, code_challenge, scope, resource, expires_at, used, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
  )
    .bind(
      codeHash,
      request.clientId,
      user.id,
      request.redirectUri,
      request.codeChallenge,
      request.scope,
      request.resource,
      new Date(now + AUTH_CODE_TTL_SECONDS * 1000).toISOString(),
      new Date(now).toISOString(),
    )
    .run();

  const redirectOrigin = safeOrigin(request.redirectUri);
  if (redirectOrigin) c.set('formActionOrigins', [redirectOrigin]);
  return redirectWith(c, request.redirectUri, { code, state: request.state }, 302);
});

/* ------------------------------------------------------------------ */
/* Token endpoint                                                      */
/* ------------------------------------------------------------------ */

function tokenJson(
  c: AppContext,
  body: unknown,
  status: 200 | 400 | 401 = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
      ...extraHeaders,
    },
  });
}

function tokenError(
  c: AppContext,
  status: 400 | 401,
  error: string,
  description: string,
  extraHeaders: Record<string, string> = {},
): Response {
  return tokenJson(c, { error, error_description: description }, status, extraHeaders);
}

async function readTokenParams(c: AppContext): Promise<URLSearchParams | null> {
  const contentType = (c.req.header('content-type') ?? '').toLowerCase();
  try {
    if (contentType.includes('application/json')) {
      const data: unknown = await c.req.json();
      if (!isRecord(data)) return null;
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(data)) {
        if (typeof value === 'string') params.set(key, value);
        else if (typeof value === 'number' || typeof value === 'boolean') params.set(key, String(value));
      }
      return params;
    }
    // application/x-www-form-urlencoded, and a lenient fallback for clients that omit the header.
    return new URLSearchParams(await c.req.text());
  } catch {
    return null;
  }
}

oauthRoutes.options('/oauth/token', preflight);

oauthRoutes.post('/oauth/token', async (c) => {
  const params = await readTokenParams(c);
  if (!params) return tokenError(c, 400, 'invalid_request', 'Unable to read the token request body');

  const auth = await authenticateClient(c.env.DB, params, c.req.header('authorization'));
  if (!auth.ok) {
    return tokenError(c, auth.status, auth.error, auth.description, auth.wwwAuthenticate ? { 'WWW-Authenticate': auth.wwwAuthenticate } : {});
  }
  const client = auth.client;

  const grantType = params.get('grant_type') ?? '';
  if (grantType === 'authorization_code') return authorizationCodeGrant(c, client, params);
  if (grantType === 'refresh_token') return refreshTokenGrant(c, client, params);
  return tokenError(c, 400, 'unsupported_grant_type', 'Supported grant types: authorization_code, refresh_token');
});

async function authorizationCodeGrant(
  c: AppContext,
  client: OAuthClientRow,
  params: URLSearchParams,
): Promise<Response> {
  const code = params.get('code') ?? '';
  const redirectUri = params.get('redirect_uri') ?? '';
  const verifier = params.get('code_verifier') ?? '';
  if (!code) return tokenError(c, 400, 'invalid_request', 'code is required');
  if (!redirectUri) return tokenError(c, 400, 'invalid_request', 'redirect_uri is required');
  if (!verifier) return tokenError(c, 400, 'invalid_request', 'code_verifier is required');

  const invalid = () =>
    tokenError(c, 400, 'invalid_grant', 'The authorization code is invalid, expired or already used');
  if (!isValidCodeVerifier(verifier)) return invalid();

  const codeHash = await sha256Hex(code);
  const row = await c.env.DB.prepare('SELECT * FROM oauth_codes WHERE code_hash = ?')
    .bind(codeHash)
    .first<OAuthCodeRow>();
  if (!row) return invalid();
  if (row.client_id !== client.client_id) return invalid();
  if (row.redirect_uri !== redirectUri) return invalid();

  if (row.used) {
    // Replayed code: revoke anything issued from it, as RFC 6749 §4.1.2 recommends.
    await revokeTokensFromCode(c.env.DB, codeHash);
    return invalid();
  }
  if (row.expires_at <= nowIso()) return invalid();

  const challenge = await pkceChallenge(verifier);
  if (!timingSafeEqualStrings(challenge, row.code_challenge)) return invalid();

  // Atomic single-use: only one request can flip used from 0 to 1.
  const updated = await c.env.DB.prepare('UPDATE oauth_codes SET used = 1 WHERE code_hash = ? AND used = 0')
    .bind(codeHash)
    .run();
  if ((updated.meta.changes ?? 0) !== 1) {
    await revokeTokensFromCode(c.env.DB, codeHash);
    return invalid();
  }

  const tokens = await issueTokenPair(c.env.DB, {
    clientId: client.client_id,
    userId: row.user_id,
    scope: row.scope,
    resource: row.resource,
    codeHash,
  });
  return tokenJson(c, tokens);
}

async function refreshTokenGrant(
  c: AppContext,
  client: OAuthClientRow,
  params: URLSearchParams,
): Promise<Response> {
  const refreshToken = params.get('refresh_token') ?? '';
  if (!refreshToken) return tokenError(c, 400, 'invalid_request', 'refresh_token is required');

  const invalid = () =>
    tokenError(c, 400, 'invalid_grant', 'The refresh token is invalid, expired or revoked');
  const tokenHash = await sha256Hex(refreshToken);
  const row = await c.env.DB.prepare("SELECT * FROM oauth_tokens WHERE token_hash = ? AND kind = 'refresh'")
    .bind(tokenHash)
    .first<OAuthTokenRow>();
  if (!row) return invalid();
  if (row.client_id !== client.client_id) return invalid();
  if (row.revoked) {
    // A rotated (or already revoked) refresh token was replayed: revoke its whole family.
    if (row.code_hash) await revokeTokensFromCode(c.env.DB, row.code_hash);
    return invalid();
  }
  if (row.expires_at <= nowIso()) return invalid();

  // Rotate: the old refresh token and its paired access token stop working right away.
  await revokeTokenRow(c.env.DB, row);
  const tokens = await issueTokenPair(c.env.DB, {
    clientId: row.client_id,
    userId: row.user_id,
    scope: row.scope,
    resource: row.resource,
    codeHash: row.code_hash,
  });
  return tokenJson(c, tokens);
}

/* ------------------------------------------------------------------ */
/* Revocation (RFC 7009)                                               */
/* ------------------------------------------------------------------ */

oauthRoutes.options('/oauth/revoke', preflight);

oauthRoutes.post('/oauth/revoke', async (c) => {
  const params = await readTokenParams(c);
  if (!params) return tokenError(c, 400, 'invalid_request', 'Unable to read the revocation request body');

  const authHeader = c.req.header('authorization');
  let client: OAuthClientRow | null = null;
  if (authHeader || params.get('client_id')) {
    const auth = await authenticateClient(c.env.DB, params, authHeader);
    if (!auth.ok) {
      return tokenError(c, auth.status, auth.error, auth.description, auth.wwwAuthenticate ? { 'WWW-Authenticate': auth.wwwAuthenticate } : {});
    }
    client = auth.client;
  }

  const token = params.get('token') ?? '';
  if (token) {
    const tokenHash = await sha256Hex(token);
    const row = await c.env.DB.prepare('SELECT * FROM oauth_tokens WHERE token_hash = ?')
      .bind(tokenHash)
      .first<OAuthTokenRow>();
    // Unknown tokens and tokens that belong to another client are still answered with 200.
    if (row && (!client || row.client_id === client.client_id)) await revokeTokenRow(c.env.DB, row);
  }
  return tokenJson(c, {}, 200);
});
