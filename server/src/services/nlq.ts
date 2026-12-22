import { pool, readOnlyQuery } from '../db/pool.js';
import type { MetricResult } from './metrics.js';

/**
 * Natural-language question engine (local, deterministic — no external AI API).
 *
 * A question is translated into ONE constrained, read-only SQL statement:
 *  - the dataset is chosen by name matching or explicitly;
 *  - the metric is matched against configured metrics (keywords + aggregates);
 *  - dimensions come from the dataset's declared group_by columns;
 *  - time windows ("last 30 days", "this month") map to date-range filters;
 *  - everything else is rejected with a helpful error. No free-form SQL is ever built.
 */

export interface NlqAnswer extends MetricResult {
  question: string;
  interpretation: string;
  columns: string[];
}

interface DatasetMeta {
  id: number;
  name: string;
  date_column: string | null;
  columns: { name: string; type: string }[];
}

const AGG_KEYWORDS: Array<{ re: RegExp; agg: string }> = [
  { re: /\b(total|sum|overall)\b/i, agg: 'sum' },
  { re: /\b(average|avg|mean)\b/i, agg: 'avg' },
  { re: /\b(how many|count|number of)\b/i, agg: 'count' },
  { re: /\b(unique|distinct)\b/i, agg: 'count_distinct' },
  { re: /\b(max|highest|largest|peak)\b/i, agg: 'max' },
  { re: /\b(min|lowest|smallest)\b/i, agg: 'min' },
];

const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function extractDateRange(q: string): { from?: string; to?: string } {
  const today = new Date();
  let m = q.match(/\b(?:past|last)\s+(\d+)\s+days?\b/i);
  if (m) {
    const from = new Date(today);
    from.setDate(from.getDate() - Number(m[1]));
    return { from: isoDate(from), to: isoDate(today) };
  }
  m = q.match(/\b(?:past|last)\s+(\d+)\s+weeks?\b/i);
  if (m) {
    const from = new Date(today);
    from.setDate(from.getDate() - Number(m[1]) * 7);
    return { from: isoDate(from), to: isoDate(today) };
  }
  if (/\btoday\b/i.test(q)) return { from: isoDate(today), to: isoDate(today) };
  if (/\byesterday\b/i.test(q)) {
    const y = new Date(today);
    y.setDate(y.getDate() - 1);
    return { from: isoDate(y), to: isoDate(y) };
  }
  m = q.match(/\bthis month\b/i);
  if (m) {
    const from = new Date(today.getFullYear(), today.getMonth(), 1);
    return { from: isoDate(from), to: isoDate(today) };
  }
  m = q.match(/\blast month\b/i);
  if (m) {
    const from = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const to = new Date(today.getFullYear(), today.getMonth(), 0);
    return { from: isoDate(from), to: isoDate(to) };
  }
  const monthIdx = MONTHS.findIndex((mo) => q.toLowerCase().includes(mo));
  if (monthIdx >= 0) {
    const from = new Date(today.getFullYear(), monthIdx, 1);
    const to = new Date(today.getFullYear(), monthIdx + 1, 0);
    return { from: isoDate(from), to: isoDate(to <= today ? to : today) };
  }
  return {};
}

function extractFilters(q: string, dataset: DatasetMeta): Record<string, string[]> {
  const filters: Record<string, string[]> = {};
  const textCols = dataset.columns.filter((c) => c.type === 'text');
  for (const col of textCols) {
    // "<colname> is/are/= X" or "where <colname> = X"
    const re = new RegExp(`\\b${col.name}\\s*(?:is|are|=)\\s*([A-Za-z][A-Za-z0-9 _-]*)`, 'i');
    const match = q.match(re);
    if (match) filters[`${col.name}:explicit`] = [match[1].trim()];
  }
  // Dimension-style mentions: "by region", "per channel", "for East", "in Electronics".
  const dimWords = q.match(/\b(?:by|per|for|in)\s+([A-Z][A-Za-z0-9_-]*)/g) ?? [];
  for (const phrase of dimWords) {
    const value = phrase.split(/\s+/)[1];
    if (!value) continue;
    for (const col of textCols) {
      filters[`${col.name}:${value.toLowerCase()}`] = [value];
    }
  }
  return filters;
}

