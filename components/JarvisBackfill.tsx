'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

type Result = { ok?: boolean; created?: string[]; failed?: string[]; checked?: number; remaining?: number; message?: string; error?: string };
type Status = {
  ok?: boolean;
  geminiReady?: boolean;
  adminEmailSet?: boolean;
  styleSamples?: number;
  styleSource?: string;
  samplePreview?: { headline: string | null; excerpt: string; lang: string | null }[];
  ownerAccount?: { email: string; name: string | null; role: string; reviewCount: number } | null;
  catalogue?: { totalTitles: number; coveredTitles: number; remaining: number };
  problems?: string[];
};

function isResult(value: unknown): value is Result {
  return typeof value === 'object' && value !== null;
}

/**
 * Ek button — jitne titles ke paas Jarvis review nahi hai, unke liye
 * batch-batch reviews banata hai (har click max 10 titles, 60s limit ke andar).
 */
export default function JarvisBackfill({ geminiReady }: { geminiReady: boolean }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState<Status | null>(null);
  const router = useRouter();

  // Diagnostics: Jarvis ke paas voice hai ya nahi — bina guess kiye pata chale.
  const loadStatus = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/jarvis-status', { headers: { accept: 'application/json' }, cache: 'no-store' });
      const payload: unknown = await response.json().catch(() => null);
      if (response.ok && payload && typeof payload === 'object') setStatus(payload as Status);
    } catch {
      /* diagnostics best-effort hain — page ko na roko */
    }
  }, []);

  useEffect(() => { void loadStatus(); }, [loadStatus]);
  useEffect(() => { if (result) void loadStatus(); }, [result, loadStatus]);

  async function run() {
    if (busy) return;
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const response = await fetch('/api/admin/jarvis-backfill', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ limit: 5 })
      });
      const payload: unknown = await response.json().catch(() => null);
      const data = isResult(payload) ? payload : {};
      if (!response.ok) throw new Error(data.error ?? 'Backfill failed.');
      setResult(data);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Backfill failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel" style={{ marginBottom: 14 }}>
      <div className="panel-title">
        <span>Jarvis backfill · har title par saved review</span>
        <span className="tag">{geminiReady ? 'Gemini ready' : 'Gemini missing'}</span>
      </div>
      <p className="faint" style={{ fontSize: 13, lineHeight: 1.7, marginTop: 0 }}>
        Har published title ke liye ek spoiler-free Jarvis review (Hinglish + English) banao jo DB mein save ho.
        Ek click 5 titles leta hai — button dobara dabao to agle titles par kaam karega. Jo title already covered hai
        use skip kar diya jaata hai.
      </p>
      {status ? (
        <div className="notice" style={{ marginBottom: 12, display: 'grid', gap: 6 }}>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12 }}>
            <span>
              <b>Gemini:</b>{' '}
              <span style={{ color: status.geminiReady ? 'var(--accent)' : 'var(--danger)' }}>{status.geminiReady ? 'ready' : 'missing'}</span>
            </span>
            <span>
              <b>Style samples:</b>{' '}
              <span style={{ color: (status.styleSamples ?? 0) > 0 ? 'var(--accent)' : 'var(--danger)' }}>
                {status.styleSamples ?? 0}
              </span>{' '}
              <span className="faint">({status.styleSource})</span>
            </span>
            {status.catalogue ? (
              <span>
                <b>Catalogue:</b> {status.catalogue.coveredTitles}/{status.catalogue.totalTitles} covered ·{' '}
                {status.catalogue.remaining} baaki
              </span>
            ) : null}
          </div>
          {status.problems?.length ? (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--danger)' }}>
              {status.problems.map((problem) => <li key={problem}>{problem}</li>)}
            </ul>
          ) : (
            <span className="faint" style={{ fontSize: 12 }}>Sab ready hai — button dabao aur reviews ban jaayenge.</span>
          )}
          {status.samplePreview?.length ? (
            <details style={{ fontSize: 12 }}>
              <summary className="faint" style={{ cursor: 'pointer' }}>Jarvis kis andaaz se seekh raha hai (preview)</summary>
              <div style={{ marginTop: 6, display: 'grid', gap: 6 }}>
                {status.samplePreview.map((sample, index) => (
                  <div key={index} style={{ borderLeft: '2px solid var(--border)', paddingLeft: 8 }}>
                    {sample.headline ? <b style={{ display: 'block' }}>{sample.headline}</b> : null}
                    <span className="faint">“{sample.excerpt}…”</span>
                  </div>
                ))}
              </div>
            </details>
          ) : null}
        </div>
      ) : null}
      {!geminiReady ? (
        <div className="notice" style={{ marginBottom: 12 }}>
          <b>GEMINI_API_KEY missing.</b> Vercel env mein key add karke redeploy karo.
        </div>
      ) : null}
      <button type="button" className="btn btn-primary" onClick={run} disabled={busy || !geminiReady}>
        {busy ? 'Jarvis reviews likh raha hai…' : '✦ 5 reviews generate karo'}
      </button>

      {error ? <p className="form-note" role="alert" style={{ marginTop: 12 }}>{error}</p> : null}
      {result?.message ? <p className="form-note" role="status" style={{ marginTop: 12 }}>{result.message}</p> : null}

      {result?.created?.length ? (
        <div style={{ marginTop: 10, display: 'grid', gap: 4 }}>
          {result.created.map((title) => (
            <div key={title} style={{ fontSize: 13, display: 'flex', gap: 8 }}>
              <span style={{ color: 'var(--accent)' }}>✓</span>
              <span>{title}</span>
            </div>
          ))}
        </div>
      ) : null}

      {result?.failed?.length ? (
        <details style={{ marginTop: 10 }}>
          <summary className="faint" style={{ cursor: 'pointer', fontSize: 12 }}>{result.failed.length} skipped / failed</summary>
          <div style={{ marginTop: 6, display: 'grid', gap: 3 }}>
            {result.failed.map((title) => (
              <span key={title} className="faint" style={{ fontSize: 12 }}>· {title}</span>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}
