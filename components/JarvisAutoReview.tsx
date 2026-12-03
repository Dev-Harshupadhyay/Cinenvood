'use client';

import { useState } from 'react';

type ReviewData = {
  id: string;
  rating: number;
  headlineHi: string | null;
  bodyHi: string | null;
  headlineEn: string | null;
  bodyEn: string | null;
};
type ResponseData = {
  status?: string;
  review?: ReviewData;
  imdbRating?: number | null;
  sources?: string;
  error?: string;
};

type State = 'idle' | 'loading' | 'ready' | 'unavailable';
type Edition = 'hi' | 'en';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
function isResponseData(value: unknown): value is ResponseData {
  return isRecord(value) && (typeof value.status === 'string' || typeof value.error === 'string');
}
function isReviewData(value: unknown): value is ReviewData {
  return isRecord(value) && typeof value.id === 'string' && typeof value.rating === 'number' &&
    (value.headlineHi === null || typeof value.headlineHi === 'string') &&
    (value.bodyHi === null || typeof value.bodyHi === 'string') &&
    (value.headlineEn === null || typeof value.headlineEn === 'string') &&
    (value.bodyEn === null || typeof value.bodyEn === 'string');
}

/** Saved old reviews may only have the English edition — use it for both tabs rather than showing an empty tab. */
function editionsOf(review: ReviewData) {
  const english = { headline: review.headlineEn, body: review.bodyEn };
  const hinglish = review.bodyHi || review.headlineHi ? { headline: review.headlineHi, body: review.bodyHi } : english;
  return { hi: hinglish, en: english };
}

export default function JarvisAutoReview({ imdbId, titleId, title, compact = false, initialReview = null, initialImdbRating = null }: {
  imdbId?: string | null;
  titleId?: string;
  title?: string;
  compact?: boolean;
  initialReview?: ReviewData | null;
  initialImdbRating?: number | null;
}) {
  const [review, setReview] = useState<ReviewData | null>(initialReview);
  const [imdbRating, setImdbRating] = useState<number | null>(initialImdbRating);
  const [sources, setSources] = useState(initialReview ? 'Saved Jarvis review · shared with everyone' : '');
  const [state, setState] = useState<State>(initialReview ? 'ready' : 'idle');
  const [message, setMessage] = useState('');
  const [edition, setEdition] = useState<Edition>('hi');

  async function requestReview() {
    if (!imdbId && !titleId) {
      setMessage('IMDbio title data is not linked for this movie yet.');
      setState('unavailable');
      return;
    }

    setState('loading');
    setMessage('');
    try {
      const response = await fetch('/api/jarvis/auto-review', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ ...(imdbId ? { imdbId } : {}), ...(titleId ? { titleId } : {}) }),
        cache: 'no-store'
      });
      const payload: unknown = await response.json().catch(() => null);
      const data = isResponseData(payload) ? payload : {};
      if (data.status === 'ready' && isReviewData(data.review)) {
        setReview(data.review);
        setImdbRating(typeof data.imdbRating === 'number' ? data.imdbRating : null);
        setSources(typeof data.sources === 'string' ? data.sources : 'IMDbio title metadata');
        setState('ready');
        return;
      }
      setMessage(typeof data.error === 'string' ? data.error : 'Jarvis review is temporarily unavailable.');
      setState('unavailable');
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Jarvis review is temporarily unavailable.');
      setState('unavailable');
    }
  }

  if (state === 'ready' && review) {
    const editions = editionsOf(review);
    const active = editions[edition];
    return (
      <article className={`panel jarvis-auto-review${compact ? ' jarvis-auto-review--compact' : ''}`} data-jarvis-auto-review="true">
        <div className="panel-title">
          <span>✦ Jarvis Review{title ? ` · ${title}` : ''}</span>
          <span className="tag">Saved for everyone</span>
        </div>

        <div className="jarvis-auto-review-meta">
          <span className="tag tag-gold">Jarvis verdict · {review.rating}/10</span>
          {imdbRating !== null ? <span className="tag">IMDb ★ {imdbRating.toFixed(1)}</span> : null}
          <span className="faint">{sources}</span>
        </div>

        <div className="jarvis-edition-switch" role="tablist" aria-label="Jarvis review edition">
          <button type="button" role="tab" aria-selected={edition === 'hi'} data-active={edition === 'hi'} onClick={() => setEdition('hi')}>
            Hinglish
          </button>
          <button type="button" role="tab" aria-selected={edition === 'en'} data-active={edition === 'en'} onClick={() => setEdition('en')}>
            English
          </button>
        </div>

        {active.headline ? <h3 className="jarvis-auto-review-headline">{active.headline}</h3> : null}
        <p className="jarvis-auto-review-copy">{active.body}</p>
        <p className="jarvis-auto-review-disclosure">
          AI-generated in the owner’s editorial voice from his published reviews and IMDb information. Spoiler-free by rule; this is Jarvis’s verdict, not a personal viewing claim.
        </p>
      </article>
    );
  }

  return (
    <section className={`panel jarvis-auto-review${compact ? ' jarvis-auto-review--compact' : ''}`} aria-live="polite">
      <div className="panel-title"><span>✦ Jarvis Review</span><span className="tag">Hinglish + English</span></div>
      {state === 'loading' ? <p className="faint">Jarvis is writing this review in Hinglish and English…</p> : null}
      {message ? <p className="faint" role="status">{message}</p> : null}
      {state === 'idle' ? (
        <p className="faint">
          Is title par abhi koi review nahi hai. Jarvis Harsh ke apne published reviews se likhna seekh kar ek spoiler-free
          review Hinglish aur English dono mein bana kar save karega — phir sabko yahi dikhega.
        </p>
      ) : null}
      <button type="button" className={`btn btn-primary jarvis-review-trigger${compact ? ' btn-sm' : ''}`} onClick={requestReview} disabled={state === 'loading'}>
        {state === 'loading' ? 'Jarvis likh raha hai…' : state === 'unavailable' ? 'Try again' : '✦ Jarvis review likho'}
      </button>
    </section>
  );
}