/** Confirms candidate filter values against real data; keeps only ones that exist. */
async function resolveFilters(
  dataset: DatasetMeta,
  candidates: Record<string, string[]>,
): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const [key, values] of Object.entries(candidates)) {
    const [col] = key.split(':');
    for (const value of values) {
      const res = await readOnlyQuery(
        `SELECT 1 FROM dataset_rows WHERE dataset_id = $1 AND data->>$2 = $3 LIMIT 1`,
        [dataset.id, col, value],
      );
      if (res.length > 0) (out[col] ??= []).push(value);
    }
  }
  return out;
}

async function loadDatasets(): Promise<DatasetMeta[]> {
  const res = await pool.query(
    `SELECT d.id, d.name, d.date_column,
            (SELECT json_agg(json_build_object('name', c.name, 'type', c.data_type))
             FROM dataset_columns c WHERE c.dataset_id = d.id) AS columns
     FROM datasets d ORDER BY d.name`,
  );
  return res.rows.map((r) => ({ id: r.id, name: r.name, date_column: r.date_column, columns: r.columns ?? [] }));
}

export async function answerQuestion(question: string, role: string): Promise<NlqAnswer> {
  const q = question.trim();
  if (q.length < 4) throw new Error('Please ask a fuller question, e.g. "total revenue by region last 30 days"');
  if (q.length > 300) throw new Error('Question too long (max 300 characters)');

  // 1. Pick the dataset: exact name mention wins, else the first accessible one.
  const datasets = await loadDatasets();
  const allowed = await pool.query(
    role === 'admin'
      ? 'SELECT id FROM datasets'
      : 'SELECT dataset_id AS id FROM dataset_roles WHERE role = $1',
    role === 'admin' ? [] : [role],
  );
  const allowedIds = new Set(allowed.rows.map((r) => Number(r.id)));
  const visible = datasets.filter((d) => allowedIds.has(d.id));
  if (visible.length === 0) throw new Error('No datasets are accessible to your role');

  const mentioned = visible.find((d) => q.toLowerCase().includes(d.name.toLowerCase()));
  const dataset = mentioned ?? visible[0];

  // 2. Pick the metric: configured metrics whose name/column appears in the question.
  const metricRes = await pool.query(
    `SELECT m.* FROM metrics m WHERE m.dataset_id = $1`,
    [dataset.id],
  );
  const metrics = metricRes.rows as Array<{
    name: string;
    agg: string;
    column_name: string;
    group_by: string | null;
    format: string;
    id: number;
  }>;
  const qLower = q.toLowerCase();
  let chosen =
    metrics.find((m) => qLower.includes(m.name.toLowerCase())) ??
    metrics.find((m) => m.column_name !== '*' && qLower.includes(m.column_name.toLowerCase().replace(/_/g, ' ')));

  // 3. Detect the aggregation from keywords and prefer a metric that matches it.
  const aggHint = AGG_KEYWORDS.find((k) => k.re.test(q))?.agg;
  if (aggHint) {
    const matching = metrics.filter((m) => m.agg === aggHint);
    if (matching.length > 0) {
      chosen =
        matching.find((m) => qLower.includes(m.name.toLowerCase())) ??
        matching.find((m) => m.column_name !== '*' && qLower.includes(m.column_name.replace(/_/g, ' '))) ??
        matching[0];
    }
  }
  if (!chosen) {
    // Fall back to count of rows.
    chosen = { name: 'Row Count', agg: 'count', column_name: '*', group_by: null, format: 'number', id: -1 };
  }

  // 4. Dimension: "by/ per X" where X is a known group column (or the date column for trends).
  let groupBy: string | null = chosen.group_by;
  const dimMatch = q.match(/\b(?:by|per|across)\s+([a-z_ ]+?)(?:\s|$|\?)/i);
  if (dimMatch) {
    const dim = dimMatch[1].trim().replace(/\s+/g, '_');
    const known = dataset.columns.find((c) => c.name.toLowerCase() === dim || c.name.toLowerCase().replace(/\s+/g, '_') === dim);
    if (known) groupBy = known.name;
    else if (dataset.date_column && /trend|over time|daily|monthly|weekly/i.test(q)) groupBy = '__date__';
  } else if (/trend|over time|daily|monthly|weekly/i.test(q) && dataset.date_column) {
    groupBy = '__date__';
  }

  // 5. Filters: values that exist in the data (resolved against real rows).
  const candidates = extractFilters(q, dataset);
  const equals = await resolveFilters(dataset, candidates);

  // 6. Date range.
  const { from, to } = extractDateRange(q);

  // 7. Run through the same constrained engine as configured metrics.
  const { runMetric } = await import('./metrics.js');
  const useGroupBy = groupBy && groupBy !== chosen.group_by ? groupBy : chosen.group_by;
  let result: MetricResult;
  if (useGroupBy !== chosen.group_by) {
    // Temporary override: run with an ad-hoc metric definition through runMetric's internals.
    result = await runMetricWithOverride(chosen, dataset, useGroupBy, { from, to, equals });
  } else {
    result = await runMetric(chosen.id, { from, to, equals });
  }

  const interpretationParts = [
    `${result.agg}(${chosen.column_name})`,
    `on ${dataset.name}`,
    useGroupBy ? `by ${useGroupBy === '__date__' ? dataset.date_column : useGroupBy}` : '',
    from || to ? `${from ?? '…'} → ${to ?? '…'}` : '',
    Object.keys(equals).length ? `filtered by ${Object.entries(equals).map(([k, v]) => `${k}=${v.join('|')}`).join(', ')}` : '',
  ].filter(Boolean);

  return {
    ...result,
    question: q,
    interpretation: interpretationParts.join(', '),
    columns: result.series ? ['key', 'value'] : ['value'],
  };
}

