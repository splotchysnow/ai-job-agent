'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { API_BASE, apiFetch, errorMessage } from '@/lib/api';
import { ErrorBanner, PageHeader, Spinner, Toggle } from '@/components/ui';

const DATE_LABELS = { '24hours': '24h', '3days': '3d', '1week': '1wk', '2weeks': '2wk' } as const;
const MAX_POLL_FAILURES = 5;

type FetchStatus = {
  status: 'running' | 'done' | 'error';
  page: number;
  total_pages: number;
  fetched: number;
  error?: string;
};

type Session = {
  id: string;
  name: string;
  status: 'running' | 'done' | 'error';
  job_count: number;
  created_at: string;
};

export default function JobFetchPage() {
  const [jobTitle, setJobTitle] = useState('Software Engineer');
  const [location, setLocation] = useState('');
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [datePosted, setDatePosted] = useState<'24hours' | '3days' | '1week' | '2weeks'>('1week');
  const [maxPages, setMaxPages] = useState(5);
  const [sessionName, setSessionName] = useState('');

  const [fetchStatus, setFetchStatus] = useState<FetchStatus | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [fetchLoading, setFetchLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    loadSessions();
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, []);

  async function loadSessions() {
    setSessionsLoading(true);
    try {
      const data = await apiFetch<{ sessions?: Session[] }>('/jobs/sessions');
      setSessions(data.sessions ?? []);
    } catch (e) {
      setError(`Could not load sessions: ${errorMessage(e)}`);
    } finally {
      setSessionsLoading(false);
    }
  }

  async function startFetch() {
    setFetchLoading(true);
    setFetchStatus(null);
    setError(null);
    try {
      const { task_id, session_id } = await apiFetch<{ task_id: string; session_id: string }>('/jobs/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          job_area: jobTitle,
          location,
          remote_only: remoteOnly,
          date_posted: datePosted,
          max_page: maxPages,
          name: sessionName,
        }),
      });
      setActiveSessionId(session_id);
      pollStatus(task_id);
    } catch (e) {
      setError(`Fetch failed: ${errorMessage(e)}`);
      setFetchLoading(false);
    }
  }

  function pollStatus(taskId: string) {
    if (pollRef.current) clearInterval(pollRef.current);
    let failures = 0;
    const stop = (message?: string) => {
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = null;
      setFetchLoading(false);
      if (message) setError(message);
      loadSessions();
    };
    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`${API_BASE}/jobs/fetch/status/${encodeURIComponent(taskId)}`);
        if (res.status === 404) {
          // Status expired or the backend restarted mid-fetch — stop instead of polling forever.
          stop('Lost track of this fetch. Check the session list below.');
          return;
        }
        if (!res.ok) throw new Error(`status ${res.status}`);
        failures = 0;
        const status: FetchStatus = await res.json();
        setFetchStatus(status);
        if (status.status === 'done' || status.status === 'error') {
          stop(status.status === 'error' ? status.error || 'Fetch failed' : undefined);
        }
      } catch {
        // One dropped poll shouldn't abandon a fetch that's still running server-side.
        failures += 1;
        if (failures >= MAX_POLL_FAILURES) stop('Lost connection to the backend while fetching.');
      }
    }, 2000);
  }

  const fetchProgress = fetchStatus
    ? Math.round((fetchStatus.page / Math.max(fetchStatus.total_pages, 1)) * 100)
    : 0;

  function statusDot(s: Session['status']) {
    if (s === 'done') return 'bg-good';
    if (s === 'error') return 'bg-low';
    return 'bg-mid animate-pulse';
  }

  const autoName = `${jobTitle || 'Software Engineer'}${location ? ' · ' + location : ''} · ${DATE_LABELS[datePosted]}`;

  return (
    <main className="mx-auto max-w-6xl px-5 pb-16 pt-12 sm:px-8">
      <PageHeader
        eyebrow="Find jobs"
        title={<>Cast a <em className="text-accent">wide</em> net.</>}
        subtitle="Pull fresh postings into a named search session. Then score every one of them against your resume on the Match page."
      />

      {error && <ErrorBanner message={error} onClose={() => setError(null)} />}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        {/* ── Search form ─────────────────────────────────── */}
        <section className="card p-6">
          <p className="eyebrow mb-5">New search</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Job title">
              <input className="field" value={jobTitle} onChange={e => setJobTitle(e.target.value)} disabled={fetchLoading} placeholder="e.g. Software Engineer" />
            </Field>
            <Field label="Location (optional)">
              <input className="field" value={location} onChange={e => setLocation(e.target.value)} disabled={fetchLoading} placeholder="e.g. San Diego, CA" />
            </Field>
          </div>

          <div className="mt-5">
            <span className="mb-1.5 block text-xs font-medium text-muted">Posted within</span>
            <div className="segmented w-full">
              {(Object.keys(DATE_LABELS) as (keyof typeof DATE_LABELS)[]).map(key => (
                <button
                  key={key}
                  className="flex-1"
                  aria-pressed={datePosted === key}
                  disabled={fetchLoading}
                  onClick={() => setDatePosted(key)}
                >
                  {DATE_TEXT[key]}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-5">
            <div className="mb-1.5 flex items-baseline justify-between text-xs">
              <span className="font-medium text-muted">Pages</span>
              <span className="text-faint"><span className="font-mono text-ink">{maxPages}</span> · up to {maxPages * 10} jobs</span>
            </div>
            <input
              type="range" min={1} max={10} value={maxPages}
              onChange={e => setMaxPages(Number(e.target.value))}
              disabled={fetchLoading}
              className="w-full accent-[var(--accent)]"
            />
          </div>

          <div className="mt-5">
            <Field label="Session name (optional)">
              <input className="field" value={sessionName} onChange={e => setSessionName(e.target.value)} disabled={fetchLoading} placeholder={autoName} />
            </Field>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
            <Toggle checked={remoteOnly} onChange={setRemoteOnly} label="Remote only" disabled={fetchLoading} />
            <button onClick={startFetch} disabled={fetchLoading || !jobTitle.trim()} className="btn btn-primary !px-6 !py-2.5">
              {fetchLoading ? <><Spinner /> Fetching…</> : 'Fetch jobs →'}
            </button>
          </div>

          {fetchStatus && (
            <div className="rise mt-5 rounded-xl bg-sunk p-4">
              <div className="mb-2 flex justify-between text-xs">
                <span className={fetchStatus.status === 'error' ? 'text-low' : 'text-ink-soft'}>
                  {fetchStatus.status === 'done'
                    ? `Done. ${fetchStatus.fetched} jobs saved.`
                    : fetchStatus.status === 'error'
                    ? `Error: ${fetchStatus.error}`
                    : `Page ${fetchStatus.page} of ${fetchStatus.total_pages} · ${fetchStatus.fetched} jobs so far`}
                </span>
                <span className="font-mono text-muted">{fetchProgress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${fetchStatus.status === 'error' ? 'bg-low' : fetchStatus.status === 'done' ? 'bg-good' : 'bg-accent'}`}
                  style={{ width: `${fetchProgress}%` }}
                />
              </div>
              {fetchStatus.status === 'done' && fetchStatus.fetched > 0 && activeSessionId && (
                <Link href={`/job-match?session_id=${activeSessionId}`} className="btn btn-accent mt-4 w-full">
                  Match these {fetchStatus.fetched} jobs against your resume →
                </Link>
              )}
            </div>
          )}
        </section>

        {/* ── Sessions ────────────────────────────────────── */}
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-6 py-4">
            <p className="eyebrow">Search sessions</p>
            <button onClick={loadSessions} disabled={sessionsLoading} className="btn btn-ghost text-xs">
              {sessionsLoading ? <><Spinner /> Loading</> : '↻ Refresh'}
            </button>
          </div>

          {sessions.length === 0 ? (
            <div className="px-6 py-16 text-center">
              {sessionsLoading ? (
                <div className="mx-auto flex max-w-xs flex-col gap-3">
                  {[100, 80, 90].map((w, i) => <div key={i} className="skeleton h-4" style={{ width: `${w}%` }} />)}
                </div>
              ) : (
                <>
                  <p className="font-display text-2xl text-ink">No searches yet</p>
                  <p className="mt-1 text-sm text-muted">Run your first fetch and it will show up here.</p>
                </>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {sessions.map(s => (
                <li key={s.id} className="flex items-center gap-4 px-6 py-3.5 transition-colors hover:bg-sunk">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${statusDot(s.status)}`} title={s.status} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{s.name}</p>
                    <p className="mt-0.5 text-xs text-faint">
                      {new Date(s.created_at).toLocaleDateString()} · {s.job_count} job{s.job_count !== 1 ? 's' : ''}
                      {s.status === 'error' && <span className="text-low"> · failed</span>}
                      {s.status === 'running' && <span className="text-mid"> · running</span>}
                    </p>
                  </div>
                  {s.status === 'done' && s.job_count > 0 && (
                    <Link href={`/job-match?session_id=${s.id}`} className="btn btn-outline !px-3 !py-1 text-xs">
                      Match →
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}

const DATE_TEXT = { '24hours': '24 hours', '3days': '3 days', '1week': 'Week', '2weeks': '2 weeks' } as const;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
    </label>
  );
}
