import type { MiddlewareHandler } from 'hono';
import { getSessionUser } from './auth';
import { verifyApiToken } from './api-tokens';
import { fail, type AppBindings } from './http';

/**
 * Accepts either the session cookie (web UI, existing JSON API) or a DocuSeal-compatible
 * `X-Auth-Token` header (REST API token generated from Settings → API).
 */
export const requireAuth: MiddlewareHandler<AppBindings> = async (c, next) => {
  const headerToken = c.req.header('x-auth-token');
  if (headerToken) {
    const user = await verifyApiToken(c.env, headerToken);
    if (!user) {
      return fail(c, 401, 'unauthorized', 'Invalid X-Auth-Token');
    }
    c.set('user', user);
    await next();
    return;
  }
  const user = await getSessionUser(c);
  if (!user) {
    return fail(c, 401, 'unauthorized', 'Sign in required');
  }
  c.set('user', user);
  await next();
};

export function isRestRequest(c: { req: { header: (name: string) => string | undefined } }): boolean {
  return Boolean(c.req.header('x-auth-token'));
}
