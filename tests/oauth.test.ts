import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../src/worker';
import { createApiToken } from '../src/api-tokens';
import { hashPassword } from '../src/auth';
import type { Env } from '../src/env';
import { nowIso, randomToken, sha256Hex } from '../src/lib';
import { pkceChallenge } from '../src/oauth';
import { makeEnv } from './d1';

const ORIGIN = 'https://docs.example.com';
const REDIRECT = 'https://client.example.com/callback';
let env: Env;

beforeEach(async () => {
  env = makeEnv();
  await env.DB.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind('u1', 'owner@example.com', 'Owner', 'x', '2026-01-01T00:00:00Z')
    .run();
});

async function http(path: string, init: RequestInit = {}): Promise<Response> {
  return await worker.request(`${ORIGIN}${path}`, init, env);
}

async function signIn(): Promise<string> {
  const token = randomToken(32);
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256Hex(token), 'u1', new Date(Date.now() + 86_400_000).toISOString(), nowIso())
    .run();
  return `ds_session=${token}`;
}

interface RegisteredClient {
  client_id: string;
  client_secret?: string;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: string;
  client_name?: string;
  [key: string]: unknown;
}

async function register(overrides: Record<string, unknown> = {}, ip?: string): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (ip) headers['X-Forwarded-For'] = ip;
  return http('/oauth/register', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      client_name: 'Test Client',
      redirect_uris: [REDIRECT],
      ...overrides,
    }),
  });
}

async function registerClient(overrides: Record<string, unknown> = {}): Promise<RegisteredClient> {
  const res = await register(overrides);
  expect(res.status).toBe(201);
  return (await res.json()) as RegisteredClient;
}

function authorizeUrl(clientId: string, challenge: string, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT,
    state: 'state-123',
    scope: 'mcp:tools',
    resource: `${ORIGIN}/mcp`,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...extra,
  });
  return `/oauth/authorize?${params.toString()}`;
}

interface ConsentPage {
  res: Response;
  html: string;
  csrf: string;
}

async function openConsent(url: string, sessionCookie: string): Promise<ConsentPage> {
  const res = await http(url, { headers: { Cookie: sessionCookie } });
  const html = await res.text();
  const csrf =
    /name="_csrf" value="([^"]+)"/.exec(html)?.[1] ?? /ds_csrf=([^;,\s]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? '';
  return { res, html, csrf };
}

async function postConsent(input: {
  clientId: string;
  redirectUri: string;
  challenge: string;
  csrf: string;
  sessionCookie: string;
  decision: string;
  state?: string;
  overrides?: Record<string, string>;
}): Promise<Response> {
  const params: Record<string, string> = {
    _csrf: input.csrf,
    decision: input.decision,
    response_type: 'code',
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    state: input.state ?? 'state-123',
    scope: 'mcp:tools',
    resource: `${ORIGIN}/mcp`,
    code_challenge: input.challenge,
    code_challenge_method: 'S256',
    ...input.overrides,
  };
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== '') body.set(key, value);
  return http('/oauth/authorize', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `${input.sessionCookie}; ds_csrf=${input.csrf}`,
    },
    body: body.toString(),
  });
}

async function tokenRequest(params: Record<string, string>, headers: Record<string, string> = {}): Promise<Response> {
  return http('/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(params).toString(),
  });
}

interface IssuedTokens {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  scope: string;
}

async function approveAndExchange(
  client: RegisteredClient,
  options: { verifier?: string; challenge?: string; sessionCookie?: string; redirectUri?: string } = {},
): Promise<{ tokens: IssuedTokens; verifier: string; code: string }> {
  const verifier = options.verifier ?? randomToken(48);
  const challenge = options.challenge ?? (await pkceChallenge(verifier));
  const sessionCookie = options.sessionCookie ?? (await signIn());
  const redirectUri = options.redirectUri ?? REDIRECT;
  const consent = await openConsent(authorizeUrl(client.client_id, challenge, { redirect_uri: redirectUri }), sessionCookie);
  expect(consent.res.status).toBe(200);
  const approved = await postConsent({
    clientId: client.client_id,
    redirectUri,
    challenge,
    csrf: consent.csrf,
    sessionCookie,
    decision: 'approve',
  });
  expect(approved.status).toBe(302);
  const location = new URL(approved.headers.get('location')!);
  const code = location.searchParams.get('code')!;
  expect(code).toBeTruthy();

  const tokenRes = await tokenRequest({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    client_id: client.client_id,
    ...(client.client_secret ? { client_secret: client.client_secret } : {}),
  });
  expect(tokenRes.status).toBe(200);
  const tokens = (await tokenRes.json()) as IssuedTokens;
  return { tokens, verifier, code };
}

