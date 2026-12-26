import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { randomToken } from './lib';
import { timingSafeEqualStrings } from './auth';
import type { AppBindings } from './http';

export const CSRF_COOKIE = 'ds_csrf';
const CSRF_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;

function isHttps(c: Context): boolean {
  return new URL(c.req.url).protocol === 'https:';
}

/** Ensures a double-submit CSRF cookie exists and returns its token for this request. */
export function ensureCsrfToken(c: Context<AppBindings>): string {
  let token = getCookie(c, CSRF_COOKIE);
  if (!token || token.length < 20) {
    token = randomToken(24);
    setCookie(c, CSRF_COOKIE, token, {
      httpOnly: false,
      sameSite: 'Lax',
      secure: isHttps(c),
      path: '/',
      maxAge: CSRF_TOKEN_TTL_SECONDS,
    });
  }
  c.set('csrfToken', token);
  return token;
}

/**
 * HTML rewrite that gives every server-rendered POST form a hidden `_csrf` field and exposes the
 * token to the Vue apps via a <meta name="csrf-token"> tag (the builder sends it in X-CSRF-Token).
 */
export function injectCsrfIntoHtml(html: string, token: string): string {
  let out = html;
  if (!out.includes('name="csrf-token"')) {
    const meta = `<meta name="csrf-token" content="${token}">`;
    if (out.includes('</head>')) out = out.replace('</head>', `${meta}\n</head>`);
    else if (out.includes('<head>')) out = out.replace('<head>', `<head>\n${meta}`);
  }
  out = out.replace(/<form\b[^>]*>/gi, (tag) => {
    if (!/method\s*=\s*["']?post/i.test(tag)) return tag;
    if (/name\s*=\s*["']?_csrf["']?/i.test(tag)) return tag;
    return `${tag}<input type="hidden" name="_csrf" value="${token}">`;
  });
  return out;
}

/**
 * Security headers suitable for the port: pdf.js workers, blob images and data URLs are allowed.
 * `extraFormAction` adds specific origins to form-action (used only by the OAuth consent page so
 * the Approve/Deny POST can redirect to the client's validated redirect_uri).
 */
export function applySecurityHeaders(headers: Headers, url: string, extraFormAction: string[] = []): void {
  const formAction = new Set<string>(["'self'"]);
  for (const candidate of extraFormAction) {
    try {
      const origin = new URL(candidate).origin;
      if (origin && origin !== 'null') formAction.add(origin);
    } catch {
      // Ignore malformed origins.
    }
  }
  headers.set(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "worker-src 'self' blob:",
      "media-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      `form-action ${[...formAction].join(' ')}`,
      "frame-ancestors 'none'",
    ].join('; '),
  );
  headers.set('X-Frame-Options', 'DENY');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  if (new URL(url).protocol === 'https:') {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function csrfErrorPage(): string {
  return `<!DOCTYPE html>
<html data-theme="docuseal" lang="en">
<head><meta charset="utf-8"><title>Invalid request (403)</title></head>
<body><main style="max-width:32rem;margin:4rem auto;text-align:center;font-family:sans-serif">
<h1>403</h1><p>Your session token was missing or invalid. Go back, reload the page and try again.</p>
<p><a href="/">Back to homepage</a></p></main></body></html>`;
}

export const securityMiddleware: MiddlewareHandler<AppBindings> = async (c, next) => {
  const method = c.req.method;
  const path = new URL(c.req.url).pathname;
  // /mcp authenticates every call with an API token header and never reads cookies, so it neither
  // needs a CSRF check nor should hand MCP clients a CSRF cookie.
  const isMcp = path === '/mcp';
  // Cookieless machine endpoints for the MCP OAuth flow: same treatment as /mcp. Browsers never
  // drive these with ambient session credentials (POST /oauth/authorize below keeps CSRF).
  const isOAuthMachine =
    path === '/oauth/register' ||
    path === '/oauth/token' ||
    path === '/oauth/revoke' ||
    path.startsWith('/.well-known/');
  const isMachine = isMcp || isOAuthMachine;
  const token = isMachine ? '' : ensureCsrfToken(c);

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const contentType = (c.req.header('content-type') ?? '').toLowerCase();
    // JSON requests are protected by the browser's CORS preflight (no cross-origin form can send
    // application/json); signer routes are token-scoped without cookies; REST API may use X-Auth-Token.
    // Signer routes are token-scoped and exempt from cookie CSRF, except the signer decline
    // POST, which is a browser form post and must present the double-submit CSRF token.
    const isSignerDecline = /^\/sign\/[^/]+\/decline$/.test(path);
    const exempt =
      isMachine ||
      path.startsWith('/api/') ||
      ((path.startsWith('/s/') || path.startsWith('/sign/')) && !isSignerDecline) ||
      contentType.includes('application/json');
    if (!exempt) {
      const cookieToken = getCookie(c, CSRF_COOKIE) ?? '';
      let supplied = c.req.header('x-csrf-token') ?? '';
      if (!supplied && (contentType.includes('form-urlencoded') || contentType.includes('multipart/form-data'))) {
        try {
          const body = await c.req.parseBody();
          const field = body['_csrf'];
          if (typeof field === 'string') supplied = field;
        } catch {
          supplied = '';
        }
      }
      if (!cookieToken || !supplied || !timingSafeEqualStrings(cookieToken, supplied)) {
        return c.html(csrfErrorPage(), 403);
      }
    }
  }

  await next();

  const res = c.res;
  const contentType = res.headers.get('content-type') ?? '';
  let body: BodyInit | null | undefined = res.body;
  const headers = new Headers(res.headers);
  if (!isMachine && contentType.includes('text/html')) {
    try {
      const html = await res.clone().text();
      const rewritten = injectCsrfIntoHtml(html, token);
      if (rewritten !== html) {
        body = rewritten;
        headers.delete('content-length');
        headers.delete('content-encoding');
      }
    } catch (error) {
      console.error('CSRF HTML injection failed', error instanceof Error ? error.message : 'unknown');
    }
  }
  // ASSETS responses have immutable headers; always build a fresh Response with cloned headers.
  applySecurityHeaders(headers, c.req.url, c.get('formActionOrigins') ?? []);
  c.res = new Response(c.req.method === 'HEAD' ? null : body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
};

/** Serves a static asset from the ASSETS binding with explicit headers (fonts, robots, logo). */
export async function serveStaticAsset(
  c: Context<AppBindings>,
  filePath: string,
  contentType: string | null,
  cacheControl: string,
): Promise<Response> {
  const url = new URL(c.req.url);
  url.pathname = filePath;
  const asset = await c.env.ASSETS.fetch(new Request(url.toString(), { method: c.req.method }));
  if (asset.status === 404) return c.text('Not found', 404);
  const headers = new Headers(asset.headers);
  if (contentType) headers.set('Content-Type', contentType);
  headers.set('Cache-Control', cacheControl);
  return new Response(c.req.method === 'HEAD' ? null : asset.body, { status: asset.status, headers });
}
