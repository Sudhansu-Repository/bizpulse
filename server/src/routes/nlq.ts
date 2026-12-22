import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, HttpError } from '../middleware/errors.js';
import { answerQuestion } from '../services/nlq.js';
import { logQuery } from '../services/querylog.js';

export const nlqRouter = Router();
nlqRouter.use(requireAuth);

/** POST /api/nlq/ask — body: { question } → constrained read-only query + answer. */
nlqRouter.post(
  '/ask',
  asyncHandler(async (req, res) => {
    const body = z.object({ question: z.string().min(1) }).parse(req.body);
    try {
      const answer = await answerQuestion(body.question, req.user!.role);
      await logQuery({
        userId: req.user!.id,
        kind: 'nlq',
        question: body.question,
        sql: answer.sql,
        datasetId: null,
        rowCount: answer.rowCount,
        durationMs: answer.durationMs,
        status: 'ok',
      });
      res.json(answer);
    } catch (err) {
      await logQuery({
        userId: req.user!.id,
        kind: 'nlq',
        question: body.question,
        sql: null,
        rowCount: null,
        durationMs: null,
        status: 'error',
        error: err instanceof Error ? err.message : 'unknown',
      });
      throw new HttpError(400, err instanceof Error ? err.message : 'Could not answer the question');
    }
  }),
);