import type { Env } from './env';
import { newId, nowIso, randomToken, sha256Hex } from './lib';
import type { AuthUser } from '@shared/types';

export interface ApiTokenRow {
  id: string;
  user_id: string;
  token_hash: string;
  prefix: string;
  created_at: string;
  last_used_at: string | null;
}

/** Creates a new DocuSeal-compatible REST API token. Only its SHA-256 hash and prefix are stored. */
export async function createApiToken(
  env: Env,
  userId: string,
): Promise<{ token: string; prefix: string; id: string }> {
  const token = `ds_${randomToken(32)}`;
  const prefix = token.slice(0, 10);
  const id = newId();
  const tokenHash = await sha256Hex(token);
  await env.DB.prepare('DELETE FROM api_tokens WHERE user_id = ?').bind(userId).run();
  await env.DB.prepare(
    'INSERT INTO api_tokens (id, user_id, token_hash, prefix, created_at) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(id, userId, tokenHash, prefix, nowIso())
    .run();
  return { token, prefix, id };
}

export async function getApiTokenRow(env: Env, userId: string): Promise<ApiTokenRow | null> {
  return env.DB.prepare('SELECT * FROM api_tokens WHERE user_id = ?').bind(userId).first<ApiTokenRow>();
}

/** Resolves an X-Auth-Token header value to an active user, or null when invalid. */
export async function verifyApiToken(env: Env, token: string): Promise<AuthUser | null> {
  if (!token || token.length < 20 || token.length > 200) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT t.id AS token_id, u.id AS id, u.email AS email, u.name AS name
       FROM api_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ?`,
  )
    .bind(tokenHash)
    .first<{ token_id: string; id: string; email: string; name: string }>();
  if (!row) return null;
  await env.DB.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?')
    .bind(nowIso(), row.token_id)
    .run();
  return { id: row.id, email: row.email, name: row.name };
}

export function maskApiToken(prefix: string): string {
  return `${prefix}${'*'.repeat(24)}`;
}