async function mcp(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return http('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

/* ------------------------------------------------------------------ */
/* Discovery                                                           */
/* ------------------------------------------------------------------ */

describe('OAuth discovery metadata', () => {
  it('serves RFC 9728 protected-resource metadata at both paths with CORS', async () => {
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      const res = await http(path);
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(await res.json()).toEqual({
        resource: `${ORIGIN}/mcp`,
        authorization_servers: [ORIGIN],
        bearer_methods_supported: ['header'],
        scopes_supported: ['mcp:tools'],
      });
      const preflight = await http(path, { method: 'OPTIONS' });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin')).toBe('*');
    }
  });

  it('serves RFC 8414 authorization-server metadata and openid-configuration', async () => {
    const expected = {
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/oauth/token`,
      registration_endpoint: `${ORIGIN}/oauth/register`,
      revocation_endpoint: `${ORIGIN}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: ['mcp:tools'],
    };
    for (const path of ['/.well-known/oauth-authorization-server', '/.well-known/openid-configuration']) {
      const res = await http(path);
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(await res.json()).toEqual(expected);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Dynamic client registration                                         */
/* ------------------------------------------------------------------ */

describe('OAuth dynamic client registration', () => {
  it('registers a public client with sane defaults', async () => {
    const res = await register({ client_name: 'My MCP Client' });
    expect(res.status).toBe(201);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as RegisteredClient;
    expect(body.client_id).toBeTruthy();
    expect(body.redirect_uris).toEqual([REDIRECT]);
    expect(body.grant_types).toEqual(['authorization_code', 'refresh_token']);
    expect(body.response_types).toEqual(['code']);
    expect(body.token_endpoint_auth_method).toBe('none');
    expect(body.client_name).toBe('My MCP Client');
    expect(body.client_secret).toBeUndefined();
    expect(typeof body.client_id_issued_at).toBe('number');
  });

  it('registers a confidential client and stores only the secret hash', async () => {
    const body = await registerClient({
      client_name: 'Confidential',
      redirect_uris: ['https://client.example.com/cb', 'http://localhost:4321/callback', 'cursor://anysphere.cursor/callback'],
      token_endpoint_auth_method: 'client_secret_post',
    });
    expect(body.token_endpoint_auth_method).toBe('client_secret_post');
    expect(body.client_secret).toBeTruthy();
    expect(body.client_secret_expires_at).toBe(0);
    expect(body.redirect_uris).toHaveLength(3);

    const row = await env.DB.prepare('SELECT client_secret_hash, redirect_uris_json FROM oauth_clients WHERE client_id = ?')
      .bind(body.client_id)
      .first<{ client_secret_hash: string; redirect_uris_json: string }>();
    expect(row!.client_secret_hash).toBe(await sha256Hex(body.client_secret!));
    expect(row!.client_secret_hash).not.toBe(body.client_secret);
    expect(JSON.parse(row!.redirect_uris_json)).toContain('http://localhost:4321/callback');
  });

  it('rejects bad redirect URIs and bad metadata', async () => {
    const badUris: unknown[] = [
      [],
      'https://client.example.com/callback',
      ['javascript:alert(1)'],
      ['data:text/html,hi'],
      ['http://evil.example.com/callback'],
      ['https://client.example.com/callback#frag'],
      ['/relative/callback'],
      ['not a uri'],
      [42],
    ];
    for (const redirect_uris of badUris) {
      const res = await register({ redirect_uris });
      expect(res.status, JSON.stringify(redirect_uris)).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('invalid_redirect_uri');
    }
    const many = Array.from({ length: 11 }, (_, i) => `https://client.example.com/cb${i}`);
    const tooMany = await register({ redirect_uris: many });
    expect(tooMany.status).toBe(400);

    const method = await register({ token_endpoint_auth_method: 'private_key_jwt' });
    expect(method.status).toBe(400);
    expect(((await method.json()) as { error: string }).error).toBe('invalid_client_metadata');

    const grant = await register({ grant_types: ['client_credentials'] });
    expect(grant.status).toBe(400);

    const responseType = await register({ response_types: ['token'] });
    expect(responseType.status).toBe(400);
  });

  it('rate-limits registrations per IP', async () => {
    for (let i = 0; i < 20; i++) {
      const res = await register({}, '203.0.113.9');
      expect(res.status).toBe(201);
    }
    const limited = await register({}, '203.0.113.9');
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeTruthy();
    expect(((await limited.json()) as { error: string }).error).toBe('too_many_requests');
    // A different IP is unaffected.
    const other = await register({}, '203.0.113.10');
    expect(other.status).toBe(201);
  });
});

/* ------------------------------------------------------------------ */
/* Authorization + consent                                             */
/* ------------------------------------------------------------------ */

describe('OAuth authorize endpoint', () => {
  it('redirects unauthenticated users to /login?redirect=<authorize url>', async () => {
    const client = await registerClient();
    const challenge = await pkceChallenge(randomToken(48));
    const url = authorizeUrl(client.client_id, challenge);
    const res = await http(url);
    expect(res.status).toBe(302);
    const location = res.headers.get('location')!;
    expect(location.startsWith('/login?redirect=')).toBe(true);
    expect(decodeURIComponent(location.slice('/login?redirect='.length))).toBe(url);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('keeps the redirect through the login form and completes sign-in', async () => {
    const passwordHash = await hashPassword('hunter2-hunter2');
    await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(passwordHash, 'u1').run();
    const client = await registerClient();
    const challenge = await pkceChallenge(randomToken(48));
    const authorizePath = authorizeUrl(client.client_id, challenge);

    const page = await http(`/login?redirect=${encodeURIComponent(authorizePath)}`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain(`name="redirect" value="${authorizePath.replace(/&/g, '&amp;')}"`);
    const csrf =
      /name="_csrf" value="([^"]+)"/.exec(html)?.[1] ?? /ds_csrf=([^;,\s]+)/.exec(page.headers.get('set-cookie') ?? '')?.[1] ?? '';
    expect(csrf).toBeTruthy();

    const body = new URLSearchParams({
      _csrf: csrf,
      email: 'owner@example.com',
      password: 'hunter2-hunter2',
      redirect: authorizePath,
    });
    const res = await http('/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `ds_csrf=${csrf}` },
      body: body.toString(),
    });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(authorizePath);
  });

  it('ignores open-redirect targets on login', async () => {
    const passwordHash = await hashPassword('hunter2-hunter2');
    await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(passwordHash, 'u1').run();
    for (const target of ['//evil.com', 'https://evil.com', '/\\evil.com', 'http://evil.com/x', 'javascript:alert(1)', '/\\/evil.com']) {
      // The login page does not carry the bad value into a hidden field...
      const page = await http(`/login?redirect=${encodeURIComponent(target)}`);
      const html = await page.text();
      expect(html, target).not.toContain('name="redirect"');
      const csrf = /name="_csrf" value="([^"]+)"/.exec(html)?.[1] ?? '';
      // ...and a posted bad value falls back to "/".
      const body = new URLSearchParams({
        _csrf: csrf,
        email: 'owner@example.com',
        password: 'hunter2-hunter2',
        redirect: target,
      });
      const res = await http('/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `ds_csrf=${csrf}` },
        body: body.toString(),
      });
      expect(res.status, target).toBe(303);
      expect(res.headers.get('location'), target).toBe('/');
    }
  });

  it('sends an already signed-in user straight to a valid login redirect', async () => {
    const session = await signIn();
    const res = await http('/login?redirect=%2Foauth%2Fauthorize%3Fclient_id%3Dabc', { headers: { Cookie: session } });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/oauth/authorize?client_id=abc');
    const bad = await http('/login?redirect=%2F%2Fevil.com', { headers: { Cookie: session } });
    expect(bad.status).toBe(302);
    expect(bad.headers.get('location')).toBe('/');
  });

  it('shows an error page (no redirect) for an unknown client or unregistered redirect_uri', async () => {
    const challenge = await pkceChallenge(randomToken(48));
    const unknown = await http(authorizeUrl('dfl_does_not_exist', challenge));
    expect(unknown.status).toBe(400);
    expect(await unknown.text()).toContain('Unknown client');

    const client = await registerClient();
    const mismatch = await http(authorizeUrl(client.client_id, challenge, { redirect_uri: 'https://evil.example.com/cb' }));
    expect(mismatch.status).toBe(400);
    expect(mismatch.headers.get('location')).toBeNull();
    expect(await mismatch.text()).toContain('redirect_uri');
  });

  it('redirects back to the client with standard errors and preserves state', async () => {
    const client = await registerClient();
    const challenge = await pkceChallenge(randomToken(48));
    const cases: Array<{ extra: Record<string, string>; error: string }> = [
      { extra: { response_type: 'token' }, error: 'unsupported_response_type' },
      { extra: { code_challenge: '' }, error: 'invalid_request' },
      { extra: { code_challenge_method: 'plain' }, error: 'invalid_request' },
      { extra: { code_challenge_method: '' }, error: 'invalid_request' },
      { extra: { scope: 'mcp:tools admin' }, error: 'invalid_scope' },
      { extra: { resource: 'https://other.example.com/mcp' }, error: 'invalid_target' },
    ];
    for (const item of cases) {
      const res = await http(authorizeUrl(client.client_id, challenge, item.extra));
      expect(res.status, JSON.stringify(item.extra)).toBe(302);
      const location = new URL(res.headers.get('location')!);
      expect(location.origin + location.pathname, JSON.stringify(item.extra)).toBe(REDIRECT);
      expect(location.searchParams.get('error'), JSON.stringify(item.extra)).toBe(item.error);
      expect(location.searchParams.get('state')).toBe('state-123');
    }
    // A trailing slash on resource is tolerated.
    const ok = await http(authorizeUrl(client.client_id, challenge, { resource: `${ORIGIN}/mcp/` }));
    expect(ok.status).toBe(302);
    expect(ok.headers.get('location')!.startsWith('/login')).toBe(true);
  });

  it('defaults redirect_uri when the client registered exactly one', async () => {
    const client = await registerClient();
    const challenge = await pkceChallenge(randomToken(48));
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: client.client_id,
      state: 's1',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    const res = await http(`/oauth/authorize?${params.toString()}`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')!.startsWith('/login?redirect=')).toBe(true);
  });

  it('renders a consent page with escaped client name, redirect host, CSRF and the redirect origin in CSP', async () => {
    const client = await registerClient({ client_name: '<script>alert("x")</script> & co' });
    const challenge = await pkceChallenge(randomToken(48));
    const session = await signIn();
    const consent = await openConsent(authorizeUrl(client.client_id, challenge), session);
    expect(consent.res.status).toBe(200);
    expect(consent.res.headers.get('cache-control')).toBe('no-store');
    expect(consent.res.headers.get('x-frame-options')).toBe('DENY');
    const html = consent.html;
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co');
    expect(html).not.toContain('<script>alert("x")</script>');
    expect(html).toContain('client.example.com');
    expect(html).toContain('owner@example.com');
    expect(html).toContain('Read and send documents for signature via MCP');
    expect(html).toContain('value="approve"');
    expect(html).toContain('value="deny"');
    expect(consent.csrf).toBeTruthy();
    expect(html).toContain(`name="_csrf" value="${consent.csrf}"`);
    const csp = consent.res.headers.get('content-security-policy')!;
    expect(csp).toContain("form-action 'self' https://client.example.com");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it('rejects a consent POST without a CSRF token', async () => {
    const client = await registerClient();
    const challenge = await pkceChallenge(randomToken(48));
    const session = await signIn();
    const res = await http('/oauth/authorize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: session },
      body: new URLSearchParams({
        decision: 'approve',
        response_type: 'code',
        client_id: client.client_id,
        redirect_uri: REDIRECT,
        state: 'state-123',
        code_challenge: challenge,
        code_challenge_method: 'S256',
      }).toString(),
    });
    expect(res.status).toBe(403);
    const codes = await env.DB.prepare('SELECT COUNT(*) AS n FROM oauth_codes').first<{ n: number }>();
    expect(codes!.n).toBe(0);
  });

  it('issues an authorization code on approve and access_denied on deny, keeping state', async () => {
    const client = await registerClient();
    const challenge = await pkceChallenge(randomToken(48));
    const session = await signIn();

    const consent = await openConsent(authorizeUrl(client.client_id, challenge, { state: 'abc123' }), session);
    const approve = await postConsent({
      clientId: client.client_id,
      redirectUri: REDIRECT,
      challenge,
      csrf: consent.csrf,
      sessionCookie: session,
      decision: 'approve',
      state: 'abc123',
    });
    expect(approve.status).toBe(302);
    const location = new URL(approve.headers.get('location')!);
    expect(location.origin + location.pathname).toBe(REDIRECT);
    expect(location.searchParams.get('state')).toBe('abc123');
    expect(location.searchParams.get('code')).toBeTruthy();
    expect(approve.headers.get('cache-control')).toBe('no-store');

    const row = await env.DB.prepare('SELECT * FROM oauth_codes').first<{
      code_hash: string;
      user_id: string;
      client_id: string;
      redirect_uri: string;
      code_challenge: string;
      scope: string;
      resource: string;
      used: number;
    }>();
    expect(row!.code_hash).toBe(await sha256Hex(location.searchParams.get('code')!));
    expect(row!.user_id).toBe('u1');
    expect(row!.client_id).toBe(client.client_id);
    expect(row!.redirect_uri).toBe(REDIRECT);
    expect(row!.code_challenge).toBe(challenge);
    expect(row!.scope).toBe('mcp:tools');
    expect(row!.resource).toBe(`${ORIGIN}/mcp`);
    expect(row!.used).toBe(0);

    const deny = await postConsent({
      clientId: client.client_id,
      redirectUri: REDIRECT,
      challenge,
      csrf: consent.csrf,
      sessionCookie: session,
      decision: 'deny',
      state: 'abc123',
    });
    expect(deny.status).toBe(302);
    const denied = new URL(deny.headers.get('location')!);
    expect(denied.searchParams.get('error')).toBe('access_denied');
    expect(denied.searchParams.get('state')).toBe('abc123');
    expect(denied.searchParams.get('code')).toBeNull();
  });

  it('re-validates posted consent parameters (tampered scope / challenge rejected)', async () => {
    const client = await registerClient();
    const challenge = await pkceChallenge(randomToken(48));
    const session = await signIn();
    const consent = await openConsent(authorizeUrl(client.client_id, challenge), session);

    // Tampered client_id → error page, not a redirect.
    const badClient = await postConsent({
      clientId: 'dfl_other',
      redirectUri: REDIRECT,
      challenge,
      csrf: consent.csrf,
      sessionCookie: session,
      decision: 'approve',
    });
    expect(badClient.status).toBe(400);
    expect(badClient.headers.get('location')).toBeNull();

    // Tampered scope → redirect with invalid_scope, no code.
    const badScope = await postConsent({
      clientId: client.client_id,
      redirectUri: REDIRECT,
      challenge,
      csrf: consent.csrf,
      sessionCookie: session,
      decision: 'approve',
      overrides: { scope: 'mcp:tools admin' },
    });
    expect(badScope.status).toBe(302);
    const location = new URL(badScope.headers.get('location')!);
    expect(location.searchParams.get('error')).toBe('invalid_scope');
    expect(location.searchParams.get('code')).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Token endpoint                                                      */
/* ------------------------------------------------------------------ */

describe('OAuth token endpoint', () => {
  it('exchanges a PKCE code for tokens via form-urlencoded without any cookie', async () => {
    const client = await registerClient();
    const { tokens } = await approveAndExchange(client);
    expect(tokens.token_type).toBe('Bearer');
    expect(tokens.expires_in).toBe(3600);
    expect(tokens.access_token.startsWith('dfoa_')).toBe(true);
    expect(tokens.refresh_token.startsWith('dfor_')).toBe(true);
    expect(tokens.scope).toBe('mcp:tools');

    const accessRow = await env.DB.prepare("SELECT * FROM oauth_tokens WHERE kind = 'access'").first<{
      token_hash: string;
      client_id: string;
      user_id: string;
      revoked: number;
    }>();
    expect(accessRow!.token_hash).toBe(await sha256Hex(tokens.access_token));
    expect(accessRow!.client_id).toBe(client.client_id);
    expect(accessRow!.user_id).toBe('u1');
    expect(accessRow!.revoked).toBe(0);
  });

  it('sets no-store/CORS headers and never issues a CSRF cookie on /oauth/token', async () => {
    const client = await registerClient();
    const res = await tokenRequest({
      grant_type: 'authorization_code',
      code: 'nope',
      redirect_uri: REDIRECT,
      code_verifier: randomToken(48),
      client_id: client.client_id,
    });
    expect(res.status).toBe(400);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('pragma')).toBe('no-cache');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(((await res.json()) as { error: string }).error).toBe('invalid_grant');
  });

  it('accepts a JSON body as a fallback', async () => {
    const client = await registerClient();
    const verifier = randomToken(48);
    const challenge = await pkceChallenge(verifier);
    const session = await signIn();
    const consent = await openConsent(authorizeUrl(client.client_id, challenge), session);
    const approved = await postConsent({
      clientId: client.client_id,
      redirectUri: REDIRECT,
      challenge,
      csrf: consent.csrf,
      sessionCookie: session,
      decision: 'approve',
    });
    const code = new URL(approved.headers.get('location')!).searchParams.get('code')!;
    const res = await http('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT,
        code_verifier: verifier,
        client_id: client.client_id,
      }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as IssuedTokens).access_token.startsWith('dfoa_')).toBe(true);
  });

  it('rejects a wrong code_verifier', async () => {
    const client = await registerClient();
    const verifier = randomToken(48);
    const challenge = await pkceChallenge(verifier);
    const session = await signIn();
    const consent = await openConsent(authorizeUrl(client.client_id, challenge), session);
    const approved = await postConsent({
      clientId: client.client_id,
      redirectUri: REDIRECT,
      challenge,
      csrf: consent.csrf,
      sessionCookie: session,
      decision: 'approve',
    });
    const code = new URL(approved.headers.get('location')!).searchParams.get('code')!;
    const res = await tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      code_verifier: randomToken(48),
      client_id: client.client_id,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('invalid_grant');
  });

  it('rejects a redirect_uri mismatch', async () => {
    const client = await registerClient();
    const verifier = randomToken(48);
    const challenge = await pkceChallenge(verifier);
    const session = await signIn();
    const consent = await openConsent(authorizeUrl(client.client_id, challenge), session);
    const approved = await postConsent({
      clientId: client.client_id,
      redirectUri: REDIRECT,
      challenge,
      csrf: consent.csrf,
      sessionCookie: session,
      decision: 'approve',
    });
    const code = new URL(approved.headers.get('location')!).searchParams.get('code')!;
    const res = await tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: 'https://client.example.com/other',
      code_verifier: verifier,
      client_id: client.client_id,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('invalid_grant');
  });

  it('rejects a replayed authorization code and revokes tokens issued from it', async () => {
    const client = await registerClient();
    const verifier = randomToken(48);
    const challenge = await pkceChallenge(verifier);
    const session = await signIn();
    const consent = await openConsent(authorizeUrl(client.client_id, challenge), session);
    const approved = await postConsent({
      clientId: client.client_id,
      redirectUri: REDIRECT,
      challenge,
      csrf: consent.csrf,
      sessionCookie: session,
      decision: 'approve',
    });
    const code = new URL(approved.headers.get('location')!).searchParams.get('code')!;
    const params = {
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      code_verifier: verifier,
      client_id: client.client_id,
    };
    const first = await tokenRequest(params);
    expect(first.status).toBe(200);
    const tokens = (await first.json()) as IssuedTokens;

    const replay = await tokenRequest(params);
    expect(replay.status).toBe(400);
    expect(((await replay.json()) as { error: string }).error).toBe('invalid_grant');

    // The access token issued from the replayed code is revoked.
    const mcpRes = await mcp(
      { jsonrpc: '2.0', id: 1, method: 'ping' },
      { Authorization: `Bearer ${tokens.access_token}` },
    );
    expect(mcpRes.status).toBe(401);
  });

  it('rejects an expired authorization code', async () => {
    const client = await registerClient();
    const verifier = randomToken(48);
    const challenge = await pkceChallenge(verifier);
    const session = await signIn();
    const consent = await openConsent(authorizeUrl(client.client_id, challenge), session);
    const approved = await postConsent({
      clientId: client.client_id,
      redirectUri: REDIRECT,
      challenge,
      csrf: consent.csrf,
      sessionCookie: session,
      decision: 'approve',
    });
    const code = new URL(approved.headers.get('location')!).searchParams.get('code')!;
    await env.DB.prepare('UPDATE oauth_codes SET expires_at = ? WHERE code_hash = ?')
      .bind('2020-01-01T00:00:00.000Z', await sha256Hex(code))
      .run();
    const res = await tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT,
      code_verifier: verifier,
      client_id: client.client_id,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('invalid_grant');
  });

  it('rotates refresh tokens: the old refresh token and its access token stop working', async () => {
    const client = await registerClient();
    const { tokens } = await approveAndExchange(client);
    const rotated = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
      client_id: client.client_id,
    });
    expect(rotated.status).toBe(200);
    const next = (await rotated.json()) as IssuedTokens;
    expect(next.refresh_token).not.toBe(tokens.refresh_token);
    expect(next.access_token).not.toBe(tokens.access_token);

    // New pair works.
    const ok = await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: `Bearer ${next.access_token}` });
    expect(ok.status).toBe(200);

    // Old refresh token is rejected.
    const reuse = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
      client_id: client.client_id,
    });
    expect(reuse.status).toBe(400);
    expect(((await reuse.json()) as { error: string }).error).toBe('invalid_grant');

    // Old access token is revoked.
    const old = await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: `Bearer ${tokens.access_token}` });
    expect(old.status).toBe(401);
  });

  it('rejects unsupported grant types', async () => {
    const client = await registerClient();
    const res = await tokenRequest({ grant_type: 'client_credentials', client_id: client.client_id });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('unsupported_grant_type');
  });

  it('authenticates confidential clients with client_secret_post and client_secret_basic', async () => {
    const client = await registerClient({
      token_endpoint_auth_method: 'client_secret_post',
      client_name: 'Confidential',
    });
    expect(client.client_secret).toBeTruthy();
    const { tokens } = await approveAndExchange(client);
    expect(tokens.access_token.startsWith('dfoa_')).toBe(true);

    // Refresh with HTTP Basic.
    const basic = Buffer.from(`${client.client_id}:${client.client_secret}`).toString('base64');
    const refreshed = await tokenRequest(
      { grant_type: 'refresh_token', refresh_token: tokens.refresh_token },
      { Authorization: `Basic ${basic}` },
    );
    expect(refreshed.status).toBe(200);

    // Wrong secret is rejected with invalid_client.
    const wrong = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
      client_id: client.client_id,
      client_secret: 'dfs_wrong_secret',
    });
    expect(wrong.status).toBe(401);
    expect(((await wrong.json()) as { error: string }).error).toBe('invalid_client');
  });

  it('rejects an unknown client and a public client that sends a secret', async () => {
    const unknown = await tokenRequest({ grant_type: 'authorization_code', code: 'x', client_id: 'dfl_nope' });
    expect(unknown.status).toBe(401);
    expect(((await unknown.json()) as { error: string }).error).toBe('invalid_client');

    const publicClient = await registerClient();
    const res = await tokenRequest({
      grant_type: 'authorization_code',
      code: 'x',
      client_id: publicClient.client_id,
      client_secret: 'dfs_something',
    });
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: string }).error).toBe('invalid_client');
  });
});

