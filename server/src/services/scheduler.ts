import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import cron, { type ScheduledTask } from 'node-cron';
import { pool } from '../db/pool.js';
import { fetchConnectorRows, refreshStaleness, replaceDatasetContents } from './datasets.js';
import { renderPdf } from './pdf.js';
import { runMetric } from './metrics.js';

export const OUTBOX_DIR = join(process.cwd(), process.env.OUTBOX_DIR ?? 'outbox');

let tasks: ScheduledTask[] = [];

/** Loads enabled jobs from the DB and (re)schedules them. */
export async function loadJobs(): Promise<void> {
  for (const t of tasks) t.stop();
  tasks = [];
  const { rows } = await pool.query('SELECT * FROM jobs WHERE enabled = true');
  for (const job of rows) {
    if (!cron.validate(job.cron)) {
      console.warn(`Job ${job.id} "${job.name}" has invalid cron "${job.cron}" — skipped`);
      continue;
    }
    const task = cron.schedule(job.cron, () => {
      runJob(job.id).catch((err) => console.error(`Job ${job.id} failed:`, err.message));
    });
    tasks.push(task);
  }
  console.log(`Scheduler: ${tasks.length} job(s) active`);
}

export async function runJob(jobId: number): Promise<{ ok: boolean; message: string }> {
  const { rows } = await pool.query('SELECT * FROM jobs WHERE id = $1', [jobId]);
  const job = rows[0];
  if (!job) return { ok: false, message: 'Job not found' };

  try {
    let message: string;
    if (job.kind === 'import') {
      message = await runImportJob(job);
    } else {
      message = await runEmailReportJob(job);
    }
    await pool.query(`UPDATE jobs SET last_run_at = now(), last_status = 'ok', last_message = $2 WHERE id = $1`, [
      jobId,
      message,
    ]);
    return { ok: true, message };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown error';
    await pool.query(`UPDATE jobs SET last_run_at = now(), last_status = 'error', last_message = $2 WHERE id = $1`, [
      jobId,
      message,
    ]);
    return { ok: false, message };
  }
}

async function runImportJob(job: { id: number; dataset_id: number | null }): Promise<string> {
  if (!job.dataset_id) throw new Error('Import job has no dataset');
  const dsRes = await pool.query('SELECT * FROM datasets WHERE id = $1', [job.dataset_id]);
  const dataset = dsRes.rows[0];
  if (!dataset) throw new Error('Dataset no longer exists');

  if (dataset.source_type === 'connector') {
    const meta = { ...dataset.connector_meta, password: process.env.CONNECTOR_PASSWORD ?? '' };
    if (!meta.password) throw new Error('Connector password not available (set CONNECTOR_PASSWORD for syncs)');
    const table = await fetchConnectorRows(meta);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rowCount } = await replaceDatasetContents(client, dataset.id, table, dataset.date_column);
      await client.query('COMMIT');
      return `Synced ${rowCount} rows from ${meta.connector_type} ${meta.host}/${meta.database}`;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  // File datasets: refresh the staleness flag only (content changes come via re-upload).
  await refreshStaleness();
  return `Checked freshness for ${dataset.name}`;
}

async function runEmailReportJob(job: { id: number; name: string; dashboard_id: number | null; recipients: string[] | null; format: string | null }): Promise<string> {
  const recipients = job.recipients ?? [];
  if (recipients.length === 0) throw new Error('No recipients configured');

  let dashboardName = 'BizPulse summary';
  let body = 'Scheduled BizPulse report.';
  if (job.dashboard_id) {
    const dbRes = await pool.query('SELECT name, description FROM dashboards WHERE id = $1', [job.dashboard_id]);
    if (dbRes.rows[0]) {
      dashboardName = dbRes.rows[0].name;
      body = dbRes.rows[0].description ?? body;
    }
    // Include the dashboard's KPI values in the report body.
    const widgets = await pool.query(
      `SELECT w.title, m.name AS metric, m.agg, m.column_name, m.format
       FROM dashboard_widgets dw JOIN widgets w ON w.id = dw.widget_id
       LEFT JOIN metrics m ON m.id = w.metric_id
       WHERE dw.dashboard_id = $1 ORDER BY dw.position`,
      [job.dashboard_id],
    );
    const lines: string[] = [];
    for (const row of widgets.rows) {
      if (!row.metric) continue;
      try {
        const result = await runMetric(row.metric, {});
        lines.push(`${row.title}: ${result.value}`);
      } catch {
        lines.push(`${row.title}: (unavailable)`);
      }
    }
    body += '\n\n' + lines.join('\n');
  }

  mkdirSync(OUTBOX_DIR, { recursive: true });
  const fileName = `report-job-${job.id}-${Date.now()}.${job.format === 'csv' ? 'csv' : 'pdf'}`;
  if (job.format === 'csv') {
    writeFileSync(join(OUTBOX_DIR, fileName), body);
  } else {
    writeFileSync(join(OUTBOX_DIR, fileName), renderPdf([dashboardName, body]));
  }

  for (const to of recipients) {
    await pool.query(
      `INSERT INTO report_emails (job_id, to_address, subject, body, attachment) VALUES ($1, $2, $3, $4, $5)`,
      [job.id, to, `[BizPulse] ${dashboardName}`, body, fileName],
    );
  }
  return `Delivered "${dashboardName}" report to ${recipients.length} recipient(s) via local outbox`;
}