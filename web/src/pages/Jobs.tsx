import { useEffect, useState } from 'react';
import { Play, Mail, Loader2 } from 'lucide-react';
import { api, type Job, type Email } from '../api';

export default function JobsPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [emails, setEmails] = useState<Email[]>([]);
  const [error, setError] = useState('');
  const [running, setRunning] = useState<number | null>(null);

  const load = () => {
    Promise.all([api.jobs(), api.emails()])
      .then(([jr, er]) => { setJobs(jr.jobs); setEmails(er.emails); })
      .catch((e) => setError(e.message));
  };

  useEffect(() => { load(); }, []);

  const runJob = async (id: number) => {
    setRunning(id);
    try {
      await api.runJob(id);
      load();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Run failed');
    } finally {
      setRunning(null);
    }
  };

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Jobs & Reports</h1>
        <p className="mt-1 text-sm text-slate-500">Scheduled imports, report deliveries and the email outbox.</p>
      </div>

      {error && <div className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-600">{error}</div>}

      <h2 className="mb-3 text-lg font-semibold text-slate-800">Scheduled Jobs</h2>
      <div className="mb-8 space-y-3">
        {jobs.map((j) => (
          <div key={j.id} className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div>
              <p className="font-medium text-slate-900">{j.name}</p>
              <p className="text-xs text-slate-500">
                {j.kind === 'import' ? `📥 Import ${j.dataset_name ?? ''}` : `📧 Report ${j.dashboard_name ?? ''}`}
                {' · '}<span className="font-mono">{j.cron}</span>
                {j.last_run_at && ` · last ${new Date(j.last_run_at).toLocaleString()}`}
                {j.last_status && ` · ${j.last_status}${j.last_message ? ': ' + j.last_message : ''}`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${j.enabled ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'}`}>
                {j.enabled ? 'active' : 'paused'}
              </span>
              <button onClick={() => runJob(j.id)} disabled={running === j.id} className="rounded p-1.5 text-slate-400 hover:text-brand-700" title="Run now">
                {running === j.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              </button>
            </div>
          </div>
        ))}
        {jobs.length === 0 && <p className="text-sm text-slate-500">No scheduled jobs.</p>}
      </div>

      <h2 className="mb-3 text-lg font-semibold text-slate-800">Email Outbox</h2>
      <div className="space-y-3">
        {emails.map((e) => (
          <div key={e.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between">
              <div>
                <p className="flex items-center gap-2 font-medium text-slate-900">
                  <Mail className="h-4 w-4 text-brand-600" />
                  {e.subject}
                </p>
                <p className="text-xs text-slate-500">
                  To: {e.to_address}{e.job_name ? ` · via ${e.job_name}` : ''}
                  {' · '}{new Date(e.sent_at).toLocaleString()}
                </p>
              </div>
              {e.attachment && <a href={e.attachment} className="text-xs text-brand-700 hover:underline" download>Download</a>}
            </div>
            <p className="mt-1 text-sm text-slate-600">{e.body}</p>
          </div>
        ))}
        {emails.length === 0 && <p className="text-sm text-slate-500">No email deliveries yet.</p>}
      </div>
    </div>
  );
}