/* ------------------------------------------------------------------ */
/* Revocation                                                          */
/* ------------------------------------------------------------------ */

describe('OAuth revocation', () => {
  it('revokes a refresh token together with its access token; unknown tokens still return 200', async () => {
    const client = await registerClient();
    const { tokens } = await approveAndExchange(client);

    const revoke = await http('/oauth/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        token: tokens.refresh_token,
        token_type_hint: 'refresh_token',
        client_id: client.client_id,
      }).toString(),
    });
    expect(revoke.status).toBe(200);
    expect(revoke.headers.get('cache-control')).toBe('no-store');
    expect(revoke.headers.get('access-control-allow-origin')).toBe('*');

    const access = await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: `Bearer ${tokens.access_token}` });
    expect(access.status).toBe(401);

    const refresh = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
      client_id: client.client_id,
    });
    expect(refresh.status).toBe(400);

    const unknown = await http('/oauth/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: 'dfoa_not_a_real_token' }).toString(),
    });
    expect(unknown.status).toBe(200);
  });

  it('revoking an access token alone makes /mcp reject it', async () => {
    const client = await registerClient();
    const { tokens } = await approveAndExchange(client);
    const revoke = await http('/oauth/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: tokens.access_token, client_id: client.client_id }).toString(),
    });
    expect(revoke.status).toBe(200);
    const res = await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: `Bearer ${tokens.access_token}` });
    expect(res.status).toBe(401);
  });
});

