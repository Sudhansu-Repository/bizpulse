import { pool, readOnlyQuery } from '../db/pool.js';

export interface MetricFilters {
  from?: string; // ISO date (inclusive)
  to?: string; // ISO date (inclusive)
  /** column -> value(s); text columns match exactly, numbers too. */
  equals?: Record<string, string | string[]>;
}

export interface MetricResult {
  metric: string;
  agg: string;
  format: string;
  value: number | null;
  /** Breakdown rows when the metric has a group_by (or __date__ trend). */
  series?: { key: string; value: number }[];
  rowCount: number;
  durationMs: number;
  sql: string;
}

const AGGS = new Set(['sum', 'avg', 'count', 'count_distinct', 'min', 'max']);

interface MetricDef {
  id: number;
  name: string;
  agg: string;
  column_name: string;
  group_by: string | null;
  format: string;
  dataset_id: number;
  date_column: string | null;
}

/** Validates a filter column against the dataset's declared columns (whitelist, not free text). */
async function validateColumns(datasetId: number, columns: string[]): Promise<void> {
  if (columns.length === 0) return;
  const res = await pool.query(
    'SELECT name FROM dataset_columns WHERE dataset_id = $1 AND name = ANY($2::text[])',
    [datasetId, columns],
  );
  const known = new Set(res.rows.map((r) => { return r.name as string; }));
  for (const col of columns) {
    if (!known.has(col)) throw new Error(`Unknown column "${col}" for this dataset`);
  }
}

function assertDate(value: string | undefined, label: string): void {
  if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`Invalid ${label} date (use YYYY-MM-DD)`);
}

/** Executes a configured metric against its dataset with optional filters and date range. */
export async function runMetric(metricNameOrId: string | number, filters: MetricFilters): Promise<MetricResult> {
  const started = Date.now();
  assertDate(filters.from, 'from');
  assertDate(filters.to, 'to');

  const defRes =
    typeof metricNameOrId === 'number'
      ? await pool.query(
          `SELECT m.*, d.date_column FROM metrics m JOIN datasets d ON d.id = m.dataset_id WHERE m.id = $1`,
          [metricNameOrId],
        )
      : await pool.query(
          `SELECT m.*, d.date_column FROM metrics m JOIN datasets d ON d.id = m.dataset_id WHERE m.name = $1`,
          [metricNameOrId],
        );
  const metric = defRes.rows[0] as MetricDef | undefined;
  if (!metric) throw new Error(`Metric not found: ${metricNameOrId}`);
  if (!AGGS.has(metric.agg)) throw new Error(`Unsupported aggregation "${metric.agg}"`);

  const filterCols = Object.keys(filters.equals ?? {});
  await validateColumns(metric.dataset_id, [...filterCols, ...(metric.group_by ? [metric.group_by] : [])]);

  const where: string[] = ['r.dataset_id = $1'];
  const params: unknown[] = [metric.dataset_id];
  const addParam = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };

  if (metric.date_column) {
    if (filters.from) where.push(`(r.data->>'${metric.date_column}')::date >= ${addParam(filters.from)}`);
    if (filters.to) where.push(`(r.data->>'${metric.date_column}')::date <= ${addParam(filters.to)}`);
  }
  for (const [col, val] of Object.entries(filters.equals ?? {})) {
    const values = Array.isArray(val) ? val : [val];
    const ph = values.map(addParam).join(', ');
    where.push(`r.data->>'${col}' IN (${ph})`);
  }
  const whereSql = where.join(' AND ');

  // Column name is whitelisted against dataset_columns; aggregate is whitelisted above.
  const colExpr =
    metric.agg === 'count' && metric.column_name === '*'
      ? '1'
      : `(r.data->>'${metric.column_name}')`;
  const typedCol =
    metric.agg === 'count_distinct'
      ? colExpr
      : ['sum', 'avg', 'min', 'max'].includes(metric.agg)
        ? `(${colExpr})::numeric`
        : colExpr;

  const aggSql = `${metric.agg}(${typedCol})`;
  const sql =
    metric.group_by && metric.group_by !== '__date__'
      ? `SELECT r.data->>'${metric.group_by}' AS key, ${aggSql} AS value, count(*) AS n
         FROM dataset_rows r WHERE ${whereSql}
         GROUP BY 1 ORDER BY value DESC NULLS LAST LIMIT 50`
      : metric.group_by === '__date__'
        ? metric.date_column
          ? `SELECT (r.data->>'${metric.date_column}')::text AS key, ${aggSql} AS value, count(*) AS n
             FROM dataset_rows r WHERE ${whereSql}
             GROUP BY 1 ORDER BY 1 LIMIT 400`
          : `SELECT NULL AS key, ${aggSql} AS value, count(*) AS n FROM dataset_rows r WHERE ${whereSql}`
        : `SELECT NULL AS key, ${aggSql} AS value, count(*) AS n FROM dataset_rows r WHERE ${whereSql}`;

  const rows = await readOnlyQuery<{ key: string | null; value: string | number | null; n: string }>(sql, params);

  // Headline value: always the aggregate over the whole filtered set.
  const headlineSql = `SELECT ${aggSql} AS value FROM dataset_rows r WHERE ${whereSql}`;
  const headline = await readOnlyQuery<{ value: string | null }>(headlineSql, params);
  const value = headline[0]?.value != null ? Number(headline[0].value) : null;

  const isBreakdown = rows.length > 0 && rows[0].key !== null;
  const result: MetricResult = {
    metric: metric.name,
    agg: metric.agg,
    format: metric.format,
    value,
    rowCount: Number(rows[0]?.n ?? 0),
    durationMs: Date.now() - started,
    sql: sql.replace(/\$\d+/g, '?'),
  };
  if (isBreakdown) {
    result.series = rows.map((r) => ({ key: String(r.key), value: Number(r.value ?? 0) }));
  }
  return result;
}

/** Lists metrics, scoped to datasets the role can see. */
export async function listMetrics(role: string): Promise<unknown[]> {
  const res = await pool.query(
    `SELECT m.id, m.name, m.description, m.agg, m.column_name, m.group_by, m.format,
            m.dataset_id, d.name AS dataset_name
     FROM metrics m JOIN datasets d ON d.id = m.dataset_id
     WHERE d.id IN (SELECT dataset_id FROM dataset_roles WHERE role = $1) OR $2 = 'admin'
     ORDER BY d.name, m.name`,
    [role, role],
  );
  return res.rows;
}