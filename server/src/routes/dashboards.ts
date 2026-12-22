import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../middleware/errors.js';

export const dashboardsRouter = Router();
dashboardsRouter.use(requireAuth);

/** Dashboards visible to the caller's role, with their widgets. */
dashboardsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const role = req.user!.role;
    const result = await pool.query(
      `SELECT DISTINCT d.id, d.name, d.description, d.category, d.created_at
       FROM dashboards d
       LEFT JOIN dashboard_roles dr ON dr.dashboard_id = d.id
       WHERE dr.role = $1 OR $2 = 'admin'
       ORDER BY d.category NULLS LAST, d.name`,
      [role, role],
    );
    res.json({ dashboards: result.rows });
  }),
);

dashboardsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const role = req.user!.role;
    const access = await pool.query(
      `SELECT 1 FROM dashboard_roles WHERE dashboard_id = $1 AND role = $2`,
      [id, role],
    );
    if (access.rowCount === 0 && role !== 'admin') throw new HttpError(403, 'No access to this dashboard');

    const dbRes = await pool.query('SELECT * FROM dashboards WHERE id = $1', [id]);
    if (!dbRes.rows[0]) throw new HttpError(404, 'Dashboard not found');

    const widgets = await pool.query(
      `SELECT w.id, w.title, w.kind, w.chart, w.width, w.height, w.nlq_question,
              w.metric_id, m.name AS metric_name, m.agg, m.format, m.group_by,
              w.dataset_id, d.name AS dataset_name
       FROM dashboard_widgets dw
       JOIN widgets w ON w.id = dw.widget_id
       LEFT JOIN metrics m ON m.id = w.metric_id
       LEFT JOIN datasets d ON d.id = w.dataset_id
       WHERE dw.dashboard_id = $1
       ORDER BY dw.position`,
      [id],
    );
    res.json({ dashboard: dbRes.rows[0], widgets: widgets.rows });
  }),
);

const widgetSchema = z.object({
  title: z.string().min(1).max(120),
  kind: z.enum(['kpi', 'trend', 'breakdown', 'table', 'nlq']),
  metric_id: z.number().int().positive().optional(),
  nlq_question: z.string().max(300).optional(),
  dataset_id: z.number().int().positive().optional(),
  chart: z.enum(['line', 'bar', 'area', 'pie']).optional(),
  width: z.number().int().min(1).max(12).default(4),
  height: z.number().int().min(1).max(6).default(2),
});

/** Adds a reusable widget to a dashboard (analyst+). */
dashboardsRouter.post(
  '/:id/widgets',
  requireRole('admin', 'analyst'),
  asyncHandler(async (req, res) => {
    const dashboardId = Number(req.params.id);
    const body = widgetSchema.parse(req.body);
    const access = await pool.query('SELECT 1 FROM dashboards WHERE id = $1', [dashboardId]);
    if (!access.rows[0]) throw new HttpError(404, 'Dashboard not found');

    const wRes = await pool.query(
      `INSERT INTO widgets (title, kind, metric_id, nlq_question, dataset_id, chart, width, height, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [
        body.title,
        body.kind,
        body.metric_id ?? null,
        body.nlq_question ?? null,
        body.dataset_id ?? null,
        body.chart ?? null,
        body.width,
        body.height,
        req.user!.id,
      ],
    );
    const posRes = await pool.query(
      'SELECT coalesce(max(position), -1) + 1 AS p FROM dashboard_widgets WHERE dashboard_id = $1',
      [dashboardId],
    );
    await pool.query(
      'INSERT INTO dashboard_widgets (dashboard_id, widget_id, position) VALUES ($1, $2, $3)',
      [dashboardId, wRes.rows[0].id, posRes.rows[0].p],
    );
    res.status(201).json({ widgetId: wRes.rows[0].id });
  }),
);

/** Removes a widget from a dashboard (analyst+). */
dashboardsRouter.delete(
  '/:id/widgets/:widgetId',
  requireRole('admin', 'analyst'),
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      'DELETE FROM dashboard_widgets WHERE dashboard_id = $1 AND widget_id = $2 RETURNING widget_id',
      [Number(req.params.id), Number(req.params.widgetId)],
    );
    if (result.rowCount === 0) throw new HttpError(404, 'Widget not on this dashboard');
    res.json({ removed: result.rows[0].widget_id });
  }),
);