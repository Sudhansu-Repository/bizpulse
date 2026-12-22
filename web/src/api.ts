const BASE = import.meta.env.VITE_API_URL ?? '';

let token: string | null = localStorage.getItem('bp_token');

export function setToken(t: string | null) {
  token = t;
  if (t) localStorage.setItem('bp_token', t);
  else localStorage.removeItem('bp_token');
}

export function getToken() {
  return token;
}

async function request<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(opts.headers as Record<string, string>),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  if (res.status === 401) {
    setToken(null);
    window.location.href = '/login';
    throw new Error('Session expired');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  const ct = res.headers.get('content-type') ?? '';
  if (ct.includes('application/json')) return res.json() as Promise<T>;
  return res.text() as Promise<T>;
}

export const api = {
  // Auth
  login: (email: string, password: string) =>
    request<{ token: string; user: { id: number; name: string; email: string; role: string } }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  me: () => request<{ user: { id: number; name: string; email: string; role: string } }>('/api/auth/me'),

  // Datasets
  datasets: () => request<{ datasets: Dataset[] }>('/api/datasets'),
  dataset: (id: number) => request<{ dataset: Dataset; columns: Column[]; sample: Record<string, unknown>[] }>(`/api/datasets/${id}`),
  uploadDataset: (file: File, name: string, dateColumn?: string) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('name', name);
    if (dateColumn) fd.append('date_column', dateColumn);
    return fetch(`${BASE}/api/datasets/upload`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: fd,
    }).then(async (r) => {
      if (!r.ok) throw new Error((await r.json()).error ?? 'Upload failed');
      return r.json() as Promise<{ id: number; rowCount: number }>;
    });
  },
  createConnector: (body: Record<string, unknown>) =>
    request<{ id: number; rowCount: number }>('/api/datasets/connectors', { method: 'POST', body: JSON.stringify(body) }),

  // Metrics
  metrics: () => request<{ metrics: Metric[] }>('/api/metrics'),
  runMetric: (body: { metric: string | number; from?: string; to?: string; equals?: Record<string, string | string[]> }) =>
    request<MetricResult>('/api/metrics/run', { method: 'POST', body: JSON.stringify(body) }),
  createMetric: (body: Record<string, unknown>) =>
    request<{ id: number }>('/api/metrics', { method: 'POST', body: JSON.stringify(body) }),

  // Dashboards
  dashboards: () => request<{ dashboards: Dashboard[] }>('/api/dashboards'),
  dashboard: (id: number) => request<{ dashboard: Dashboard; widgets: Widget[] }>(`/api/dashboards/${id}`),
  addWidget: (dashboardId: number, body: Record<string, unknown>) =>
    request<{ widgetId: number }>(`/api/dashboards/${dashboardId}/widgets`, { method: 'POST', body: JSON.stringify(body) }),

  // NLQ
  ask: (question: string) => request<NlqAnswer>('/api/nlq/ask', { method: 'POST', body: JSON.stringify({ question }) }),

  // Exports
  exportMetric: (body: { metric: string | number; format: 'csv' | 'pdf'; from?: string; to?: string }) =>
    fetch(`${BASE}/api/exports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    }).then(async (r) => {
      if (!r.ok) throw new Error((await r.json()).error ?? 'Export failed');
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = r.headers.get('content-disposition')?.match(/filename="(.+?)"/)?.[1] ?? 'export';
      a.click();
      URL.revokeObjectURL(url);
    }),

  // Jobs
  jobs: () => request<{ jobs: Job[] }>('/api/jobs'),
  runJob: (id: number) => request<{ ok: boolean; message: string }>(`/api/jobs/${id}/run`, { method: 'POST' }),
  emails: () => request<{ emails: Email[] }>('/api/jobs/emails'),

  // Logs
  logs: () => request<{ logs: QueryLog[] }>('/api/logs'),
};

// Types
export interface Dataset {
  id: number;
  name: string;
  description: string | null;
  source_type: 'file' | 'connector';
  file_format: string | null;
  connector_type: string | null;
  date_column: string | null;
  freshness_at: string | null;
  status: 'ready' | 'stale' | 'error';
  created_at: string;
  row_count: number;
  column_count: number;
}

export interface Column {
  name: string;
  data_type: 'text' | 'number' | 'date' | 'boolean';
  is_metric: boolean;
  is_date: boolean;
}

export interface Metric {
  id: number;
  name: string;
  description: string | null;
  agg: string;
  column_name: string;
  group_by: string | null;
  format: string;
  dataset_id: number;
  dataset_name: string;
}

export interface MetricResult {
  metric: string;
  agg: string;
  format: string;
  value: number | null;
  series?: { key: string; value: number }[];
  rowCount: number;
  durationMs: number;
  sql: string;
}

export interface Dashboard {
  id: number;
  name: string;
  description: string | null;
  category: string | null;
  created_at: string;
}

export interface Widget {
  id: number;
  title: string;
  kind: 'kpi' | 'trend' | 'breakdown' | 'table' | 'nlq';
  chart: string | null;
  width: number;
  height: number;
  nlq_question: string | null;
  metric_id: number | null;
  metric_name: string | null;
  agg: string | null;
  format: string | null;
  group_by: string | null;
  dataset_id: number | null;
  dataset_name: string | null;
}

export interface NlqAnswer {
  metric: string;
  agg: string;
  format: string;
  value: number | null;
  series?: { key: string; value: number }[];
  rowCount: number;
  durationMs: number;
  sql: string;
  question: string;
  interpretation: string;
  columns: string[];
}

export interface Job {
  id: number;
  name: string;
  kind: 'import' | 'email_report';
  cron: string;
  dataset_id: number | null;
  dashboard_id: number | null;
  recipients: string[] | null;
  format: string | null;
  enabled: boolean;
  last_run_at: string | null;
  last_status: string | null;
  last_message: string | null;
  dataset_name: string | null;
  dashboard_name: string | null;
}

export interface Email {
  id: number;
  to_address: string;
  subject: string;
  body: string;
  attachment: string | null;
  sent_at: string;
  job_name: string | null;
}

export interface QueryLog {
  id: number;
  kind: 'metric' | 'nlq' | 'export';
  question: string | null;
  sql: string | null;
  row_count: number | null;
  duration_ms: number | null;
  status: 'ok' | 'error';
  error: string | null;
  created_at: string;
  user_name: string | null;
  user_role: string | null;
  dataset_name: string | null;
}