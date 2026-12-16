import pg from 'pg';

export class GameError extends Error {}

let pool;
export async function closePool() {
  await pool?.end();
  pool = undefined;
}

export async function transaction(fn) {
  if (!process.env.NETLIFY_DB_URL) throw new Error('Missing Netlify database connection');
  pool ??= new pg.Pool({
    connectionString: process.env.NETLIFY_DB_URL,
    max: 3, connectionTimeoutMillis: 5000, allowExitOnIdle: true
  }).on('error',error => console.error('Idle database connection lost',error.code));
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query("SET LOCAL lock_timeout = '4s'");
    const value = await fn(db);
    await db.query('COMMIT');
    return value;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
