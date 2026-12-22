import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { pool } from './pool.js';

/**
 * Seeds BizPulse with demo users and business data.
 * Idempotent: wipes seeded tables first, then re-inserts.
 */

type Row = Record<string, unknown>;

function seededRandom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function last120Days(): string[] {
  const days: string[] = [];
  const today = new Date();
  for (let i = 119; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

const REGIONS = ['North', 'South', 'East', 'West'];
const CATEGORIES = ['Electronics', 'Apparel', 'Home', 'Groceries'];
const CHANNELS = ['Online', 'Retail', 'Partner'];
const STATUSES = ['delivered', 'shipped', 'processing', 'returned'];

function buildOrders(): Row[] {
  const rand = seededRandom(42);
  const rows: Row[] = [];
  let id = 1000;
  for (const day of last120Days()) {
    const weekday = new Date(day).getDay();
    const base = weekday === 0 || weekday === 6 ? 9 : 14;
    const orders = base + Math.floor(rand() * 8);
    for (let i = 0; i < orders; i++) {
      const category = CATEGORIES[Math.floor(rand() * CATEGORIES.length)];
      const unitPrice = 20 + rand() * 180;
      const qty = 1 + Math.floor(rand() * 4);
      const status = STATUSES[rand() < 0.82 ? Math.floor(rand() * 3) : 3];
      rows.push({
        order_id: `ORD-${id++}`,
        order_date: day,
        region: REGIONS[Math.floor(rand() * REGIONS.length)],
        category,
        channel: CHANNELS[Math.floor(rand() * CHANNELS.length)],
        status,
        quantity: qty,
        unit_price: Number(unitPrice.toFixed(2)),
        revenue: Number((unitPrice * qty).toFixed(2)),
        discount: Number((unitPrice * qty * (rand() < 0.3 ? 0.05 + rand() * 0.1 : 0)).toFixed(2)),
        customer_id: `CUS-${1 + Math.floor(rand() * 220)}`,
      });
    }
  }
  return rows;
}

function buildCustomers(): Row[] {
  const rand = seededRandom(7);
  const segments = ['Enterprise', 'SMB', 'Consumer'];
  const rows: Row[] = [];
  for (let i = 1; i <= 220; i++) {
    const joined = last120Days()[Math.floor(rand() * 120)];
    rows.push({
      customer_id: `CUS-${i}`,
      joined_date: joined,
      segment: segments[Math.floor(rand() * segments.length)],
      region: REGIONS[Math.floor(rand() * REGIONS.length)],
      lifetime_value: Number((50 + rand() * 4000).toFixed(2)),
      active: rand() < 0.7,
    });
  }
  return rows;
}

function buildCollections(): Row[] {
  const rand = seededRandom(99);
  const rows: Row[] = [];
  let id = 500;
  for (const day of last120Days()) {
    const invoices = 3 + Math.floor(rand() * 5);
    for (let i = 0; i < invoices; i++) {
      const due = Number((100 + rand() * 5000).toFixed(2));
      const paid = rand() < 0.78 ? due : Number((due * rand() * 0.8).toFixed(2));
      rows.push({
        invoice_id: `INV-${id++}`,
        invoice_date: day,
        customer_id: `CUS-${1 + Math.floor(rand() * 220)}`,
        region: REGIONS[Math.floor(rand() * REGIONS.length)],
        due_amount: due,
        collected_amount: paid,
        days_to_collect: paid >= due ? Math.floor(rand() * 15) : 15 + Math.floor(rand() * 45),
        status: paid >= due ? 'collected' : rand() < 0.5 ? 'overdue' : 'pending',
      });
    }
  }
  return rows;
}

function buildOperations(): Row[] {
  const rand = seededRandom(1234);
  const rows: Row[] = [];
  for (const day of last120Days()) {
    rows.push({
      day,
      orders_fulfilled: 8 + Math.floor(rand() * 10),
      avg_fulfilment_hours: Number((4 + rand() * 10).toFixed(1)),
      support_tickets: Math.floor(rand() * 12),
      sla_breaches: rand() < 0.15 ? 1 : 0,
      stockouts: Math.floor(rand() * 4),
    });
  }
  return rows;
}

const DATASETS = [
  {
    name: 'Orders',
    description: 'One row per order line with revenue, discounts and fulfilment status.',
    rows: buildOrders,
    dateColumn: 'order_date',
    columns: [
      ['order_id', 'text', false],
      ['order_date', 'date', true],
      ['region', 'text', false],
      ['category', 'text', false],
      ['channel', 'text', false],
      ['status', 'text', false],
      ['quantity', 'number', true],
      ['unit_price', 'number', true],
      ['revenue', 'number', true],
      ['discount', 'number', true],
      ['customer_id', 'text', false],
    ] as const,
  },
  {
    name: 'Customers',
    description: 'Customer master with segment, region and lifetime value.',
    rows: buildCustomers,
    dateColumn: 'joined_date',
    columns: [
      ['customer_id', 'text', false],
      ['joined_date', 'date', true],
      ['segment', 'text', false],
      ['region', 'text', false],
      ['lifetime_value', 'number', true],
      ['active', 'boolean', false],
    ] as const,
  },
  {
    name: 'Collections',
    description: 'Invoices with due and collected amounts, ageing and status.',
    rows: buildCollections,
    dateColumn: 'invoice_date',
    columns: [
      ['invoice_id', 'text', false],
      ['invoice_date', 'date', true],
      ['customer_id', 'text', false],
      ['region', 'text', false],
      ['due_amount', 'number', true],
      ['collected_amount', 'number', true],
      ['days_to_collect', 'number', true],
      ['status', 'text', false],
    ] as const,
  },
  {
    name: 'Operations',
    description: 'Daily operational metrics: fulfilment, support load, stockouts.',
    rows: buildOperations,
    dateColumn: 'day',
    columns: [
      ['day', 'date', true],
      ['orders_fulfilled', 'number', true],
      ['avg_fulfilment_hours', 'number', true],
      ['support_tickets', 'number', true],
      ['sla_breaches', 'number', true],
      ['stockouts', 'number', true],
    ] as const,
  },
];

async function seed() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Wipe in FK-safe order (keeps users last: referenced by created_by).
    await client.query(`
      TRUNCATE query_logs, report_emails, jobs, dashboard_roles, dashboard_widgets,
               dashboards, widgets, metrics, dataset_roles, dataset_columns, datasets RESTART IDENTITY CASCADE`);

    // --- Users ---
    const passwordHash = await bcrypt.hash('Passw0rd!2026', 10);
    const users = [
      ['Asha Menon', 'admin@bizpulse.local', 'admin'],
      ['Rohit Verma', 'analyst@bizpulse.local', 'analyst'],
      ['Priya Nair', 'viewer@bizpulse.local', 'viewer'],
    ] as const;
    const userIds: Record<string, number> = {};
    for (const [name, email, role] of users) {
      const res = await client.query(
        `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4)
         ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
         RETURNING id`,
        [name, email, passwordHash, role],
      );
      userIds[role] = res.rows[0].id;
    }

    // --- Datasets ---
    const datasetIds: Record<string, number> = {};
    for (const ds of DATASETS) {
      const data = ds.rows();
      const fresh = new Date().toISOString();
      const dsRes = await client.query(
        `INSERT INTO datasets (name, description, source_type, file_format, date_column, freshness_at, status, created_by)
         VALUES ($1, $2, 'file', 'csv', $3, $4, 'ready', $5) RETURNING id`,
        [ds.name, ds.description, ds.dateColumn, fresh, userIds.admin],
      );
      const datasetId: number = dsRes.rows[0].id;
      datasetIds[ds.name] = datasetId;

      ds.columns.forEach(([name, type, flags], i) => {
        client.query(
          `INSERT INTO dataset_columns (dataset_id, name, data_type, is_metric, is_date, position)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [datasetId, name, type, flags ?? (type === 'number' as const), type === 'date', i],
        );
      });
      for (const role of ['admin', 'analyst', 'viewer']) {
        await client.query(`INSERT INTO dataset_roles (dataset_id, role) VALUES ($1, $2)`, [datasetId, role]);
      }

      // Load rows into the reporting store (dataset_rows created lazily here).
      await client.query(
        `CREATE TABLE IF NOT EXISTS dataset_rows (
           dataset_id INTEGER NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
           row_no     INTEGER NOT NULL,
           data       JSONB NOT NULL,
           PRIMARY KEY (dataset_id, row_no)
         )`,
      );
      // Chunk inserts to stay under parameter limits.
      const CHUNK = 300;
      for (let i = 0; i < data.length; i += CHUNK) {
        const chunk = data.slice(i, i + CHUNK);
        const placeholders = chunk.map((_, j) => `($1, ${i + j + 1}, $${j + 2})`);
        const chunkValues = [datasetId, ...chunk.map((row) => JSON.stringify(row))];
        await client.query(
          `INSERT INTO dataset_rows (dataset_id, row_no, data) VALUES ${placeholders.join(',')}`,
          chunkValues,
        );
      }
    }

    // --- Metrics ---
    const METRICS = [
      ['Total Revenue', 'revenue', 'sum', 'revenue', null, 'currency', 'Orders'],
      ['Orders Count', '*', 'count', '*', null, 'number', 'Orders'],
      ['Avg Order Value', 'revenue', 'avg', 'revenue', null, 'currency', 'Orders'],
      ['Revenue by Region', 'revenue', 'sum', 'revenue', 'region', 'currency', 'Orders'],
      ['Revenue by Category', 'revenue', 'sum', 'revenue', 'category', 'currency', 'Orders'],
      ['Revenue Trend', 'revenue', 'sum', 'revenue', '__date__', 'currency', 'Orders'],
      ['Orders by Channel', '*', 'count', '*', 'channel', 'number', 'Orders'],
      ['Active Customers', 'active', 'count', '*', 'segment', 'number', 'Customers'],
      ['Lifetime Value by Segment', 'lifetime_value', 'avg', 'lifetime_value', 'segment', 'currency', 'Customers'],
      ['Collected Amount', 'collected_amount', 'sum', 'collected_amount', null, 'currency', 'Collections'],
      ['Collection Rate', 'collected_amount', 'avg', 'collected_amount', null, 'percent', 'Collections'],
      ['Avg Days to Collect', 'days_to_collect', 'avg', 'days_to_collect', null, 'number', 'Collections'],
      ['Overdue Invoices', '*', 'count', '*', 'status', 'number', 'Collections'],
      ['Orders Fulfilled Trend', 'orders_fulfilled', 'sum', 'orders_fulfilled', '__date__', 'number', 'Operations'],
      ['Avg Fulfilment Hours', 'avg_fulfilment_hours', 'avg', 'avg_fulfilment_hours', null, 'number', 'Operations'],
      ['SLA Breaches', 'sla_breaches', 'sum', 'sla_breaches', '__date__', 'number', 'Operations'],
    ] as const;
    const metricIds: Record<string, number> = {};
    for (const [name, _alias, agg, col, groupBy, format, dsName] of METRICS) {
      const res = await client.query(
        `INSERT INTO metrics (dataset_id, name, agg, column_name, group_by, format)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [datasetIds[dsName], name, agg, col, groupBy, format],
      );
      metricIds[name] = res.rows[0].id;
    }

    // --- Dashboards + widgets ---
    const DASHBOARDS: Array<{ name: string; category: string; description: string; widgets: string[] }> = [
      {
        name: 'Revenue Overview',
        category: 'revenue',
        description: 'Headline revenue KPIs, trend and regional breakdown.',
        widgets: ['Total Revenue', 'Orders Count', 'Avg Order Value', 'Revenue Trend', 'Revenue by Region', 'Revenue by Category'],
      },
      {
        name: 'Orders & Channels',
        category: 'orders',
        description: 'Order volumes across channels and categories.',
        widgets: ['Orders Count', 'Orders by Channel', 'Revenue by Category', 'Orders Fulfilled Trend'],
      },
      {
        name: 'Customer Insights',
        category: 'customers',
        description: 'Customer acquisition, segments and lifetime value.',
        widgets: ['Active Customers', 'Lifetime Value by Segment', 'Total Revenue'],
      },
      {
        name: 'Collections Health',
        category: 'collections',
        description: 'Invoice collection performance and ageing.',
        widgets: ['Collected Amount', 'Collection Rate', 'Avg Days to Collect', 'Overdue Invoices'],
      },
      {
        name: 'Operations Trends',
        category: 'operations',
        description: 'Fulfilment speed, support load and stockouts.',
        widgets: ['Orders Fulfilled Trend', 'Avg Fulfilment Hours', 'SLA Breaches'],
      },
    ];
    for (const db of DASHBOARDS) {
      const res = await client.query(
        `INSERT INTO dashboards (name, description, category, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
        [db.name, db.description, db.category, userIds.admin],
      );
      const dashboardId: number = res.rows[0].id;
      for (let i = 0; i < db.widgets.length; i++) {
        const w = db.widgets[i];
        const metricId = metricIds[w];
        const kind = metricId && /trend/i.test(w) ? 'trend' : /by /i.test(w) ? 'breakdown' : 'kpi';
        const chart = kind === 'trend' ? 'line' : kind === 'breakdown' ? 'bar' : null;
        const width = kind === 'kpi' ? 3 : kind === 'trend' ? 6 : 4;
        const wRes = await client.query(
          `INSERT INTO widgets (title, kind, metric_id, chart, width, height, created_by)
           VALUES ($1, $2, $3, $4, $5, 2, $6) RETURNING id`,
          [w, kind, metricId ?? null, chart, width, userIds.admin],
        );
        await client.query(
          `INSERT INTO dashboard_widgets (dashboard_id, widget_id, position) VALUES ($1, $2, $3)`,
          [dashboardId, wRes.rows[0].id, i],
        );
      }
      for (const role of ['admin', 'analyst', 'viewer']) {
        await client.query(`INSERT INTO dashboard_roles (dashboard_id, role) VALUES ($1, $2)`, [dashboardId, role]);
      }
    }

    // --- Jobs ---
    await client.query(
      `INSERT INTO jobs (name, kind, cron, dataset_id, recipients, format, enabled, created_by) VALUES
       ($1, 'import', '30 2 * * *', $2, NULL, NULL, true, $3),
       ($4, 'email_report', '0 8 * * 1', NULL, ARRAY['admin@bizpulse.local','analyst@bizpulse.local'], 'pdf', true, $3)`,
      ['Nightly orders refresh', datasetIds['Orders'], userIds.admin, 'Weekly revenue email'],
    );

    // --- A few query log entries for the audit page ---
    await client.query(
      `INSERT INTO query_logs (user_id, kind, question, sql, dataset_id, row_count, duration_ms, status) VALUES
       ($1, 'nlq', 'What is total revenue by region this month?', 'SELECT region, SUM((data->>''revenue'')::numeric) FROM dataset_rows WHERE dataset_id = $2 GROUP BY region', $2, 4, 12, 'ok'),
       ($1, 'metric', NULL, 'SELECT SUM((data->>''revenue'')::numeric) FROM dataset_rows WHERE dataset_id = $2', $2, 1, 8, 'ok'),
       ($1, 'nlq', 'How many orders were returned last week?', 'SELECT COUNT(*) FROM dataset_rows WHERE dataset_id = $2 AND data->>''status'' = ''returned''', $2, 1, 10, 'ok')`,
      [userIds.analyst, datasetIds['Orders']],
    );

    await client.query('COMMIT');
    console.log('Seed complete: 3 users, 4 datasets, 16 metrics, 5 dashboards, 2 jobs.');
    console.log('Login: admin@bizpulse.local / Passw0rd!2026 (also analyst@ and viewer@)');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});