/** Runs a metric with a different group_by than configured (still fully whitelisted). */
async function runMetricWithOverride(
  metric: { id: number; name: string; agg: string; column_name: string; format: string },
  dataset: DatasetMeta,
  groupBy: string | null,
  filters: { from?: string; to?: string; equals?: Record<string, string[]> },
): Promise<MetricResult> {
  const { readOnlyQuery: ro } = await import('../db/pool.js');
  const where: string[] = ['r.dataset_id = $1'];
  const params: unknown[] = [dataset.id];
  const addParam = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (dataset.date_column && filters.from) where.push(`(r.data->>'${dataset.date_column}')::date >= ${addParam(filters.from)}`);
  if (dataset.date_column && filters.to) where.push(`(r.data->>'${dataset.date_column}')::date <= ${addParam(filters.to)}`);
  for (const [col, values] of Object.entries(filters.equals ?? {})) {
    const known = dataset.columns.find((c) => c.name === col);
    if (!known) throw new Error(`Unknown column "${col}"`);
    where.push(`r.data->>'${col}' IN (${values.map(addParam).join(', ')})`);
  }
  const whereSql = where.join(' AND ');
  const colExpr = metric.agg === 'count' && metric.column_name === '*' ? '1' : `(r.data->>'${metric.column_name}')`;
  const typedCol = ['sum', 'avg', 'min', 'max'].includes(metric.agg) ? `(${colExpr})::numeric` : colExpr;
  const aggSql = `${metric.agg}(${typedCol})`;
  const keyExpr =
    groupBy === '__date__'
      ? dataset.date_column
        ? `(r.data->>'${dataset.date_column}')::text`
        : 'NULL'
      : groupBy
        ? `r.data->>'${groupBy}'`
        : 'NULL';
  const sql = `SELECT ${keyExpr} AS key, ${aggSql} AS value, count(*) AS n
               FROM dataset_rows r WHERE ${whereSql} GROUP BY 1 ORDER BY 1 LIMIT 400`;
  const rows = await ro<{ key: string | null; value: string | number | null; n: string }>(sql, params);
  const headline = await ro<{ value: string | null }>(
    `SELECT ${aggSql} AS value FROM dataset_rows r WHERE ${whereSql}`,
    params,
  );
  const isBreakdown = rows.length > 0 && rows[0].key !== null;
  return {
    metric: metric.name,
    agg: metric.agg,
    format: metric.format,
    value: headline[0]?.value != null ? Number(headline[0].value) : null,
    series: isBreakdown ? rows.map((r) => ({ key: String(r.key), value: Number(r.value ?? 0) })) : undefined,
    rowCount: Number(rows[0]?.n ?? 0),
    durationMs: 0,
    sql: sql.replace(/\$\d+/g, '?'),
  };
}