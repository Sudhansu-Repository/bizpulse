import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import mysql from 'mysql2/promise';
import * as XLSX from 'xlsx';
import { pool } from '../db/pool.js';
import type { PoolClient } from 'pg';

export const UPLOAD_DIR = join(process.cwd(), process.env.UPLOAD_DIR ?? 'uploads');
export const MAX_ROWS = 50_000;

export interface ColumnInfo {
  name: string;
  dataType: 'text' | 'number' | 'date' | 'boolean';
  isMetric: boolean;
  isDate: boolean;
}

export interface ParsedTable {
  columns: ColumnInfo[];
  rows: Record<string, unknown>[];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}([ T].*)?$/;

function inferColumn(name: string, values: unknown[]): ColumnInfo {
  const nonEmpty = values.filter((v) => v !== null && v !== undefined && v !== '');
  const sample = nonEmpty.slice(0, 200);
  const isNumber = sample.length > 0 && sample.every((v) => typeof v === 'number' || (!isNaN(Number(String(v).replace(/[,€$]/g, ''))) && String(v).trim() !== ''));
  const isBool = sample.length > 0 && sample.every((v) => ['true', 'false', 't', 'f', 'yes', 'no', '0', '1'].includes(String(v).toLowerCase()) && typeof v !== 'number');
  const isDate = sample.length > 0 && sample.every((v) => DATE_RE.test(String(v)) || v instanceof Date);
  const dataType: ColumnInfo['dataType'] = isDate ? 'date' : isBool ? 'boolean' : isNumber ? 'number' : 'text';
  return {
    name,
    dataType,
    isMetric: dataType === 'number',
    isDate: dataType === 'date',
  };
}

function normaliseValue(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number' && !isFinite(v)) return null;
  return v;
}

/** Parses an uploaded CSV/XLSX buffer into typed columns + row objects. */
export function parseFileBuffer(buffer: Buffer, filename: string): ParsedTable {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) throw new Error('The file contains no sheets');
  const sheet = wb.Sheets[sheetName];
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: null });
  if (raw.length === 0) throw new Error('The file has no data rows');
  if (raw.length > MAX_ROWS) throw new Error(`File exceeds the ${MAX_ROWS} row limit`);

  const names = Object.keys(raw[0]).map((n) => n.trim()).filter(Boolean);
  if (names.length === 0) throw new Error('The file has no usable columns');

  const columns = names.map((name) => inferColumn(name, raw.map((r) => r[name])));
  const rows = raw.slice(0, MAX_ROWS).map((r) => {
    const out: Record<string, unknown> = {};
    for (const name of names) out[name] = normaliseValue(r[name]);
    return out;
  });
  return { columns, rows };
}

/** Fetches a bounded page of rows from a read-only external database. */
export async function fetchConnectorRows(
  meta: { connector_type: 'postgres' | 'mysql'; host: string; port: number; database: string; user: string; password: string; table: string },
  limit = MAX_ROWS,
): Promise<ParsedTable> {
  // Table name is validated to an identifier so it can be safely interpolated.
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(meta.table)) throw new Error('Invalid table name');
  const sql =
    meta.connector_type === 'mysql'
      ? `SELECT * FROM \`${meta.table}\` LIMIT ${Math.min(limit, MAX_ROWS)}`
      : `SELECT * FROM "${meta.table}" LIMIT ${Math.min(limit, MAX_ROWS)}`;

  let conn: mysql.Connection | PostgresClient;
  if (meta.connector_type === 'mysql') {
    conn = await mysql.createConnection({
      host: meta.host,
      port: meta.port || 3306,
      user: meta.user,
      password: meta.password,
      database: meta.database,
      multipleStatements: false,
    });
  } else {
    // Lazy import so the postgres connector is only loaded when used.
    const { Client } = await import('pg');
    const pgClient = new Client({
      host: meta.host,
      port: meta.port || 5432,
      user: meta.user,
      password: meta.password,
      database: meta.database,
      ssl: false,
    });
    await pgClient.connect();
    conn = pgClient as unknown as PostgresClient;
  }
  try {
    const fetched: Record<string, unknown>[] =
      meta.connector_type === 'mysql'
        ? ((await (conn as mysql.Connection).query(sql))[0] as Record<string, unknown>[])
        : (await (conn as PostgresClient).query(sql)).rows as Record<string, unknown>[];
    if (!fetched || fetched.length === 0) throw new Error('Connector query returned no rows');
    const names = Object.keys(fetched[0]);
    const columns = names.map((name) => inferColumn(name, fetched.map((r) => r[name])));
    const rows = fetched.map((r) => {
      const out: Record<string, unknown> = {};
      for (const name of names) out[name] = normaliseValue(r[name]);
      return out;
    });
    return { columns, rows };
  } finally {
    if (meta.connector_type === 'mysql') await (conn as mysql.Connection).end();
    else await (conn as PostgresClient).end();
  }
}

