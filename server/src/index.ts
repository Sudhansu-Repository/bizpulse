import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { authRouter } from './routes/auth.js';
import { datasetsRouter } from './routes/datasets.js';
import { metricsRouter } from './routes/metrics.js';
import { dashboardsRouter } from './routes/dashboards.js';
import { nlqRouter } from './routes/nlq.js';
import { exportsRouter } from './routes/exports.js';
import { jobsRouter } from './routes/jobs.js';
import { logsRouter } from './routes/logs.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { loadJobs } from './services/scheduler.js';
import { refreshStaleness } from './services/datasets.js';

const app = express();
const PORT = Number(process.env.PORT ?? 4000);

app.use(helmet());
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use('/api', rateLimit({ windowMs: 60_000, limit: 240 }));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'bizpulse-api', time: new Date().toISOString() });
});

app.use('/api/auth', authRouter);
app.use('/api/datasets', datasetsRouter);
app.use('/api/metrics', metricsRouter);
app.use('/api/dashboards', dashboardsRouter);
app.use('/api/nlq', nlqRouter);
app.use('/api/exports', exportsRouter);
app.use('/api/jobs', jobsRouter);
app.use('/api/logs', logsRouter);

app.use('/api', notFound);
app.use(errorHandler);

app.listen(PORT, async () => {
  console.log(`BizPulse API listening on http://localhost:${PORT}`);
  try {
    await loadJobs();
    await refreshStaleness();
  } catch (err) {
    console.error('Startup task failed (is the database up?):', err instanceof Error ? err.message : err);
  }
});