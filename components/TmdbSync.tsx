'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

type SyncKind = 'trending' | 'now_playing' | 'upcoming' | 'on_the_air' | 'popular_tv';

const KIND_LABELS: { key: SyncKind; label: string; hint: string }[] = [
  { key: 'trending', label: 'Trending this week', hint: 'TMDB ke global trending titles (films + series)' },
  { key: 'now_playing', label: 'In cinemas now', hint: 'Abhi theatres mein chal rahi films' },
  { key: 'upcoming', label: 'Upcoming releases', hint: 'Aage aane wali filmein' },
  { key: 'on_the_air', label: 'TV · on the air', hint: 'Abhi chal rahe webseries' },
  { key: 'popular_tv', label: 'TV · popular', hint: 'Sabse popular series' }
];

const PRESETS: { key: string; label: string; kinds: SyncKind[]; limit: number }[] = [
  { key: 'daily', label: 'Daily mix', kinds: ['trending', 'now_playing', 'on_the_air'], limit: 14 },
  { key: 'movies', label: 'Films only', kinds: ['now_playing', 'upcoming', 'trending'], limit: 14 },
  { key: 'series', label: 'Webseries only', kinds: ['on_the_air', 'popular_tv'], limit: 12 },
  { key: 'discover', label: 'Big discover', kinds: ['trending', 'now_playing', 'upcoming', 'on_the_air', 'popular_tv'], limit: 24 }
];

type Summary = {
  ok?: boolean;
  added?: number;
  skipped?: number;
  failed?: number;
  checked?: number;
  message?: string;
  addedTitles?: { title: string; year: number; mediaType: string; slug: string }[];
};

function isSummary(value: unknown): value is Summary {
  return typeof value === 'object' && value !== null;
}

export default function TmdbSync({ configured }: { configured: boolean }) {
  const [kinds, setKinds] = useState<SyncKind[]>(PRESETS[0].kinds);
  const [limit, setLimit] = useState(PRESETS[0].limit);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [summary, setSummary] = useState<Summary | null>(null);
  const router = useRouter();

  function toggle(kind: SyncKind) {
    setKinds((current) => (current.includes(kind) ? current.filter((item) => item !== kind) : [...current, kind]));
  }

  function applyPreset(preset: (typeof PRESETS)[number]) {
    setKinds(preset.kinds);
    setLimit(preset.limit);
    setMessage('');
    setSummary(null);
  }

  async function runSync() {
    if (!configured || busy || kinds.length === 0) return;
    setBusy(true);
    setMessage('');
    setSummary(null);
    try {
      const response = await fetch('/api/admin/tmdb-sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ kinds, limit })
      });
      const payload: unknown = await response.json().catch(() => null);
      const data = isSummary(payload) ? payload : {};
      if (!response.ok) throw new Error(data.message ?? (payload as { error?: string } | null)?.error ?? 'Sync failed.');
      setSummary(data);
      setMessage(
        typeof data.added === 'number' && data.added > 0
          ? `${data.added} naye titles catalogue mein aa gaye — home page turant update hoga.`
          : 'Catalogue already up to date — koi naya title nahi mila.'
      );
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Sync failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel" style={{ marginBottom: 14 }}>
      <div className="panel-title">
        <span>Auto-sync · TMDB se naye films &amp; webseries</span>
        <span className="status" style={{ color: configured ? 'var(--accent)' : 'var(--faint)' }}>
          {configured ? 'API connected' : 'Demo mode'}
        </span>
      </div>

      <p className="faint" style={{ fontSize: 13, lineHeight: 1.7, marginTop: 0 }}>
        Yeha se ek click mein TMDB ke feeds se titles import hote hain — naya record <b>PUBLISHED</b> bankar turant home page ke
        "Recently added" rail aur catalogue mein aa jaata hai. Agar <code className="mono">CRON_SECRET</code> set hai to
        <code className="mono"> /api/tmdb/sync</code> roz raat 3 baje khud chalta hai (vercel.json).
      </p>

      {!configured ? (
        <div className="notice" style={{ marginBottom: 12 }}>
          <b>TMDB_API_KEY missing.</b> Vercel → Environment Variables mein key add karke redeploy karo.
        </div>
      ) : null}

      <div className="chip-row" style={{ marginBottom: 12 }}>
        {PRESETS.map((preset) => (
          <button
            key={preset.key}
            type="button"
            className="chip"
            data-on={preset.kinds.join() === kinds.join() && preset.limit === limit}
            onClick={() => applyPreset(preset)}
            disabled={busy}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
        {KIND_LABELS.map((kind) => (
          <label key={kind.key} className="checkbox" style={{ alignItems: 'flex-start' }}>
            <input type="checkbox" checked={kinds.includes(kind.key)} onChange={() => toggle(kind.key)} disabled={busy} />
            <span>
              <b>{kind.label}</b> <span className="faint" style={{ fontSize: 12 }}>· {kind.hint}</span>
            </span>
          </label>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <label className="field" style={{ margin: 0, minWidth: 140 }}>
          <span>Kitne titles</span>
          <select className="input" value={limit} onChange={(event) => setLimit(Number(event.target.value))} disabled={busy}>
            {[6, 10, 14, 20, 24, 40].map((value) => <option key={value} value={value}>{value} titles</option>)}
          </select>
        </label>
        <button type="button" className="btn btn-primary" onClick={runSync} disabled={!configured || busy || kinds.length === 0}>
          {busy ? 'Fetching from TMDB…' : '⟳ Sync now'}
        </button>
      </div>

      {message ? <p className="form-note" role="status" style={{ marginTop: 12 }}>{message}</p> : null}

      {summary && summary.addedTitles?.length ? (
        <div style={{ marginTop: 12, display: 'grid', gap: 6 }}>
          <span className="faint mono" style={{ fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase' }}>Abhi added</span>
          {summary.addedTitles.slice(0, 14).map((title) => (
            <div key={title.slug} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13 }}>
              <span>{title.title}</span>
              <span className="faint mono" style={{ fontSize: 11 }}>{title.year} · {title.mediaType === 'tv' ? 'series' : 'film'}</span>
            </div>
          ))}
        </div>
      ) : null}

      {summary && typeof summary.skipped === 'number' ? (
        <p className="faint" style={{ fontSize: 11, marginBottom: 0 }}>
          {summary.checked ?? 0} checked · {summary.skipped} already in catalogue · {summary.failed ?? 0} failed
        </p>
      ) : null}
    </div>
  );
}
