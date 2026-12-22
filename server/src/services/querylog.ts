import { pool } from '../db/pool.js';

export interface QueryLogEntry {
  userId: number | null;
  kind: 'metric' | 'nlq' | 'export';
  question?: string | null;
  sql?: string | null;
  datasetId?: number | null;
  rowCount?: number | null;
  durationMs?: number | null;
  status: 'ok' | 'error';
  error?: string | null;
}

export async function logQuery(entry: QueryLogEntry): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO query_logs (user_id, kind, question, sql, dataset_id, row_count, duration_ms, status, error)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        entry.userId,
        entry.kind,
        entry.question ?? null,
        entry.sql ?? null,
        entry.datasetId ?? null,
        entry.rowCount ?? null,
        entry.durationMs ?? null,
        entry.status,
        entry.error ?? null,
      ],
    );
  } catch (err) {
    // Logging must never break the request.
    console.error('query_logs insert failed:', err instanceof Error ? err.message : err);
  }
}