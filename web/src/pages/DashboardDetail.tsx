import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, AreaChart, Area, PieChart, Pie, Cell,
} from 'recharts';
import { Download, FileText, ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, type Dashboard, type Widget, type MetricResult } from '../api';

const COLORS = ['#1d4ed8', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6'];

function formatValue(value: number | null, format: string | null): string {
  if (value == null) return '—';
  if (format === 'currency') return `$${value.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  if (format === 'percent') return `${value.toFixed(1)}%`;
  return value.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

function WidgetCard({ widget }: { widget: Widget }) {
  const [result, setResult] = useState<MetricResult | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!widget.metric_id) return;
    api.runMetric({ metric: widget.metric_id }).then(setResult).catch((e) => setError(e.message));
  }, [widget.metric_id]);

  if (widget.kind === 'nlq') {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h4 className="text-sm font-medium text-slate-500">{widget.title}</h4>
        <p className="mt-2 text-sm italic text-slate-600">"{widget.nlq_question}"</p>
        <Link to="/ask" className="mt-2 inline-block text-xs text-brand-700 hover:underline">Open in Ask page →</Link>
      </div>
    );
  }

  if (error) return <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-600">{error}</div>;
  if (!result) return <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><p className="text-sm text-slate-400">Loading…</p></div>;

  const isKpi = widget.kind === 'kpi' || (!result.series && widget.kind !== 'trend' && widget.kind !== 'breakdown');

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-2 flex items-center justify-between">
        <h4 className="text-sm font-medium text-slate-500">{widget.title}</h4>
        <div className="flex gap-1">
          <button onClick={() => api.exportMetric({ metric: widget.metric_id!, format: 'csv' }).catch((e) => alert(e.message))} className="rounded p-1 text-slate-400 hover:text-brand-700" title="Export CSV">
            <Download className="h-3.5 w-3.5" />
          </button>
          <button onClick={() => api.exportMetric({ metric: widget.metric_id!, format: 'pdf' }).catch((e) => alert(e.message))} className="rounded p-1 text-slate-400 hover:text-brand-700" title="Export PDF">
            <FileText className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {isKpi ? (
        <p className="text-3xl font-bold text-slate-900">{formatValue(result.value, widget.format)}</p>
      ) : result.series && widget.chart === 'line' ? (
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={result.series}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="key" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip />
            <Line type="monotone" dataKey="value" stroke="#1d4ed8" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      ) : result.series && widget.chart === 'area' ? (
        <ResponsiveContainer width="100%" height={200}>
          <AreaChart data={result.series}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="key" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip />
            <Area type="monotone" dataKey="value" stroke="#1d4ed8" fill="#dbeafe" strokeWidth={2} />
          </AreaChart>
        </ResponsiveContainer>
      ) : result.series && widget.chart === 'pie' ? (
        <ResponsiveContainer width="100%" height={200}>
          <PieChart>
            <Pie data={result.series} dataKey="value" nameKey="key" cx="50%" cy="50%" outerRadius={80} label={({ key }) => key}>
              {result.series.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
            </Pie>
            <Tooltip />
          </PieChart>
        </ResponsiveContainer>
      ) : result.series ? (
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={result.series}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="key" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip />
            <Bar dataKey="value" fill="#1d4ed8" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      ) : (
        <p className="text-3xl font-bold text-slate-900">{formatValue(result.value, widget.format)}</p>
      )}

      <p className="mt-2 text-xs text-slate-400">{result.rowCount} rows · {result.durationMs}ms</p>
    </div>
  );
}

export default function DashboardDetail() {
  const { id } = useParams();
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [widgets, setWidgets] = useState<Widget[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api.dashboard(Number(id)).then((r) => { setDashboard(r.dashboard); setWidgets(r.widgets); }).catch((e) => setError(e.message));
  }, [id]);

  if (error) return <p className="text-red-600">{error}</p>;
  if (!dashboard) return <p className="text-sm text-slate-400">Loading…</p>;

  return (
    <div>
      <Link to="/" className="mb-4 inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="h-4 w-4" /> All dashboards
      </Link>
      <h1 className="text-2xl font-bold text-slate-900">{dashboard.name}</h1>
      <p className="mt-1 text-sm text-slate-500">{dashboard.description}</p>

      <div className="mt-6 grid grid-cols-12 gap-4">
        {widgets.map((w) => (
          <div key={w.id} className={`col-span-12 ${w.width <= 3 ? 'sm:col-span-4 lg:col-span-3' : w.width <= 4 ? 'sm:col-span-6 lg:col-span-4' : 'sm:col-span-12 lg:col-span-6'}`}>
            <WidgetCard widget={w} />
          </div>
        ))}
      </div>
    </div>
  );
}