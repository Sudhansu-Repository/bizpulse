# BizPulse — Business Intelligence

A reporting workspace that turns connected business data into dashboards:
CSV/XLSX uploads and scheduled imports, read-only PostgreSQL/MySQL
connectors, configurable metrics, role-based dashboards with reusable
widgets, natural-language questions, CSV/PDF exports and scheduled email
report delivery.

> Built locally by **Euron Code** — an AI coding agent. Every milestone
> below was planned, implemented and verified by Euron Code in this repo.

## Features

| Area | What you get |
|---|---|
| **Datasets** | Upload CSV/XLSX (multer + `xlsx`, type inference, date detection); connect PostgreSQL/MySQL with a single read-only query; staleness tracking; scheduled re-imports |
| **Metrics** | Configurable metrics: sum / avg / count / count-distinct / min / max over whitelisted columns, optional group-by, date ranges, currency/percent formats |
| **Dashboards** | Role-scoped dashboards with reusable widgets: KPI cards, trend lines, area/bar/pie breakdowns, tables, NLQ widgets; per-widget CSV & PDF export |
| **NLQ** | Ask questions like *"total revenue by region for January"* — translated into constrained, read-only SQL against approved datasets; no external AI calls |
| **Exports** | CSV (via `xlsx`) and PDF (dependency-free writer) downloads; every export logged |
| **Delivery** | node-cron jobs for imports and email reports; scheduled reports land in a local outbox (`server/outbox/` + `report_emails` table) |
| **Audit** | Full query logs: who asked what, the SQL used, rows, duration, status |
| **Roles** | `admin` (manage everything), `analyst` (run metrics/NLQ/exports), `viewer` (read dashboards) |

## Quickstart

Prereqs: Node.js ≥ 20, Docker.

```bash
# 1. Install
npm install

# 2. Start Postgres
docker compose up -d          # or: npm run db:up

# 3. Configure env (edit JWT_SECRET before real use)
cp .env.example server/.env.example 2>/dev/null || true
cp server/.env.example server/.env   # then edit server/.env

# 4. Schema + demo data
npm run migrate
npm run seed

# 5. Run server (port 4000) and web (port 5173) together
npm run dev
```

Open **http://localhost:5173** and sign in with a demo account:

| Role | Email | Password |
|---|---|---|
| admin | `admin@bizpulse.local` | `Passw0rd!2026` |
| analyst | `analyst@bizpulse.local` | `Passw0rd!2026` |
| viewer | `viewer@bizpulse.local` | `Passw0rd!2026` |

The seed creates 4 demo datasets (Orders, Customers, Collections,
Operations — ~2,800 rows), 16 metrics, 5 dashboards, 20 widgets and
2 scheduled jobs.

## Scripts (root)

| Command | Does |
|---|---|
| `npm run dev` | Server + web dev servers together (concurrently) |
| `npm run build` | Builds server (`tsc`) and web (`vite build`) |
| `npm test` | Server unit tests (node:test via tsx) |
| `npm run migrate` | Applies `server/src/db/schema.sql` (idempotent) |
| `npm run seed` | Inserts demo data (deterministic, re-runnable) |
| `npm run db:up` / `db:down` | Docker Postgres lifecycle |

## Screenshots

| | |
|---|---|
| ![Login](docs/screenshots/01-login.png) | ![Dashboards](docs/screenshots/02-dashboards.png) |
| Login with demo roles | Role-scoped dashboard grid |
| ![Dashboard detail](docs/screenshots/03-dashboard-detail.png) | ![Datasets](docs/screenshots/04-datasets.png) |
| KPI + chart widgets with export | Uploads, connectors, freshness status |
| ![Ask](docs/screenshots/05-ask.png) | ![Logs](docs/screenshots/06-logs.png) |
| NLQ: question → SQL → answer | Query-log audit trail |
| ![Jobs](docs/screenshots/07-jobs.png) | |
| Scheduled jobs + email outbox | |

## Project structure

```
bizpulse/
├── package.json          # npm workspaces: server, web
├── docker-compose.yml    # postgres:16-alpine, container bizpulse-db
├── docs/
│   ├── ARCHITECTURE.md   # system design, data model, flows, security
│   └── screenshots/      # feature screenshots (7)
├── scripts/
│   └── screenshots.mjs   # regenerates the screenshots
├── server/               # Express 5 + TypeScript ESM API
│   ├── src/db/           # schema.sql, migrate.ts, seed.ts, pool.ts
│   ├── src/middleware/   # auth (JWT + roles), error handling
│   ├── src/routes/       # auth, datasets, metrics, dashboards, nlq, exports, jobs, logs
│   └── src/services/     # datasets, metrics, nlq, pdf, scheduler, querylog
└── web/                  # Vite + React + TS
    └── src/
        ├── pages/        # Login, Dashboards, DashboardDetail, Datasets, Ask, Logs, Jobs
        ├── components/   # Layout (sidebar shell)
        ├── context/      # AuthContext
        └── api.ts        # typed API client
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full design:
data model, request flows, NLQ internals and the security model.

## Configuration

`server/.env` (template in `server/.env.example`):

| Key | Meaning |
|---|---|
| `DATABASE_URL` | Postgres connection (defaults to the compose database) |
| `PORT` | API port (default 4000) |
| `JWT_SECRET` | **Change this** — signs auth tokens |
| `OUTBOX_DIR` | Where scheduled report "emails" are written (default `outbox`) |
| `UPLOAD_DIR` | Where uploaded files are staged (default `uploads`) |

## Testing

```bash
npm test
```

Runs 5 unit tests (`server/src/services/parse.test.ts`): CSV type
inference, XLSX parsing, empty-file rejection, comma-number handling and
PDF structure. End-to-end smoke: login → datasets/dashboards/NLQ/logs/jobs
endpoints via curl with a JWT.

## License

MIT