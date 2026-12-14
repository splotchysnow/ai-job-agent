// Backend base URL. Set NEXT_PUBLIC_API_BASE in .env.local (e.g. http://localhost:8000)
// to point the UI at a local backend; defaults to the production deployment.
export const API_BASE = (
  process.env.NEXT_PUBLIC_API_BASE || 'https://ai-job-agent-production-5cc3.up.railway.app'
).replace(/\/+$/, '');

/**
 * fetch + JSON parse that throws a readable Error on non-2xx responses,
 * using FastAPI's `detail` field when the backend provides one.
 */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, init);
  } catch {
    throw new Error('Could not reach the backend. Check your connection and try again.');
  }

  if (!res.ok) {
    let detail = '';
    try {
      const body = await res.json();
      if (typeof body?.detail === 'string') detail = body.detail;
    } catch {
      // non-JSON error body
    }
    if (res.status === 429) detail ||= 'Rate limit reached. Try again in a bit.';
    throw new Error(detail || `Request failed (${res.status})`);
  }

  return res.json() as Promise<T>;
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
