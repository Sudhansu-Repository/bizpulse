import pg from 'pg';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL ?? 'postgresql://bizpulse:bizpulse@localhost:5432/bizpulse',
  max: 10,
});

pool.on('error', (err: Error) => {
  console.error('Unexpected Postgres pool error:', err.message);
});

/** Read-only query helper used by the metrics engine and NLQ. */
export async function readOnlyQuery<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const res = await client.query(sql, params);
    await client.query('COMMIT');
    return res.rows as T[];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}