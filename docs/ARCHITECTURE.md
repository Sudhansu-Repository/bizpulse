# Architecture

BizPulse is a monorepo with two workspaces (`server`, `web`) and a Docker
PostgreSQL database. This document explains how the pieces fit together.

## High-level

```
┌────────────────────┐        ┌─────────────────────┐       ┌──────────────────┐
│  web (Vite React)  │ ─/api→ │  server (Express 5) │ ─SQL→ │ Postgres 16 (db) │
│  React Router      │  JWT   │  routes/ services/  │       │  bizpulse schema │
│  Recharts, Tailwind│        │  node-cron scheduler│       └──────────────────┘
└────────────────────┘        └──────────┬──────────┘
                                         │ scheduled email reports
                                 ┌───────▼────────┐
                                 │ outbox/ (local │
                                 │ email files +  │
                                 │ report_emails  │
                                 │ table)         │
                                 └────────────────┘
```

- **web** — Vite + React + TypeScript SPA. Tailwind v4 (via `@tailwindcss/vite`),
  Recharts for charts, lucide-react icons, react-router-dom for routing.
  Authenticated with a JWT kept in `localStorage` (`bp_token`); every API call
  carries `Authorization: Bearer <token>`. A 401 clears the token and redirects
  to `/login`. In dev, Vite proxies `/api` to `http://localhost:4000`.
- **server** — Express 5 ESM app. Routes are thin; business logic lives in
  `services/`. All errors funnel through `middleware/errors.ts`
  (`HttpError` → status code, generic 500 message, stack only in dev).
- **db** — single `bizpulse` schema applied by `src/db/migrate.ts`
  (idempotent: `CREATE TABLE IF NOT EXISTS`, guarded `ALTER TABLE`s).
  `src/db/seed.ts` inserts demo users, datasets, metrics, widgets, dashboards,
  jobs and sample query logs; it is deterministic (seeded PRNG) and re-runnable.

## Server layout

| Path | Responsibility |
|---|---|
| `src/index.ts` | App wiring: helmet, CORS, rate limit, mounts 8 routers, boots scheduler |
| `src/db/pool.ts` | pg `Pool`, `readOnlyQuery` helper |
| `src/db/schema.sql` | Full schema (14 tables) |
| `src/db/migrate.ts` / `seed.ts` | Migration + demo data |
| `src/middleware/auth.ts` | `signToken`, `requireAuth`, `requireRole(admin, analyst, viewer)` |
| `src/middleware/errors.ts` | `HttpError`, `notFound`, `errorHandler`, `asyncHandler` |
| `src/routes/` | `auth`, `datasets`, `metrics`, `dashboards`, `nlq`, `exports`, `jobs`, `logs` |
| `src/services/datasets.ts` | CSV/XLSX parsing (`xlsx`), column type inference, chunked row storage, connector fetch (pg / mysql2, single read-only query), staleness |
| `src/services/metrics.ts` | Metric execution: whitelisted aggregate × column, date range + equals filters, breakdown series |
| `src/services/nlq.ts` | Deterministic NL → constrained read-only SQL over approved datasets (no external AI) |
| `src/services/pdf.ts` | Dependency-free PDF writer (Helvetica, A4, xref/trailer) |
| `src/services/scheduler.ts` | node-cron jobs: imports (connector sync) and email reports → outbox files + `report_emails` rows |
| `src/services/querylog.ts` | Query-log writes (metric / nlq / export), audit trail |

## Data model (key tables)

- `users` — name, email, bcrypt `password_hash`, role (`admin|analyst|viewer`).
- `datasets` + `dataset_columns` + `dataset_rows` — uploaded files or connector
  imports. Row data is stored as JSONB (`data`) so arbitrary CSV/XLSX shapes work.
  `freshness_at` / `status` drive staleness tracking.
- `metrics` — configurable metric: `agg` (sum/avg/count/count_distinct/min/max)
  over a whitelisted `column_name`, optional `group_by`, display `format`.
- `dashboards` + `widgets` + role links (`dashboard_roles`) — reusable widgets
  (kpi / trend / breakdown / table / nlq) with widths; role-scoped visibility.
- `jobs` — cron expressions for `import` and `email_report` kinds; run history
  in `last_run_at` / `last_status` / `last_message`.
- `report_emails` — local outbox of scheduled report deliveries.
- `query_logs` — every metric run, NLQ answer and export, with user, SQL,
  row count, duration and status.

## Security model

- Passwords hashed with bcrypt (cost 10); JWTs signed with `JWT_SECRET` from env.
- Role checks per route: `viewer` read-only, `analyst` runs metrics/NLQ/exports,
  `admin` manages datasets, metrics, dashboards and jobs.
- Connector SQL is executed once, read-only, against the user-supplied query;
  results are stored as data, never executed again.
- NLQ generates SQL only from a whitelist of datasets/columns/aggregates;
  values are passed as parameters; statements are forced read-only.
- No secrets in the repo: `.env` files are gitignored, templates only.

## Request flows

**Dashboard load** — browser → `GET /api/dashboards` (role-filtered) → user
opens a dashboard → `GET /api/dashboards/:id` returns widgets → each widget
with a `metric_id` calls `POST /api/metrics/run` → `services/metrics.ts`
builds a whitelisted aggregate query against `dataset_rows` → chart rendered;
each run is logged to `query_logs`.

**NLQ** — question text → `services/nlq.ts` extracts metric/dimension/time
window, resolves it against approved datasets, builds constrained SQL,
executes read-only, returns answer + interpretation + the SQL actually used.

**Scheduled report** — node-cron fires → job kind `email_report` →
`services/scheduler.ts` renders the dashboard's metrics → writes a local
outbox email (file under `server/outbox/` + `report_emails` row) → visible in
Jobs & Reports page. Kind `import` re-runs the dataset's connector query and
refreshes rows + `freshness_at`.

## Frontend layout

`web/src/App.tsx` sets up the router with `ProtectedRoute` (redirects to
`/login` without a user). `Layout.tsx` renders the sidebar shell. Pages:

- `Login` — demo credentials shown on the card.
- `Dashboards` / `DashboardDetail` — card grid; detail page renders KPI /
  line / area / bar / pie widgets from Recharts with per-widget CSV/PDF export.
- `Datasets` — upload form (CSV/XLSX), connector form (Postgres/MySQL), list
  with status badges, delete.
- `Ask` — NLQ box; shows value, interpretation, SQL and breakdown table.
- `Logs` — query-log audit table.
- `Jobs` — scheduled jobs (run-now button) and the email outbox.

## Running it

See the main `README.md` for the quickstart. Dev mode: `docker compose up -d`,
`npm run migrate`, `npm run seed`, then `npm run dev` (root) runs server and
web together.