import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../middleware/errors.js';
import { loadJobs, runJob } from '../services/scheduler.js';

export const jobsRouter = Router();
jobsRouter.use(requireAuth);

jobsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const result = await pool.query(
      `SELECT j.*, d.name AS dataset_name, db.name AS dashboard_name
       FROM jobs j
       LEFT JOIN datasets d ON d.id = j.dataset_id
       LEFT JOIN dashboards db ON db.id = j.dashboard_id
       ORDER BY j.created_at`,
    );
    res.json({ jobs: result.rows });
  }),
);

const jobSchema = z.object({
  name: z.string().min(1).max(120),
  kind: z.enum(['import', 'email_report']),
  cron: z.string().min(5),
  dataset_id: z.number().int().positive().optional(),
  dashboard_id: z.number().int().positive().optional(),
  recipients: z.array(z.string().email()).max(10).optional(),
  format: z.enum(['pdf', 'csv']).optional(),
  enabled: z.boolean().default(true),
});

/** Creates a scheduled job (admin only) and reschedules the cron set. */
jobsRouter.post(
  '/',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const body = jobSchema.parse(req.body);
    if (body.kind === 'email_report' && (!body.recipients || body.recipients.length === 0)) {
      throw new HttpError(400, 'Email report jobs need at least one recipient');
    }
    const result = await pool.query(
      `INSERT INTO jobs (name, kind, cron, dataset_id, dashboard_id, recipients, format, enabled, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [
        body.name,
        body.kind,
        body.cron,
        body.dataset_id ?? null,
        body.dashboard_id ?? null,
        body.recipients ?? null,
        body.format ?? null,
        body.enabled,
        req.user!.id,
      ],
    );
    await loadJobs();
    res.status(201).json({ id: result.rows[0].id });
  }),
);

/** Runs a job immediately (admin only) — handy for demos and tests. */
jobsRouter.post(
  '/:id/run',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const result = await runJob(Number(req.params.id));
    res.status(result.ok ? 200 : 400).json(result);
  }),
);

/** Toggles or deletes a job (admin only). */
jobsRouter.patch(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const body = z.object({ enabled: z.boolean() }).parse(req.body);
    const result = await pool.query('UPDATE jobs SET enabled = $2 WHERE id = $1 RETURNING id', [
      Number(req.params.id),
      body.enabled,
    ]);
    if (result.rowCount === 0) throw new HttpError(404, 'Job not found');
    await loadJobs();
    res.json({ id: result.rows[0].id, enabled: body.enabled });
  }),
);

jobsRouter.delete(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const result = await pool.query('DELETE FROM jobs WHERE id = $1 RETURNING id', [Number(req.params.id)]);
    if (result.rowCount === 0) throw new HttpError(404, 'Job not found');
    await loadJobs();
    res.json({ deleted: result.rows[0].id });
  }),
);

/** Delivered report emails from the local outbox (any signed-in user). */
jobsRouter.get(
  '/emails',
  asyncHandler(async (_req, res) => {
    const result = await pool.query(
      `SELECT e.id, e.to_address, e.subject, e.body, e.attachment, e.sent_at, j.name AS job_name
       FROM report_emails e LEFT JOIN jobs j ON j.id = e.job_id
       ORDER BY e.sent_at DESC LIMIT 50`,
    );
    res.json({ emails: result.rows });
  }),
);