type PostgresClient = { connect(): Promise<void>; query(text: string): Promise<{ rows: unknown[] }>; end(): Promise<void> };

/** Replaces the stored rows + column metadata of a dataset (used by upload, sync, jobs). */
export async function replaceDatasetContents(
  client: PoolClient,
  datasetId: number,
  table: ParsedTable,
  dateColumn?: string | null,
): Promise<{ rowCount: number; freshnessAt: string | null }> {
  await client.query('DELETE FROM dataset_columns WHERE dataset_id = $1', [datasetId]);
  await client.query('DELETE FROM dataset_rows WHERE dataset_id = $1', [datasetId]);

  for (let i = 0; i < table.columns.length; i++) {
    const c = table.columns[i];
    await client.query(
      `INSERT INTO dataset_columns (dataset_id, name, data_type, is_metric, is_date, position)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [datasetId, c.name, c.dataType, c.isMetric, c.isDate, i],
    );
  }

  const CHUNK = 300;
  for (let i = 0; i < table.rows.length; i += CHUNK) {
    const chunk = table.rows.slice(i, i + CHUNK);
    const placeholders = chunk.map((_, j) => `($1, ${i + j + 1}, $${j + 2})`);
    const values = [datasetId, ...chunk.map((r) => JSON.stringify(r))];
    await client.query(
      `INSERT INTO dataset_rows (dataset_id, row_no, data) VALUES ${placeholders.join(',')}`,
      values,
    );
  }

  // Freshness = newest date in the chosen date column (or import time).
  let freshnessAt: string | null = null;
  if (dateColumn && table.columns.some((c) => c.name === dateColumn && c.isDate)) {
    const maxRes = await client.query(
      `SELECT max((data->>$1)) AS max_date FROM dataset_rows WHERE dataset_id = $2`,
      [dateColumn, datasetId],
    );
    const maxDate = maxRes.rows[0]?.max_date;
    if (maxDate) freshnessAt = new Date(String(maxDate)).toISOString();
  }
  if (!freshnessAt) freshnessAt = new Date().toISOString();
  await client.query(`UPDATE datasets SET freshness_at = $2, status = 'ready' WHERE id = $1`, [datasetId, freshnessAt]);

  return { rowCount: table.rows.length, freshnessAt };
}

/** Stores an uploaded file on disk under server/uploads/. */
export function storeUploadFile(buffer: Buffer, originalName: string, datasetId: number): string {
  mkdirSync(UPLOAD_DIR, { recursive: true });
  const safeExt = originalName.toLowerCase().endsWith('.xlsx') ? '.xlsx' : '.csv';
  const path = join(UPLOAD_DIR, `dataset-${datasetId}${safeExt}`);
  writeFileSync(path, buffer);
  return path;
}

/** Marks datasets whose newest date is older than `olderThanDays` as stale. */
export async function refreshStaleness(olderThanDays = 3): Promise<number> {
  const res = await pool.query(
    `UPDATE datasets
     SET status = CASE WHEN freshness_at < now() - ($1 || ' days')::interval THEN 'stale' ELSE 'ready' END
     WHERE source_type = 'file' OR source_type = 'connector'
     RETURNING id`,
    [String(olderThanDays)],
  );
  return res.rowCount ?? 0;
}