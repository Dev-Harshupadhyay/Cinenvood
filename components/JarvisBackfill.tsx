'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

type Result = { ok?: boolean; created?: string[]; failed?: string[]; checked?: number; remaining?: number; message?: string; error?: string };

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
  const router = useRouter();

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
