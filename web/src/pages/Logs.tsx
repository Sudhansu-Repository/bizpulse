import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { api, type QueryLog } from '../api';

const STATUS_ICON: Record<string, React.ReactNode> = {
  ok: <CheckCircle2 className="h-4 w-4 text-green-600" />,
  error: <AlertCircle className="h-4 w-4 text-red-600" />,
};

export default function LogsPage() {
  const [logs, setLogs] = useState<QueryLog[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api.logs().then((r) => setLogs(r.logs)).catch((e) => setError(e.message));
  }, []);

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Query Logs</h1>
        <p className="mt-1 text-sm text-slate-500">Audit trail of metric runs, NLQ questions and exports.</p>
      </div>

      {error && <div className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-600">{error}</div>}

      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50">
            <tr>
              <th className="px-4 py-3 font-medium text-slate-500">Time</th>
              <th className="px-4 py-3 font-medium text-slate-500">User</th>
              <th className="px-4 py-3 font-medium text-slate-500">Kind</th>
              <th className="px-4 py-3 font-medium text-slate-500">Question / SQL</th>
              <th className="px-4 py-3 font-medium text-slate-500">Rows</th>
              <th className="px-4 py-3 font-medium text-slate-500">Duration</th>
              <th className="px-4 py-3 font-medium text-slate-500">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {logs.map((l) => (
              <tr key={l.id} className="hover:bg-slate-50">
                <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">{new Date(l.created_at).toLocaleString()}</td>
                <td className="px-4 py-3 text-slate-700">
                  <span className="text-xs text-slate-400">{l.user_name ?? '—'}</span>
                  {l.user_role && <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] uppercase text-slate-500">{l.user_role[0]}</span>}
                </td>
                <td className="px-4 py-3">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${l.kind === 'nlq' ? 'bg-purple-100 text-purple-700' : l.kind === 'metric' ? 'bg-blue-100 text-blue-700' : 'bg-amber-100 text-amber-700'}`}>
                    {l.kind}
                  </span>
                </td>
                <td className="max-w-xs truncate px-4 py-3 text-xs text-slate-600" title={l.sql ?? l.question ?? ''}>
                  {l.question ?? l.sql ?? '—'}
                </td>
                <td className="px-4 py-3 text-slate-700">{l.row_count ?? '—'}</td>
                <td className="px-4 py-3 text-slate-700">{l.duration_ms != null ? `${l.duration_ms}ms` : '—'}</td>
                <td className="px-4 py-3">{STATUS_ICON[l.status] ?? '—'}</td>
              </tr>
            ))}
            {logs.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-sm text-slate-400">No query logs yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}