/* ------------------------------------------------------------------ */
/* /mcp with OAuth tokens (and the existing static tokens)              */
/* ------------------------------------------------------------------ */

describe('/mcp dual authentication', () => {
  it('accepts an OAuth access token for initialize and tools/list', async () => {
    const client = await registerClient();
    const { tokens } = await approveAndExchange(client);
    const headers = { Authorization: `Bearer ${tokens.access_token}` };

    const init = await mcp(
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      headers,
    );
    expect(init.status).toBe(200);
    const initBody = (await init.json()) as { result: { serverInfo: { name: string }; capabilities: { tools: unknown } } };
    expect(initBody.result.serverInfo.name).toBe('docuflare');
    expect(initBody.result.capabilities.tools).toEqual({});

    const list = await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, headers);
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listBody.result.tools.length).toBeGreaterThan(5);
    expect(listBody.result.tools.map((tool) => tool.name)).toContain('send_pdf_for_signature');

    const lastUsed = await env.DB.prepare("SELECT last_used_at FROM oauth_tokens WHERE kind = 'access'").first<{ last_used_at: string | null }>();
    expect(lastUsed!.last_used_at).toBeTruthy();
  });

  it('rejects missing, expired, revoked and malformed credentials with 401 and resource_metadata', async () => {
    const client = await registerClient();
    const { tokens } = await approveAndExchange(client);

    const missing = await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' });
    expect(missing.status).toBe(401);
    expect(missing.headers.get('www-authenticate')).toBe(
      `Bearer realm="docuflare", resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource"`,
    );
    expect(missing.headers.get('access-control-expose-headers')).toContain('WWW-Authenticate');

    const bogus = await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: 'Bearer dfoa_not_real' });
    expect(bogus.status).toBe(401);
    const bogusHeader = bogus.headers.get('www-authenticate')!;
    expect(bogusHeader).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource"`);
    expect(bogusHeader).toContain('error="invalid_token"');

    await env.DB.prepare('UPDATE oauth_tokens SET expires_at = ? WHERE kind = ?')
      .bind('2020-01-01T00:00:00.000Z', 'access')
      .run();
    const expired = await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: `Bearer ${tokens.access_token}` });
    expect(expired.status).toBe(401);
    expect(expired.headers.get('www-authenticate')).toContain('resource_metadata=');

    await env.DB.prepare('UPDATE oauth_tokens SET expires_at = ?, revoked = 1 WHERE kind = ?')
      .bind(new Date(Date.now() + 3600_000).toISOString(), 'access')
      .run();
    const revoked = await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: `Bearer ${tokens.access_token}` });
    expect(revoked.status).toBe(401);
  });

  it('never accepts a browser session cookie on /mcp', async () => {
    const session = await signIn();
    const res = await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Cookie: session });
    expect(res.status).toBe(401);
  });

  it('keeps static API tokens working as Bearer and X-Auth-Token, untouched by OAuth', async () => {
    const { token } = await createApiToken(env, 'u1');
    for (const headers of [{ Authorization: `Bearer ${token}` }, { 'X-Auth-Token': token }] as Array<Record<string, string>>) {
      const res = await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' }, headers);
      expect(res.status).toBe(200);
      expect(((await res.json()) as { result: unknown }).result).toEqual({});
    }
    // An OAuth token does not write to api_tokens, and the ds_ token still resolves.
    const rows = await env.DB.prepare('SELECT COUNT(*) AS n FROM api_tokens').first<{ n: number }>();
    expect(rows!.n).toBe(1);

    // Bogus static-looking token still 401s (never 500).
    const bogus = await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: 'Bearer ds_not_a_real_token_000' });
    expect(bogus.status).toBe(401);
  });
});
