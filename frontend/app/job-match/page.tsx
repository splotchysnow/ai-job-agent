'use client';

import { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { apiFetch, errorMessage } from '@/lib/api';
import { ErrorBanner, PageHeader, ScoreRing, Spinner } from '@/components/ui';

type Session = {
  id: string;
  name: string;
  status: 'running' | 'done' | 'error';
  job_count: number;
  created_at: string;
};

type Job = {
  id: string;
  title: string;
  company: string;
  location: string | null;
  salary?: string | null;
  score: number;
  url: string;
  posted_at: string | null;
  description: string;
};

function formatPosted(postedAt: string | null): string | null {
  if (!postedAt) return null;
  // Postgres "YYYY-MM-DD HH:MM:SS+00" text isn't ISO; swap the space so Date can parse it.
  const d = new Date(postedAt.replace(' ', 'T').replace(/\+00$/, 'Z'));
  return Number.isNaN(d.getTime()) ? postedAt : `Posted ${d.toLocaleDateString()}`;
}

function JobMatchContent() {
  const params = useSearchParams();
  const router = useRouter();

  // Hand a job to the Compose page so the user doesn't have to copy/paste it.
  function draftFor(job: Job) {
    sessionStorage.setItem('composeJob', JSON.stringify({
      description: job.description,
      title: job.title,
      company: job.company,
    }));
    router.push('/');
  }

  const [sessions, setSessions] = useState<Session[]>([]);
  const [selectedSession, setSelectedSession] = useState<Session | null>(null);
  const [resume, setResume] = useState('');
  const [jobs, setJobs] = useState<Job[]>([]);
  const [minScore, setMinScore] = useState(60);
  const [expanded, setExpanded] = useState<string | null>(null);

  const [matchLoading, setMatchLoading] = useState(false);
  const [resultsLoading, setResultsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastMatched, setLastMatched] = useState<string | null>(null);
  const [resumeHash, setResumeHash] = useState<string | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem('resume') || localStorage.getItem('resumeBullets');
    if (saved) setResume(saved);

    loadSessions(params.get('session_id') ?? undefined);
  }, [params]);

  useEffect(() => {
    localStorage.setItem('resume', resume);
  }, [resume]);

  async function loadSessions(preselectId?: string) {
    try {
      const data = await apiFetch<{ sessions?: Session[] }>('/jobs/sessions');
      const list: Session[] = (data.sessions ?? []).filter((s: Session) => s.status === 'done' && s.job_count > 0);
      setSessions(list);

      if (preselectId) {
        const found = list.find(s => s.id === preselectId);
        if (found) setSelectedSession(found);
      } else if (list.length > 0) {
        setSelectedSession(list[0]);
      }
    } catch (e) {
      setError(`Could not load sessions: ${errorMessage(e)}`);
    }
  }

  async function runMatch() {
    if (!selectedSession) return;
    if (!resume.trim()) {
      setError('Paste your resume text first.');
      return;
    }
    setMatchLoading(true);
    setError(null);
    try {
      const { resume_hash, failed } = await apiFetch<{ resume_hash: string; failed?: number }>('/jobs/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resume_bullets: resume, session_id: selectedSession.id }),
      });
      if (failed) setError(`${failed} job(s) couldn't be scored this time. Run the match again to retry them.`);
      const ts = new Date().toLocaleString();
      setResumeHash(resume_hash);
      setLastMatched(ts);
      await loadResults(resume_hash, selectedSession.id);
    } catch (e) {
      setError(`Match failed: ${errorMessage(e)}`);
    } finally {
      setMatchLoading(false);
    }
  }

  async function loadResults(hash: string, sessionId: string) {
    setResultsLoading(true);
    try {
      const qs = new URLSearchParams({ resume_hash: hash, session_id: sessionId, min_score: '0' });
      const data = await apiFetch<{ jobs: Job[] }>(`/jobs/results?${qs}`);
      setJobs(data.jobs);
    } catch (e) {
      setError(`Could not load results: ${errorMessage(e)}`);
    } finally {
      setResultsLoading(false);
    }
  }

  const visible = jobs.filter(j => j.score >= minScore);
  const strong = jobs.filter(j => j.score >= 75).length;

  return (
    <main className="mx-auto max-w-6xl px-5 pb-16 pt-12 sm:px-8">
      <PageHeader
        eyebrow="Match"
        title={<>Find the <em className="text-accent">right</em> ones.</>}
        subtitle="Pick a search session and score every job in it against your resume. Strong matches rise to the top."
      />

      {error && <ErrorBanner message={error} onClose={() => setError(null)} />}

      <div className="grid items-stretch gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        {/* ── Session picker ──────────────────────────────── */}
        <section className="card flex flex-col overflow-hidden">
          <div className="border-b border-line px-6 py-4">
            <p className="eyebrow">1 · Session</p>
          </div>
          {sessions.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
              <p className="font-display text-2xl text-ink">No sessions yet</p>
              <p className="mt-1 text-sm text-muted">
                <Link href="/job-fetch" className="link">Fetch some jobs</Link> first.
              </p>
            </div>
          ) : (
            <ul className="max-h-[320px] flex-1 divide-y divide-line overflow-y-auto">
              {sessions.map(s => {
                const active = selectedSession?.id === s.id;
                return (
                  <li key={s.id}>
                    <button
                      onClick={() => { setSelectedSession(s); setJobs([]); setLastMatched(null); setResumeHash(null); }}
                      aria-pressed={active}
                      className={`flex w-full items-center gap-3 px-6 py-3.5 text-left transition-colors ${active ? 'bg-accent-soft' : 'hover:bg-sunk'}`}
                    >
                      <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border ${active ? 'border-accent bg-accent' : 'border-line-strong'}`}>
                        {active && <span className="h-1.5 w-1.5 rounded-full bg-paper" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-ink">{s.name}</p>
                        <p className="mt-0.5 text-xs text-faint">{new Date(s.created_at).toLocaleDateString()}</p>
                      </div>
                      <span className="chip">{s.job_count} jobs</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* ── Resume ──────────────────────────────────────── */}
        <section className="card flex flex-col p-6">
          <div className="mb-3 flex items-center justify-between">
            <p className="eyebrow">2 · Resume</p>
            {resume && <span className="font-mono text-xs text-faint">{resume.length.toLocaleString()} chars</span>}
          </div>
          <textarea
            value={resume}
            onChange={e => setResume(e.target.value)}
            placeholder="Paste your resume text here…"
            className="field min-h-[200px] flex-1"
          />
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted">
              {selectedSession
                ? lastMatched
                  ? <>Matched {lastMatched}</>
                  : <>Ready to score <span className="font-medium text-ink">{selectedSession.job_count} jobs</span></>
                : 'Select a session first.'}
            </p>
            <div className="flex items-center gap-2">
              {resumeHash && selectedSession && !matchLoading && (
                <button onClick={() => loadResults(resumeHash, selectedSession.id)} disabled={resultsLoading} className="btn btn-ghost text-xs">
                  ↻ Refresh
                </button>
              )}
              <button
                onClick={runMatch}
                disabled={matchLoading || resultsLoading || !selectedSession || !resume.trim()}
                className="btn btn-primary !px-6 !py-2.5"
              >
                {matchLoading ? <><Spinner /> Scoring…</> : resultsLoading ? <><Spinner /> Loading…</> : 'Score jobs →'}
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* ── Results ─────────────────────────────────────────── */}
      <section className="mt-12">
        {jobs.length > 0 && (
          <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="eyebrow">Results</p>
              <h2 className="mt-1 font-display text-3xl text-ink">
                <span className="text-good">{strong}</span> strong match{strong !== 1 ? 'es' : ''}
                <span className="text-faint"> of {jobs.length}</span>
              </h2>
            </div>
            <div className="flex min-w-[260px] items-center gap-3">
              <span className="whitespace-nowrap text-xs text-muted">Min score <span className="font-mono text-ink">{minScore}</span></span>
              <input
                type="range" min={0} max={100} step={5} value={minScore}
                onChange={e => setMinScore(Number(e.target.value))}
                className="flex-1 accent-[var(--accent)]"
              />
            </div>
          </div>
        )}

        {(matchLoading || resultsLoading) && jobs.length === 0 && (
          <div className="card divide-y divide-line">
            {[0, 1, 2].map(i => (
              <div key={i} className="flex items-center gap-4 p-5">
                <div className="skeleton h-12 w-12 !rounded-full" />
                <div className="flex flex-1 flex-col gap-2">
                  <div className="skeleton h-4 w-1/2" />
                  <div className="skeleton h-3 w-1/3" />
                </div>
              </div>
            ))}
          </div>
        )}

        {visible.length === 0 && !matchLoading && !resultsLoading && (
          <div className="rounded-2xl border border-dashed border-line-strong px-6 py-16 text-center">
            <p className="font-display text-2xl text-ink">
              {jobs.length > 0 ? 'Nothing above the bar' : 'No scores yet'}
            </p>
            <p className="mt-1 text-sm text-muted">
              {jobs.length > 0
                ? `All ${jobs.length} jobs scored below ${minScore}. Lower the slider to see them.`
                : 'Pick a session, add your resume, and hit Score jobs.'}
            </p>
          </div>
        )}

        {visible.length > 0 && (
          <div className="card divide-y divide-line overflow-hidden">
            {visible.map(job => {
              const open = expanded === job.id;
              return (
                <div key={job.id} className="rise">
                  <div className="flex items-center gap-4 p-5">
                    <ScoreRing score={job.score} threshold={75} size={52} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-[15px] font-semibold text-ink">{job.title}</h3>
                        {job.salary && <span className="chip">{job.salary}</span>}
                      </div>
                      <p className="mt-0.5 truncate text-sm text-muted">
                        {[job.company, job.location, formatPosted(job.posted_at)].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button onClick={() => setExpanded(open ? null : job.id)} className="btn btn-ghost text-xs" aria-expanded={open}>
                        {open ? 'Hide' : 'Details'}
                      </button>
                      <button onClick={() => draftFor(job)} className="btn btn-outline !px-3.5 !py-1.5 text-[13px]" title="Open in Compose with this job filled in">
                        Draft email
                      </button>
                      <a href={job.url} target="_blank" rel="noopener noreferrer" className="btn btn-accent !px-4 !py-1.5 text-[13px]">
                        Apply ↗
                      </a>
                    </div>
                  </div>
                  {open && (
                    <div className="rise border-t border-line bg-sunk/60 px-5 py-5 sm:pl-[88px]">
                      <p className="eyebrow mb-2">Job description</p>
                      <p className="max-h-[420px] select-text overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-ink-soft">
                        {job.description}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}

export default function JobMatchPage() {
  return (
    <Suspense>
      <JobMatchContent />
    </Suspense>
  );
}
