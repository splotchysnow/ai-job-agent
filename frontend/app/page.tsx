'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { apiFetch, errorMessage } from '@/lib/api';
import { CopyButton, ErrorBanner, PageHeader, ScoreBadge, ScoreRing, Spinner, Toggle, scoreTone } from '@/components/ui';

type HistoryEntry = {
  id: string;
  jobTitle: string;
  company: string;
  date: string;
  score: number;
  reason: string;
  email: string;
  outputType: 'email' | 'cover_letter';
  jobDescription: string;
  tailoredBullets: string;
  companyResearch: string | null;
};

export default function Home() {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [jobArea, setJobArea] = useState('Software Engineering');
  const [jobDescription, setJobDescription] = useState('');
  const [resumeBullets, setResumeBullets] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [autoExtract, setAutoExtract] = useState(true);
  const [tailoredBullets, setTailoredBullets] = useState('');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [cached, setCached] = useState(false);
  const [showBullets, setShowBullets] = useState(false);
  const [matchScore, setMatchScore] = useState<{ score: number; reason: string } | null>(null);
  const [outputType, setOutputType] = useState<'email' | 'cover_letter'>('email');
  const [companyResearch, setCompanyResearch] = useState<string | null>(null);
  const [researching, setResearching] = useState(false);
  const [importing, setImporting] = useState(false);
  const [matchThreshold, setMatchThreshold] = useState(65);
  const [awaitingProceed, setAwaitingProceed] = useState(false);
  const [usedResume, setUsedResume] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fromMatch, setFromMatch] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [expandedHistory, setExpandedHistory] = useState<string | null>(null);
  const [historyPage, setHistoryPage] = useState(0);
  const HISTORY_PAGE_SIZE = 10;
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // A job sent over from the Match page ("Draft email").
    const handoff = sessionStorage.getItem('composeJob');
    if (handoff) {
      sessionStorage.removeItem('composeJob');
      try {
        const job = JSON.parse(handoff) as { description?: string; title?: string; company?: string };
        if (job.description) setJobDescription(job.description);
        if (job.title) setJobTitle(job.title);
        if (job.company) {
          setCompanyName(job.company);
          setCompanyResearch(localStorage.getItem(`research:${job.company.toLowerCase().trim()}`));
        }
        setFromMatch(true);
      } catch {
        // ignore malformed handoff
      }
    }
    setFirstName(localStorage.getItem('firstName') || '');
    setLastName(localStorage.getItem('lastName') || '');
    setJobArea(localStorage.getItem('jobArea') || 'Software Engineering');
    setResumeBullets(localStorage.getItem('resumeBullets') || '');
    setApiKey(localStorage.getItem('apiKey') || '');
    const saved = localStorage.getItem('jobHistory');
    if (saved) {
      try {
        setHistory(JSON.parse(saved));
      } catch {
        // Corrupted history shouldn't break the whole page.
        localStorage.removeItem('jobHistory');
      }
    }
    const ae = localStorage.getItem('autoExtract');
    if (ae !== null) setAutoExtract(ae === 'true');
    const thresh = localStorage.getItem('matchThreshold');
    if (thresh !== null) setMatchThreshold(Number(thresh));
  }, []);

  function handleCompanyNameChange(val: string) {
    setCompanyName(val);
    // Swap in saved research for this company, or clear research that belonged
    // to a different company so it never gets woven into the wrong email.
    const key = val.toLowerCase().trim();
    setCompanyResearch(key ? localStorage.getItem(`research:${key}`) : null);
  }

  function handleFirstNameChange(val: string) {
    setFirstName(val);
    localStorage.setItem('firstName', val);
  }

  function handleLastNameChange(val: string) {
    setLastName(val);
    localStorage.setItem('lastName', val);
  }

  function handleJobAreaChange(val: string) {
    setJobArea(val);
    localStorage.setItem('jobArea', val);
  }

  function handleResumeBulletsChange(val: string) {
    setResumeBullets(val);
    localStorage.setItem('resumeBullets', val);
  }

  function handleApiKeyChange(val: string) {
    setApiKey(val);
    localStorage.setItem('apiKey', val);
  }

  function handleThresholdChange(val: number) {
    const clamped = Math.min(100, Math.max(0, val));
    setMatchThreshold(clamped);
    localStorage.setItem('matchThreshold', String(clamped));
  }

  function apiHeaders(): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers['X-API-Key'] = apiKey;
    return headers;
  }

  async function extractJobInfo() {
    if (!autoExtract) return;
    if (jobDescription.length < 100) return;
    setExtracting(true);
    try {
      const data = await apiFetch<{ job_title: string | null; company_name: string | null }>('/extract-job-info', {
        method: 'POST',
        headers: apiHeaders(),
        body: JSON.stringify({ job_description: jobDescription }),
      });
      if (data.job_title) setJobTitle(data.job_title);
      if (data.company_name) handleCompanyNameChange(data.company_name);
    } catch {
      // Auto-detect is a convenience; the user can still type these in.
    } finally {
      setExtracting(false);
    }
  }

  async function researchCompany() {
    if (!companyName) return;
    setResearching(true);
    setCompanyResearch(null);
    setError(null);
    try {
      const data = await apiFetch<{ summary: string }>('/research', {
        method: 'POST',
        headers: apiHeaders(),
        body: JSON.stringify({ company_name: companyName, job_area: jobArea }),
      });
      setCompanyResearch(data.summary);
      localStorage.setItem(`research:${companyName.toLowerCase().trim()}`, data.summary);
    } catch (e) {
      setError(`Company research failed: ${errorMessage(e)}`);
    } finally {
      setResearching(false);
    }
  }

  async function handleFileImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setError(null);

    try {
      const formData = new FormData();
      formData.append('file', file);
      const headers: Record<string, string> = {};
      if (apiKey) headers['X-API-Key'] = apiKey;
      const { text: rawText } = await apiFetch<{ text: string }>('/extract', { method: 'POST', headers, body: formData });

      const storedRaw = localStorage.getItem('resumeRaw');
      const storedCleaned = localStorage.getItem('resumeCleaned');
      if (storedRaw === rawText && storedCleaned) {
        handleResumeBulletsChange(storedCleaned);
        return;
      }

      const cleanData = await apiFetch<{ cleaned: string }>('/clean-resume', {
        method: 'POST',
        headers: apiHeaders(),
        body: JSON.stringify({ resume_text: rawText }),
      });
      localStorage.setItem('resumeRaw', rawText);
      localStorage.setItem('resumeCleaned', cleanData.cleaned);
      handleResumeBulletsChange(cleanData.cleaned);
    } catch (err) {
      setError(`Resume import failed: ${errorMessage(err)}`);
    } finally {
      setImporting(false);
      e.target.value = '';
    }
  }

  function effectiveResume(): string {
    const storedRaw = localStorage.getItem('resumeRaw');
    const storedCleaned = localStorage.getItem('resumeCleaned');
    if (storedRaw && storedCleaned && resumeBullets.trim() === storedRaw.trim()) {
      return storedCleaned;
    }
    return resumeBullets;
  }

  async function runAgent() {
    setLoading(true);
    setError(null);
    setTailoredBullets('');
    setEmail('');
    setMatchScore(null);
    setAwaitingProceed(false);

    const resume = effectiveResume();
    setUsedResume(resume);

    let matchData: { score: number; reason: string };
    try {
      matchData = await apiFetch<{ score: number; reason: string }>('/match', {
        method: 'POST',
        headers: apiHeaders(),
        body: JSON.stringify({ job_description: jobDescription, resume_bullets: resume, job_area: jobArea }),
      });
    } catch (e) {
      setError(`Match scoring failed: ${errorMessage(e)}`);
      setLoading(false);
      return;
    }
    setMatchScore(matchData);

    if (matchData.score < matchThreshold) {
      setAwaitingProceed(true);
      setLoading(false);
      return;
    }

    await continuePipeline(matchData, resume);
  }

  async function continuePipeline(matchData: { score: number; reason: string }, resume: string) {
    setAwaitingProceed(false);
    setLoading(true);
    setError(null);

    try {
      let bullets = '';
      if (showBullets) {
        const tailorData = await apiFetch<{ tailored_bullets: string; cached: boolean }>('/tailor', {
          method: 'POST',
          headers: apiHeaders(),
          body: JSON.stringify({ job_description: jobDescription, resume_bullets: resume, job_area: jobArea }),
        });
        bullets = tailorData.tailored_bullets;
        setTailoredBullets(bullets);
        setCached(tailorData.cached);
      }

      const draftData = await apiFetch<{ email: string }>('/draft', {
        method: 'POST',
        headers: apiHeaders(),
        body: JSON.stringify({
          job_description: jobDescription,
          tailored_bullets: bullets || resume,
          first_name: firstName,
          last_name: lastName,
          job_area: jobArea,
          company_name: companyName,
          output_type: outputType,
          company_research: companyResearch ?? undefined,
        }),
      });
      const cleanEmail = draftData.email
        .replace(/^-{2,}\s*/gm, '')
        .replace(/\*\*(.*?)\*\*/g, '$1')
        .replace(/\*(.*?)\*/g, '$1')
        .trim();

      setEmail(cleanEmail);

      const entry: HistoryEntry = {
        id: Date.now().toString(),
        jobTitle: jobTitle || 'Untitled',
        company: companyName || '',
        date: new Date().toLocaleDateString(),
        score: matchData.score,
        reason: matchData.reason,
        email: cleanEmail,
        outputType,
        jobDescription,
        tailoredBullets: bullets,
        companyResearch,
      };
      const newHistory = [entry, ...history].slice(0, 100);
      setHistory(newHistory);
      setHistoryPage(0);
      try {
        localStorage.setItem('jobHistory', JSON.stringify(newHistory));
      } catch {
        // Quota exceeded — keep the in-memory history rather than crashing.
      }
    } catch (e) {
      setError(`Generation failed: ${errorMessage(e)}`);
    } finally {
      setLoading(false);
    }
  }

  function clearHistory() {
    setHistory([]);
    setHistoryPage(0);
    localStorage.removeItem('jobHistory');
  }

  const pageCount = Math.ceil(history.length / HISTORY_PAGE_SIZE);
  const outputLabel = outputType === 'cover_letter' ? 'Cover letter' : 'Outreach email';

  return (
    <main className="mx-auto max-w-6xl px-5 pb-16 pt-12 sm:px-8">
      <PageHeader
        eyebrow="Compose"
        title={<>Apply with <em className="text-accent">intent.</em></>}
        subtitle="Paste a job description and your resume. Get an honest match score, bullets tailored to the role, and an outreach email that sounds like you."
      />

      {error && <ErrorBanner message={error} onClose={() => setError(null)} />}

      {fromMatch && (
        <div className="rise mb-6 flex items-center justify-between gap-4 rounded-2xl border border-accent/25 bg-accent-soft px-4 py-3 text-sm text-accent">
          <span>Loaded <b>{jobTitle || 'the job'}</b>{companyName ? <> at <b>{companyName}</b></> : null} from your matches. Hit Run agent when ready.</span>
          <Link href="/job-match" className="shrink-0 font-medium underline-offset-2 hover:underline">← Back to matches</Link>
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* ── Inputs ─────────────────────────────────────────── */}
        <div className="flex flex-col gap-6">
          <StepCard n={1} title="About you" hint="Used to sign off your email.">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="First name">
                <input className="field" placeholder="Ada" value={firstName} onChange={e => handleFirstNameChange(e.target.value)} />
              </Field>
              <Field label="Last name">
                <input className="field" placeholder="Lovelace" value={lastName} onChange={e => handleLastNameChange(e.target.value)} />
              </Field>
              <Field label="Field">
                <select className="field" value={jobArea} onChange={e => handleJobAreaChange(e.target.value)}>
                  {JOB_AREAS.map(a => <option key={a}>{a}</option>)}
                </select>
              </Field>
            </div>
          </StepCard>

          <StepCard
            n={2}
            title="The role"
            hint={autoExtract ? 'Title and company are detected when you click away.' : 'Paste the full posting.'}
            action={extracting ? <span className="chip"><Spinner className="text-accent" /> Detecting</span> : undefined}
          >
            <textarea
              className="field min-h-[220px]"
              placeholder="Paste the job description here…"
              value={jobDescription}
              onChange={e => setJobDescription(e.target.value)}
              onBlur={extractJobInfo}
            />
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="Job title">
                <input className="field" placeholder={autoExtract ? 'Auto-detected' : 'e.g. Backend Engineer'} value={jobTitle} onChange={e => setJobTitle(e.target.value)} />
              </Field>
              <Field label="Company">
                <input className="field" placeholder={autoExtract ? 'Auto-detected' : 'e.g. Acme'} value={companyName} onChange={e => handleCompanyNameChange(e.target.value)} />
              </Field>
            </div>
          </StepCard>

          <StepCard
            n={3}
            title="Your experience"
            hint="Paste bullets or import your resume. Nothing gets invented."
            action={
              <>
                <button onClick={() => fileInputRef.current?.click()} disabled={importing} className="btn btn-outline !px-3.5 !py-1.5 text-[13px]">
                  {importing ? <><Spinner /> Importing</> : <>↑ Import PDF / DOCX</>}
                </button>
                <input ref={fileInputRef} type="file" accept=".pdf,.docx" className="hidden" onChange={handleFileImport} />
              </>
            }
          >
            <textarea
              className="field min-h-[220px]"
              placeholder={'[Acme — Software Engineer]\n• Built a payments API serving 2M requests/day\n• …'}
              value={resumeBullets}
              onChange={e => handleResumeBulletsChange(e.target.value)}
            />
          </StepCard>

          {companyResearch && (
            <section className="card rise p-6">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <p className="eyebrow">Talking points</p>
                  <h3 className="mt-1 font-display text-2xl text-ink">{companyName}</h3>
                </div>
                <button onClick={() => setCompanyResearch(null)} className="btn btn-ghost text-xs">Dismiss</button>
              </div>
              <ul className="flex flex-col gap-3">
                {companyResearch.split('\n').filter(l => l.trim()).map((line, i) => {
                  const [fact, usage] = line.replace(/^•\s*/, '').split(/\s[-—]\s/);
                  return (
                    <li key={i} className="flex gap-3 text-sm leading-relaxed">
                      <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                      <span className="select-text">
                        <span className="text-ink">{fact?.trim()}</span>
                        {usage && <span className="text-muted"> — {usage.trim()}</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>

        {/* ── Controls + score ──────────────────────────────── */}
        <aside className="flex flex-col gap-4 lg:sticky lg:top-20">
          <section className="card p-5">
            <p className="eyebrow mb-3">Output</p>
            <div className="segmented w-full">
              <button className="flex-1" aria-pressed={outputType === 'email'} onClick={() => setOutputType('email')}>Email</button>
              <button className="flex-1" aria-pressed={outputType === 'cover_letter'} onClick={() => setOutputType('cover_letter')}>Cover letter</button>
            </div>

            <div className="mt-4 flex flex-col gap-3">
              <Toggle checked={showBullets} onChange={setShowBullets} label="Tailor resume bullets" />
              <button
                onClick={researchCompany}
                disabled={researching || !companyName}
                className="btn btn-outline w-full"
                title={companyName ? `Search the web for ${companyName}` : 'Add a company name first'}
              >
                {researching ? <><Spinner /> Researching {companyName}</> : companyResearch ? '↻ Refresh company research' : '⌕ Research the company'}
              </button>
            </div>

            <button
              onClick={runAgent}
              disabled={loading || extracting || !jobDescription.trim()}
              className="btn btn-primary mt-5 w-full !py-3 text-[15px]"
            >
              {loading ? <><Spinner /> Working on it…</> : extracting ? <><Spinner /> Reading the posting…</> : 'Run agent →'}
            </button>
            {!jobDescription.trim() && (
              <p className="mt-2 text-center text-xs text-faint">
                Paste a job description, or <Link href="/job-fetch" className="link">find jobs</Link> first.
              </p>
            )}

            <div className="mt-4 border-t border-line pt-3">
              <button onClick={() => setShowSettings(v => !v)} className="flex w-full items-center justify-between text-xs font-medium text-muted hover:text-ink">
                <span>Settings</span>
                <span className={`transition-transform ${showSettings ? 'rotate-180' : ''}`}>⌄</span>
              </button>
              {showSettings && (
                <div className="rise mt-4 flex flex-col gap-4">
                  <Field label="Anthropic API key (optional)">
                    <input className="field font-mono text-[13px]" placeholder="sk-ant-…" type="password" value={apiKey} onChange={e => handleApiKeyChange(e.target.value)} />
                  </Field>
                  <Toggle
                    checked={autoExtract}
                    onChange={next => { setAutoExtract(next); localStorage.setItem('autoExtract', String(next)); }}
                    label="Auto-detect title & company"
                  />
                  <Field label={`Ask before drafting below ${matchThreshold}%`}>
                    <input
                      type="range" min={0} max={100} step={5} value={matchThreshold}
                      onChange={e => handleThresholdChange(Number(e.target.value))}
                      className="w-full accent-[var(--accent)]"
                    />
                  </Field>
                </div>
              )}
            </div>
          </section>

          {matchScore && (
            <section className="card rise p-5">
              <div className="flex items-center gap-4">
                <ScoreRing score={matchScore.score} threshold={matchThreshold} size={84} />
                <div>
                  <p className="eyebrow">Match score</p>
                  <p className={`mt-1 font-display text-2xl ${scoreTone(matchScore.score, matchThreshold).text}`}>
                    {scoreTone(matchScore.score, matchThreshold).label}
                  </p>
                </div>
              </div>
              <p className="mt-4 select-text text-sm leading-relaxed text-ink-soft">{matchScore.reason}</p>

              {awaitingProceed && (
                <div className="mt-4 rounded-xl bg-mid-soft p-3.5">
                  <p className="text-sm text-mid">Below your {matchThreshold}% bar. Draft anyway?</p>
                  <div className="mt-3 flex gap-2">
                    <button onClick={() => continuePipeline(matchScore!, effectiveResume())} className="btn btn-primary !py-1.5 text-[13px]">Draft anyway</button>
                    <button onClick={() => setAwaitingProceed(false)} className="btn btn-ghost text-[13px]">Skip</button>
                  </div>
                </div>
              )}

              {usedResume && (
                <details className="mt-4 border-t border-line pt-3 text-xs">
                  <summary className="cursor-pointer text-muted hover:text-ink">Resume text that was scored</summary>
                  <p className="mt-3 max-h-48 select-text overflow-y-auto whitespace-pre-wrap leading-relaxed text-muted">{usedResume}</p>
                </details>
              )}
            </section>
          )}
        </aside>
      </div>

      {/* ── Generated output ──────────────────────────────────── */}
      {(loading || email || (showBullets && tailoredBullets)) && !awaitingProceed && (
        <section className="mt-10 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <article className="card rise p-7 sm:p-10">
            <div className="mb-6 flex items-center justify-between">
              <p className="eyebrow">{outputLabel}{companyName ? ` · ${companyName}` : ''}</p>
              {email && <CopyButton text={email} />}
            </div>
            {email ? (
              <p className="prose-out select-text">{email}</p>
            ) : (
              <div className="flex flex-col gap-3" aria-label="Drafting">
                {[92, 100, 85, 0, 97, 88, 60].map((w, i) =>
                  w ? <div key={i} className="skeleton h-3.5" style={{ width: `${w}%` }} /> : <div key={i} className="h-2" />
                )}
              </div>
            )}
          </article>

          {showBullets && (tailoredBullets || loading) && (
            <aside className="card rise h-fit p-6">
              <div className="mb-4 flex items-center justify-between">
                <p className="eyebrow">
                  Tailored bullets {cached && tailoredBullets && <span className="ml-1 normal-case tracking-normal text-good">· cached</span>}
                </p>
                {tailoredBullets && <CopyButton text={tailoredBullets} />}
              </div>
              {tailoredBullets ? (
                <BulletList text={tailoredBullets} />
              ) : (
                <div className="flex flex-col gap-2.5">
                  {[100, 90, 95, 80].map((w, i) => <div key={i} className="skeleton h-3" style={{ width: `${w}%` }} />)}
                </div>
              )}
            </aside>
          )}
        </section>
      )}

      {/* ── History ───────────────────────────────────────────── */}
      {history.length > 0 && (
        <section className="mt-16">
          <div className="mb-4 flex items-end justify-between">
            <div>
              <p className="eyebrow">History</p>
              <h2 className="mt-1 flex items-center gap-3 font-display text-3xl text-ink">
                Past applications
                <span className="chip font-sans text-xs">{history.length}</span>
              </h2>
            </div>
            <button onClick={clearHistory} className="btn btn-ghost text-xs hover:!text-low">Clear all</button>
          </div>

          <div className="card divide-y divide-line overflow-hidden">
            {history.slice(historyPage * HISTORY_PAGE_SIZE, (historyPage + 1) * HISTORY_PAGE_SIZE).map(entry => {
              const open = expandedHistory === entry.id;
              return (
                <div key={entry.id}>
                  <button
                    className="flex w-full items-center gap-4 px-5 py-4 text-left transition-colors hover:bg-sunk"
                    onClick={() => setExpandedHistory(open ? null : entry.id)}
                    aria-expanded={open}
                  >
                    <ScoreBadge score={entry.score} threshold={matchThreshold} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-ink">
                        {entry.jobTitle}
                        {entry.company && <span className="font-normal text-muted"> at {entry.company}</span>}
                      </p>
                      <p className="mt-0.5 text-xs text-faint">
                        {entry.date} · {entry.outputType === 'cover_letter' ? 'Cover letter' : 'Email'}
                      </p>
                    </div>
                    <span className={`text-muted transition-transform ${open ? 'rotate-180' : ''}`}>⌄</span>
                  </button>

                  {open && (
                    <div className="rise grid gap-6 bg-sunk/60 px-5 pb-6 pt-2 sm:pl-[76px]">
                      <p className="text-sm leading-relaxed text-ink-soft">{entry.reason}</p>
                      <HistoryBlock title={entry.outputType === 'cover_letter' ? 'Cover letter' : 'Outreach email'} text={entry.email} />
                      {entry.tailoredBullets && <HistoryBlock title="Tailored bullets" text={entry.tailoredBullets} />}
                      {entry.companyResearch && <HistoryBlock title="Company research" text={entry.companyResearch} />}
                      {entry.jobDescription && (
                        <details className="text-xs">
                          <summary className="cursor-pointer text-muted hover:text-ink">Job description</summary>
                          <p className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap leading-relaxed text-muted">{entry.jobDescription}</p>
                        </details>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {pageCount > 1 && (
            <div className="mt-4 flex items-center justify-between">
              <button onClick={() => setHistoryPage(p => Math.max(0, p - 1))} disabled={historyPage === 0} className="btn btn-ghost">← Newer</button>
              <span className="text-xs text-faint">Page {historyPage + 1} of {pageCount}</span>
              <button onClick={() => setHistoryPage(p => p + 1)} disabled={historyPage + 1 >= pageCount} className="btn btn-ghost">Older →</button>
            </div>
          )}
        </section>
      )}
    </main>
  );
}

const JOB_AREAS = [
  'Software Engineering', 'Product Management', 'Data Science', 'Design',
  'DevOps', 'Marketing', 'Sales', 'Finance',
];

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
    </label>
  );
}

function StepCard({
  n, title, hint, action, children,
}: {
  n: number; title: string; hint?: string; action?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <section className="card p-6">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent-soft font-mono text-xs font-semibold text-accent">
            {n}
          </span>
          <div>
            <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
            {hint && <p className="mt-0.5 text-[13px] text-muted">{hint}</p>}
          </div>
        </div>
        {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </div>
      {children}
    </section>
  );
}

/** Renders "[Company — Role] did a thing" lines with the source as a small label. */
function BulletList({ text }: { text: string }) {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  return (
    <ul className="flex select-text flex-col gap-3.5">
      {lines.map((line, i) => {
        const m = line.replace(/^[•\-*]\s*/, '').match(/^\[([^\]]+)\]\s*[•\-*]?\s*(.*)$/);
        return (
          <li key={i} className="text-[13.5px] leading-relaxed text-ink-soft">
            {m ? (
              <>
                <span className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-accent">{m[1]}</span>
                {m[2]}
              </>
            ) : (
              line.replace(/^[•\-*]\s*/, '')
            )}
          </li>
        );
      })}
    </ul>
  );
}

function HistoryBlock({ title, text }: { title: string; text: string }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <p className="eyebrow">{title}</p>
        <CopyButton text={text} />
      </div>
      <p className="select-text whitespace-pre-wrap text-sm leading-relaxed text-ink-soft">{text}</p>
    </div>
  );
}
