import { readFileSync } from 'node:fs';
import pg from 'pg';

export function createPool(connectionString) {
  if (!connectionString) throw new Error('DATABASE_URL is not set (see .env.example)');
  return new pg.Pool({ connectionString, max: 10 });
}

export async function migrate(pool) {
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  await pool.query(sql);
}
