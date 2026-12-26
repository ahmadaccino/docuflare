import { readFileSync, readdirSync } from 'node:fs';
import type { Env } from '../src/env';

/** In-memory D1 (real SQLite, real migrations) and R2 stand-ins for route-level tests. */
export function makeEnv(): Env {
  // Loaded at runtime because Vite does not recognise node:sqlite as a builtin.
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(dir).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));

  const statement = (sql: string, args: Array<string | number | null> = []) => ({
    bind: (...next: Array<string | number | null>) => statement(sql, next),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });

  const objects = new Map<string, Uint8Array>();
  const read = async (key: string) => {
    const bytes = objects.get(key);
    return bytes ? { size: bytes.byteLength, arrayBuffer: async () => bytes.slice().buffer } : null;
  };
  const DOCS = {
    put: async (key: string, bytes: Uint8Array) => void objects.set(key, bytes),
    get: read,
    head: read,
    delete: async (key: string) => void objects.delete(key),
  };
  return { DB: { prepare: (sql: string) => statement(sql) }, DOCS } as unknown as Env;
}
