import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, Layers } from 'lucide-react';
import { api, type Dashboard } from '../api';

const CATEGORY_COLORS: Record<string, string> = {
  revenue: 'bg-emerald-100 text-emerald-700',
  orders: 'bg-blue-100 text-blue-700',
  customers: 'bg-violet-100 text-violet-700',
  collections: 'bg-amber-100 text-amber-700',
  operations: 'bg-rose-100 text-rose-700',
};

export default function DashboardsPage() {
  const [dashboards, setDashboards] = useState<Dashboard[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api.dashboards().then((r) => setDashboards(r.dashboards)).catch((e) => setError(e.message));
  }, []);

  if (error) return <p className="text-red-600">{error}</p>;

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Dashboards</h1>
          <p className="mt-1 text-sm text-slate-500">Role-based reporting workspaces for your business data.</p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {dashboards.map((db) => (
          <Link
            key={db.id}
            to={`/dashboards/${db.id}`}
            className="group rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-brand-300 hover:shadow-md"
          >
            <div className="mb-3 flex items-start justify-between">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                <BarChart3 className="h-5 w-5" />
              </div>
              {db.category && (
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${CATEGORY_COLORS[db.category] ?? 'bg-slate-100 text-slate-600'}`}>
                  {db.category}
                </span>
              )}
            </div>
            <h3 className="font-semibold text-slate-900 group-hover:text-brand-700">{db.name}</h3>
            <p className="mt-1 text-sm text-slate-500 line-clamp-2">{db.description}</p>
            <div className="mt-3 flex items-center gap-1 text-xs text-slate-400">
              <Layers className="h-3.5 w-3.5" />
              View widgets
            </div>
          </Link>
        ))}
        {dashboards.length === 0 && (
          <p className="col-span-full text-sm text-slate-500">No dashboards available for your role.</p>
        )}
      </div>
    </div>
  );
}