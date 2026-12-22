import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../middleware/errors.js';
import { logQuery } from '../services/querylog.js';
import { listMetrics, runMetric } from '../services/metrics.js';

export const metricsRouter = Router();
metricsRouter.use(requireAuth);

metricsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ metrics: await listMetrics(req.user!.role) });
  }),
);

/** POST /api/metrics/run — body: { metric, from?, to?, equals? } */
metricsRouter.post(
  '/run',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        metric: z.union([z.string().min(1), z.number().int().positive()]),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        equals: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
      })
      .parse(req.body);

    try {
      const result = await runMetric(body.metric, { from: body.from, to: body.to, equals: body.equals });
      await logQuery({ userId: req.user!.id, kind: 'metric', datasetId: null, question: result.sql, sql: result.sql, rowCount: result.rowCount, durationMs: result.durationMs, status: 'ok' });
      res.json(result);
    } catch (err) {
      await logQuery({
        userId: req.user!.id,
        kind: 'metric',
        datasetId: null,
        question: String(body.metric),
        sql: null,
        rowCount: null,
        durationMs: null,
        status: 'error',
        error: err instanceof Error ? err.message : 'unknown',
      });
      throw new HttpError(400, err instanceof Error ? err.message : 'Metric run failed');
    }
  }),
);

/** POST /api/metrics — create a configurable metric (analyst+). */
metricsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    if (req.user!.role === 'viewer') throw new HttpError(403, 'Viewers cannot create metrics');
    const body = z
      .object({
        dataset_id: z.number().int().positive(),
        name: z.string().min(1).max(120),
        description: z.string().max(500).optional(),
        agg: z.enum(['sum', 'avg', 'count', 'count_distinct', 'min', 'max']),
        column_name: z.string().min(1),
        group_by: z.string().min(1).optional(),
        format: z.enum(['number', 'currency', 'percent']).default('number'),
      })
      .parse(req.body);

    const cols = await pool.query(
      'SELECT name, data_type FROM dataset_columns WHERE dataset_id = $1',
      [body.dataset_id],
    );
    const known = new Map(cols.rows.map((r) => [r.name as string, r.data_type as string]));
    if (body.agg !== 'count' && !known.has(body.column_name)) {
      throw new HttpError(400, `Column "${body.column_name}" not found in dataset`);
    }
    if (['sum', 'avg', 'min', 'max'].includes(body.agg) && known.get(body.column_name) !== 'number') {
      throw new HttpError(400, `Aggregation "${body.agg}" requires a numeric column`);
    }
    if (body.group_by && body.group_by !== '__date__' && !known.has(body.group_by)) {
      throw new HttpError(400, `Group column "${body.group_by}" not found in dataset`);
    }

    const result = await pool.query(
      `INSERT INTO metrics (dataset_id, name, description, agg, column_name, group_by, format)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [body.dataset_id, body.name, body.description ?? null, body.agg, body.column_name, body.group_by ?? null, body.format],
    );
    res.status(201).json({ id: result.rows[0].id });
  }),
);