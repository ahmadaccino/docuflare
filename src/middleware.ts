import type { MiddlewareHandler } from 'hono';
import { getSessionUser } from './auth';
import { fail, type AppBindings } from './http';

export const requireAuth: MiddlewareHandler<AppBindings> = async (c, next) => {
  const user = await getSessionUser(c);
  if (!user) {
    return fail(c, 401, 'unauthorized', 'Sign in required');
  }
  c.set('user', user);
  await next();
};
