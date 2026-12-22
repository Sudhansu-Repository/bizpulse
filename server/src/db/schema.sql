-- BizPulse schema. Applied by src/db/migrate.ts (idempotent, wrapped in one transaction).

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin', 'analyst', 'viewer')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A connected business data source: uploaded file or read-only DB connector.
CREATE TABLE IF NOT EXISTS datasets (
  id              SERIAL PRIMARY KEY,
  name            TEXT NOT NULL,
  description     TEXT,
  source_type     TEXT NOT NULL CHECK (source_type IN ('file', 'connector')),
  file_format     TEXT CHECK (file_format IN ('csv', 'xlsx')),
  connector_type  TEXT CHECK (connector_type IN ('postgres', 'mysql')),
  -- connector settings (host/port/database/user/table). Passwords are NOT stored.
  connector_meta  JSONB,
  stored_path     TEXT,            -- local file for source_type = 'file'
  date_column     TEXT,            -- date/time column used for ranges and freshness
  freshness_at    TIMESTAMPTZ,     -- last successful import / last row date
  status          TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'stale', 'error')),
  created_by      INTEGER REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Columns of a dataset after upload/sync (name, inferred type, role).
CREATE TABLE IF NOT EXISTS dataset_columns (
  id          SERIAL PRIMARY KEY,
  dataset_id  INTEGER NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  data_type   TEXT NOT NULL CHECK (data_type IN ('text', 'number', 'date', 'boolean')),
  is_metric   BOOLEAN NOT NULL DEFAULT false,  -- numeric column usable in metrics
  is_date     BOOLEAN NOT NULL DEFAULT false,
  position    INTEGER NOT NULL DEFAULT 0
);

-- Row-level access: which roles may see which dataset.
CREATE TABLE IF NOT EXISTS dataset_roles (
  dataset_id INTEGER NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('admin', 'analyst', 'viewer')),
  PRIMARY KEY (dataset_id, role)
);

-- Configurable metrics: a named aggregate over a dataset column.
CREATE TABLE IF NOT EXISTS metrics (
  id           SERIAL PRIMARY KEY,
  dataset_id   INTEGER NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  description  TEXT,
  agg          TEXT NOT NULL CHECK (agg IN ('sum', 'avg', 'count', 'count_distinct', 'min', 'max')),
  column_name  TEXT NOT NULL,          -- '*' allowed only with agg = 'count'
  group_by     TEXT,                   -- optional column to break the metric down by
  format       TEXT NOT NULL DEFAULT 'number' CHECK (format IN ('number', 'currency', 'percent')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Reusable dashboard widgets: a metric (or saved NLQ question) shown on dashboards.
CREATE TABLE IF NOT EXISTS widgets (
  id           SERIAL PRIMARY KEY,
  title        TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('kpi', 'trend', 'breakdown', 'table', 'nlq')),
  metric_id    INTEGER REFERENCES metrics(id) ON DELETE SET NULL,
  nlq_question TEXT,                   -- used when kind = 'nlq'
  dataset_id   INTEGER REFERENCES datasets(id) ON DELETE CASCADE,
  chart        TEXT CHECK (chart IN ('line', 'bar', 'area', 'pie')),
  width        INTEGER NOT NULL DEFAULT 4,   -- grid columns (of 12)
  height       INTEGER NOT NULL DEFAULT 2,
  created_by   INTEGER REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dashboards (
  id           SERIAL PRIMARY KEY,
  name         TEXT NOT NULL,
  description  TEXT,
  category     TEXT,                   -- revenue, orders, customers, collections, operations
  created_by   INTEGER REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dashboard_widgets (
  dashboard_id INTEGER NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
  widget_id    INTEGER NOT NULL REFERENCES widgets(id) ON DELETE CASCADE,
  position     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (dashboard_id, widget_id)
);

-- Row-level access to dashboards.
CREATE TABLE IF NOT EXISTS dashboard_roles (
  dashboard_id INTEGER NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
  role          TEXT NOT NULL CHECK (role IN ('admin', 'analyst', 'viewer')),
  PRIMARY KEY (dashboard_id, role)
);

-- Scheduled jobs: recurring dataset imports and scheduled email report delivery.
CREATE TABLE IF NOT EXISTS jobs (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('import', 'email_report')),
  cron          TEXT NOT NULL,          -- e.g. '0 6 * * 1' (Mondays 06:00)
  dataset_id    INTEGER REFERENCES datasets(id) ON DELETE CASCADE,
  dashboard_id  INTEGER REFERENCES dashboards(id) ON DELETE CASCADE,
  recipients    TEXT[],                 -- emails for email_report jobs
  format        TEXT CHECK (format IN ('pdf', 'csv')),
  enabled       BOOLEAN NOT NULL DEFAULT true,
  last_run_at   TIMESTAMPTZ,
  last_status   TEXT CHECK (last_status IN ('ok', 'error')),
  last_message  TEXT,
  created_by    INTEGER REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Delivered report "emails" (local outbox; no external service in development).
CREATE TABLE IF NOT EXISTS report_emails (
  id           SERIAL PRIMARY KEY,
  job_id       INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  to_address   TEXT NOT NULL,
  subject      TEXT NOT NULL,
  body         TEXT,
  attachment   TEXT,                    -- file name under server/outbox/
  sent_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Every NLQ / metric query executed against a dataset, for audit and freshness.
CREATE TABLE IF NOT EXISTS query_logs (
  id           BIGSERIAL PRIMARY KEY,
  user_id      INTEGER REFERENCES users(id),
  kind         TEXT NOT NULL CHECK (kind IN ('metric', 'nlq', 'export')),
  question     TEXT,                    -- original NLQ text, when kind = 'nlq'
  sql          TEXT,                    -- the constrained SQL that ran
  dataset_id   INTEGER REFERENCES datasets(id) ON DELETE SET NULL,
  row_count    INTEGER,
  duration_ms  INTEGER,
  status       TEXT NOT NULL CHECK (status IN ('ok', 'error')),
  error        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_query_logs_created ON query_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dataset_columns_dataset ON dataset_columns (dataset_id);
CREATE INDEX IF NOT EXISTS idx_widgets_dataset ON widgets (dataset_id);
CREATE INDEX IF NOT EXISTS idx_metrics_dataset ON metrics (dataset_id);