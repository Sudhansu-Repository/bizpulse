import { useEffect, useState, type FormEvent } from 'react';
import { Database, Upload, Link2, Loader2, Trash2 } from 'lucide-react';
import { api, type Dataset } from '../api';

export default function DatasetsPage() {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [error, setError] = useState('');
  const [showUpload, setShowUpload] = useState(false);
  const [showConnector, setShowConnector] = useState(false);

  const load = () => {
    api.datasets().then((r) => setDatasets(r.datasets)).catch((e) => setError(e.message));
  };

  useEffect(() => { load(); }, []);

  const deleteDataset = async (id: number) => {
    if (!confirm('Delete this dataset and all its rows?')) return;
    try {
      const res = await fetch(`/api/datasets/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${localStorage.getItem('bp_token')}` } });
      if (!res.ok) throw new Error((await res.json()).error);
      load();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Datasets</h1>
          <p className="mt-1 text-sm text-slate-500">Upload files or connect databases to build reports on.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => { setShowUpload(true); setShowConnector(false); }} className="flex items-center gap-2 rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800">
            <Upload className="h-4 w-4" /> Upload
          </button>
          <button onClick={() => { setShowConnector(true); setShowUpload(false); }} className="flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">
            <Link2 className="h-4 w-4" /> Connector
          </button>
        </div>
      </div>

      {error && <div className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-600">{error}</div>}

      {showUpload && <UploadForm onDone={() => { setShowUpload(false); load(); }} />}
      {showConnector && <ConnectorForm onDone={() => { setShowConnector(false); load(); }} />}

      <div className="space-y-3">
        {datasets.map((ds) => (
          <div key={ds.id} className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                <Database className="h-5 w-5" />
              </div>
              <div>
                <p className="font-medium text-slate-900">{ds.name}</p>
                <p className="text-xs text-slate-500">
                  {ds.source_type === 'file' ? `📁 ${ds.file_format?.toUpperCase()}` : `🔗 ${ds.connector_type}`}
                  {' · '}{ds.row_count.toLocaleString()} rows · {ds.column_count} cols
                  {ds.freshness_at && ` · synced ${new Date(ds.freshness_at).toLocaleDateString()}`}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ds.status === 'ready' ? 'bg-green-100 text-green-700' : ds.status === 'stale' ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700'}`}>
                {ds.status}
              </span>
              <button onClick={() => deleteDataset(ds.id)} className="rounded p-1.5 text-slate-400 hover:text-red-600" title="Delete">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
        {datasets.length === 0 && !error && (
          <p className="text-sm text-slate-500">No datasets yet. Upload a CSV/XLSX or connect a database.</p>
        )}
      </div>
    </div>
  );
}

function UploadForm({ onDone: done }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file || !name.trim()) return;
    setLoading(true);
    setError('');
    try {
      await api.uploadDataset(file, name.trim());
      done();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={submit} className="mb-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <h3 className="mb-4 font-semibold text-slate-900">Upload a file</h3>
      <label className="mb-3 block">
        <span className="mb-1 block text-sm font-medium text-slate-700">Name</span>
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} required className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:ring-1 focus:ring-brand-600 focus:outline-none" placeholder="e.g. Sales Q1 2026" />
      </label>
      <label className="mb-4 block">
        <span className="mb-1 block text-sm font-medium text-slate-700">CSV or XLSX file</span>
        <input type="file" accept=".csv,.xlsx,.xls" onChange={(e) => setFile(e.target.files?.[0] ?? null)} required className="block w-full text-sm text-slate-500 file:mr-4 file:rounded-lg file:border-0 file:bg-brand-50 file:px-4 file:py-2 file:text-sm file:font-medium file:text-brand-700 hover:file:bg-brand-100" />
      </label>
      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
      <button type="submit" disabled={loading} className="flex items-center gap-2 rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-60">
        {loading && <Loader2 className="h-4 w-4 animate-spin" />}
        Upload & Process
      </button>
    </form>
  );
}

function ConnectorForm({ onDone: done }: { onDone: () => void }) {
  const [form, setForm] = useState({ name: '', connector_type: 'postgres', host: '', port: '', database: '', user: '', password: '', query: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await api.createConnector({ ...form, port: Number(form.port) || (form.connector_type === 'postgres' ? 5432 : 3306) });
      done();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={submit} className="mb-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <h3 className="mb-4 font-semibold text-slate-900">Connect a database</h3>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Name</span>
          <input type="text" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Type</span>
          <select value={form.connector_type} onChange={(e) => setForm({ ...form, connector_type: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none">
            <option value="postgres">PostgreSQL</option>
            <option value="mysql">MySQL</option>
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Host</span>
          <input type="text" value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} required className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Port</span>
          <input type="number" value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Database</span>
          <input type="text" value={form.database} onChange={(e) => setForm({ ...form, database: e.target.value })} required className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">User</span>
          <input type="text" value={form.user} onChange={(e) => setForm({ ...form, user: e.target.value })} required className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Password</span>
          <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">SQL query</span>
          <input type="text" value={form.query} onChange={(e) => setForm({ ...form, query: e.target.value })} required className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none" placeholder="SELECT * FROM orders LIMIT 1000" />
        </label>
      </div>
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      <button type="submit" disabled={loading} className="mt-4 flex items-center gap-2 rounded-lg bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-60">
        {loading && <Loader2 className="h-4 w-4 animate-spin" />}
        Connect & Import
      </button>
    </form>
  );
}