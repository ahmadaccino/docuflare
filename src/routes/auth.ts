import { Hono } from 'hono';
import type { AuthStatus } from '@shared/types';
import { createSession, destroySession, getSessionUser, hashPassword, verifyPassword } from '../auth';
import { fail, zodMessage, type AppBindings } from '../http';
import { nowIso, newId } from '../lib';
import { loginSchema, signupSchema } from '../schemas';
import {
  checkLoginRateLimit,
  clearLoginFailures,
  clientIpFromHeaders,
  recordLoginFailure,
} from '../rate-limit';

export const authRoutes = new Hono<AppBindings>();

authRoutes.get('/status', async (c) => {
  const [user, countRow] = await Promise.all([
    getSessionUser(c),
    c.env.DB.prepare('SELECT COUNT(*) AS count FROM users').first<{ count: number }>(),
  ]);
  const body: AuthStatus = { needsSetup: (countRow?.count ?? 0) === 0, user };
  return c.json(body);
});

authRoutes.post('/signup', async (c) => {
  const parsed = signupSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, 'validation_error', zodMessage(parsed.error));

  const countRow = await c.env.DB.prepare('SELECT COUNT(*) AS count FROM users').first<{ count: number }>();
  if ((countRow?.count ?? 0) > 0) {
    return fail(c, 403, 'signup_locked', 'Sign-up is locked. The owner account already exists — sign in instead.');
  }

  const { name, email, password } = parsed.data;
  const passwordHash = await hashPassword(password);
  const id = newId();
  const result = await c.env.DB.prepare(
    `INSERT INTO users (id, email, name, password_hash, created_at)
     SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)`,
  )
    .bind(id, email.toLowerCase(), name, passwordHash, nowIso())
    .run();
  if ((result.meta.changes ?? 0) !== 1) {
    return fail(c, 403, 'signup_locked', 'Sign-up is locked. The owner account already exists — sign in instead.');
  }
  await createSession(c, id);
  return c.json({ user: { id, email: email.toLowerCase(), name } }, 201);
});

authRoutes.post('/login', async (c) => {
  const parsed = loginSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, 'validation_error', zodMessage(parsed.error));

  const { email, password } = parsed.data;
  const ip = clientIpFromHeaders(c.req.raw.headers);
  const limit = await checkLoginRateLimit(c.env.DB, { ip, email });
  if (limit.limited) {
    c.header('Retry-After', String(limit.retryAfterSeconds));
    return fail(c, 429, 'rate_limited', 'Too many attempts. Try again later.');
  }
  const user = await c.env.DB.prepare('SELECT id, email, name, password_hash FROM users WHERE email = ?')
    .bind(email.toLowerCase())
    .first<{ id: string; email: string; name: string; password_hash: string }>();
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    await recordLoginFailure(c.env.DB, { ip, email });
    return fail(c, 401, 'invalid_credentials', 'Email or password is incorrect.');
  }
  await clearLoginFailures(c.env.DB, { ip, email });
  await createSession(c, user.id);
  return c.json({ user: { id: user.id, email: user.email, name: user.name } });
});

authRoutes.post('/logout', async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});

authRoutes.get('/me', async (c) => {
  const user = await getSessionUser(c);
  if (!user) return fail(c, 401, 'unauthorized', 'Sign in required');
  return c.json({ user });
});
