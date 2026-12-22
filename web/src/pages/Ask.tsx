import { useState, type FormEvent } from 'react';
import { MessageSquareText, Loader2, SendHorizontal } from 'lucide-react';
import { api, type NlqAnswer } from '../api';

export default function AskPage() {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<NlqAnswer | null>(null);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const ans = await api.ask(question.trim());
      setResult(ans);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Ask a Question</h1>
        <p className="mt-1 text-sm text-slate-500">Ask a business question about your datasets in plain English.</p>
      </div>

      <form onSubmit={submit} className="mb-8 flex gap-2">
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="e.g. total revenue by region for January 2026"
          className="flex-1 rounded-lg border border-slate-300 px-4 py-2.5 text-sm focus:border-brand-600 focus:ring-1 focus:ring-brand-600 focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="flex items-center gap-2 rounded-lg bg-brand-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-brand-800 disabled:opacity-60"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <SendHorizontal className="h-4 w-4" />}
          Ask
        </button>
      </form>

      {error && <div className="mb-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-600">{error}</div>}

      {result && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-start gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
              <MessageSquareText className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm text-slate-400">Question</p>
              <p className="text-base font-medium text-slate-900">{result.question}</p>
            </div>
          </div>

          <p className="text-sm italic text-slate-500">{result.interpretation}</p>

          <div className="mt-4 rounded-lg bg-slate-50 p-4 font-mono text-xs text-slate-600">-- SQL used:\n{result.sql}</div>

          <div className="mt-6 grid grid-cols-2 gap-6 sm:grid-cols-4">
            <div className="rounded-lg bg-slate-50 p-4 text-center">
              <p className="text-2xl font-bold text-slate-900">
                {result.value != null ? result.format === 'currency' ? `$${result.value.toLocaleString('en-US', { maximumFractionDigits: 0 })}` : result.format === 'percent' ? `${result.value.toFixed(1)}%` : result.value.toLocaleString('en-US', { maximumFractionDigits: 1 }) : '—'}
              </p>
              <p className="mt-1 text-xs text-slate-500 capitalize">{result.metric} ({result.agg})</p>
            </div>
            <div className="rounded-lg bg-slate-50 p-4 text-center">
              <p className="text-2xl font-bold text-slate-900">{result.rowCount}</p>
              <p className="mt-1 text-xs text-slate-500">Rows</p>
            </div>
            <div className="rounded-lg bg-slate-50 p-4 text-center">
              <p className="text-2xl font-bold text-slate-900">{result.durationMs}<span className="text-sm font-normal text-slate-400">ms</span></p>
              <p className="mt-1 text-xs text-slate-500">Duration</p>
            </div>
            <div className="rounded-lg bg-slate-50 p-4 text-center">
              <p className="text-2xl font-bold text-slate-900">{result.columns.length}</p>
              <p className="mt-1 text-xs text-slate-500">Columns</p>
            </div>
          </div>

          {result.series && result.series.length > 0 && (
            <div className="mt-6">
              <h3 className="mb-2 text-sm font-medium text-slate-700">Breakdown</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <th className="pb-2 pr-4">Key</th>
                      <th className="pb-2">Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.series.slice(0, 20).map((s, i) => (
                      <tr key={i} className="border-b border-slate-100">
                        <td className="py-2 pr-4 text-slate-900">{s.key}</td>
                        <td className="py-2 font-medium text-slate-900">{s.value.toLocaleString('en-US', { maximumFractionDigits: 1 })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}