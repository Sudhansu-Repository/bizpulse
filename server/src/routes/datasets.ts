import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../middleware/errors.js';
import {
  fetchConnectorRows,
  parseFileBuffer,
  replaceDatasetContents,
  storeUploadFile,
} from '../services/datasets.js';

export const datasetsRouter = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
});

datasetsRouter.use(requireAuth);

/** Datasets visible to the caller's role (admins see all). */
datasetsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const role = req.user!.role;
    const result = await pool.query(
      `SELECT d.id, d.name, d.description, d.source_type, d.file_format, d.connector_type,
              d.date_column, d.freshness_at, d.status, d.created_at,
              (SELECT count(*) FROM dataset_rows r WHERE r.dataset_id = d.id)::int AS row_count,
              (SELECT count(*) FROM dataset_columns c WHERE c.dataset_id = d.id)::int AS column_count
       FROM datasets d
       WHERE d.id IN (SELECT dataset_id FROM dataset_roles WHERE role = $1)
          OR $2 = 'admin'
       ORDER BY d.name`,
      [role, role],
    );
    res.json({ datasets: result.rows });
  }),
);

datasetsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const result = await pool.query(
      `SELECT d.*, (SELECT count(*) FROM dataset_rows r WHERE r.dataset_id = d.id)::int AS row_count
       FROM datasets d WHERE d.id = $1`,
      [id],
    );
    const dataset = result.rows[0];
    if (!dataset) throw new HttpError(404, 'Dataset not found');
    const cols = await pool.query(
      'SELECT name, data_type, is_metric, is_date FROM dataset_columns WHERE dataset_id = $1 ORDER BY position',
      [id],
    );
    const sample = await pool.query(
      'SELECT data FROM dataset_rows WHERE dataset_id = $1 ORDER BY row_no LIMIT 20',
      [id],
    );
    res.json({ dataset, columns: cols.rows, sample: sample.rows.map((r: { data: Record<string, unknown> }) => r.data) });
  }),
);

const createConnectorSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  connector_type: z.enum(['postgres', 'mysql']),
  host: z.string().min(1),
  port: z.coerce.number().int().positive().max(65535),
  database: z.string().min(1),
  user: z.string().min(1),
  password: z.string().min(1),
  table: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Only plain table names are allowed'),
  date_column: z.string().optional(),
});

/** Creates a read-only connector dataset by syncing one bounded fetch from the source. */
datasetsRouter.post(
  '/connectors',
  requireRole('admin', 'analyst'),
  asyncHandler(async (req, res) => {
    const parsed = createConnectorSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0].message);
    const body = parsed.data;

    let table;
    try {
      table = await fetchConnectorRows(body);
    } catch (err) {
      throw new HttpError(400, `Connector test failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const dsRes = await client.query(
        `INSERT INTO datasets (name, description, source_type, connector_type, connector_meta, date_column, created_by)
         VALUES ($1, $2, 'connector', $3, $4, $5, $6) RETURNING id`,
        [
          body.name,
          body.description ?? null,
          body.connector_type,
          // Password is deliberately NOT persisted; re-enter it for each sync.
          JSON.stringify({
            connector_type: body.connector_type,
            host: body.host,
            port: body.port,
            database: body.database,
            user: body.user,
            table: body.table,
          }),
          body.date_column ?? null,
          req.user!.id,
        ],
      );
      const datasetId: number = dsRes.rows[0].id;
      const { rowCount } = await replaceDatasetContents(client, datasetId, table, body.date_column ?? null);
      for (const role of ['admin', 'analyst', 'viewer']) {
        await client.query('INSERT INTO dataset_roles (dataset_id, role) VALUES ($1, $2)', [datasetId, role]);
      }
      await client.query('COMMIT');
      res.status(201).json({ id: datasetId, rowCount });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }),
);

/** Uploads a CSV/XLSX file as a new dataset. */
datasetsRouter.post(
  '/upload',
  requireRole('admin', 'analyst'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new HttpError(400, 'No file uploaded (field name: file)');
    const name = (req.body?.name as string)?.trim() || req.file.originalname.replace(/\.(csv|xlsx|xls)$/i, '');
    if (!name) throw new HttpError(400, 'Dataset name is required');
    const dateColumn = (req.body?.date_column as string)?.trim() || null;

    let table;
    try {
      table = parseFileBuffer(req.file.buffer, req.file.originalname);
    } catch (err) {
      throw new HttpError(400, `Could not parse file: ${err instanceof Error ? err.message : 'unknown error'}`);
    }
    if (dateColumn && !table.columns.some((c) => c.name === dateColumn)) {
      throw new HttpError(400, `Date column "${dateColumn}" not found in the file`);
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const dsRes = await client.query(
        `INSERT INTO datasets (name, description, source_type, file_format, date_column, created_by)
         VALUES ($1, $2, 'file', $3, $4, $5) RETURNING id`,
        [name, null, req.file.originalname.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx', dateColumn, req.user!.id],
      );
      const datasetId: number = dsRes.rows[0].id;
      const storedPath = storeUploadFile(req.file.buffer, req.file.originalname, datasetId);
      await client.query('UPDATE datasets SET stored_path = $2 WHERE id = $1', [datasetId, storedPath]);
      const { rowCount, freshnessAt } = await replaceDatasetContents(client, datasetId, table, dateColumn);
      for (const role of ['admin', 'analyst', 'viewer']) {
        await client.query('INSERT INTO dataset_roles (dataset_id, role) VALUES ($1, $2)', [datasetId, role]);
      }
      await client.query('COMMIT');
      res.status(201).json({ id: datasetId, rowCount, freshnessAt });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }),
);

/** Deletes a dataset (admin only). */
datasetsRouter.delete(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const result = await pool.query('DELETE FROM datasets WHERE id = $1 RETURNING id', [Number(req.params.id)]);
    if (result.rowCount === 0) throw new HttpError(404, 'Dataset not found');
    res.json({ deleted: result.rows[0].id });
  }),
);