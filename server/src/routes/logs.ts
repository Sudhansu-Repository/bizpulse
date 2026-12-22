import { Router } from 'express';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errors.js';

export const logsRouter = Router();
logsRouter.use(requireAuth);

/** Query logs (audit trail). Admins see all; others see their own. */
logsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const isAdmin = req.user!.role === 'admin';
    const result = await pool.query(
      `SELECT q.id, q.kind, q.question, q.sql, q.row_count, q.duration_ms, q.status, q.error, q.created_at,
              u.name AS user_name, u.role AS user_role, d.name AS dataset_name
       FROM query_logs q
       LEFT JOIN users u ON u.id = q.user_id
       LEFT JOIN datasets d ON d.id = q.dataset_id
       ${isAdmin ? '' : 'WHERE q.user_id = $1'}
       ORDER BY q.created_at DESC
       LIMIT 100`,
      isAdmin ? [] : [req.user!.id],
    );
    res.json({ logs: result.rows });
  }),
);