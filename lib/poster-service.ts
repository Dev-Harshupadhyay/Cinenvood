/**
 * Centralized poster service — the single source of truth for poster/thumbnail
 * resolution. No other component or route should implement fallback logic.
 *
 * Fallback chain (per the spec, with the existing IMDbio feature preserved):
 *   1. Heart Movies  (HEARTMOVIES_API_KEY, new priority 1)
 *   2. IMDbio        (existing IMDb cover source, used when source='imdbio')
 *   3. TMDB          (existing key, never leaves the server)
 *   4. Placeholder   (null — the client renders the clean unavailable tile)
 *
 * Frontend receives ONLY the poster URL + minimal metadata. All credentials stay
 * server-side. Successful results are cached in-memory (per instance) with a TTL;
 * negative results are cached briefly; in-flight requests for the same film are
 * de-duplicated so we never fire duplicate API calls.
 */
import {
  heartMoviesConfigured,
  resolveHeartMoviePoster,
  normalizeTitle,
  isUsableImageUrl
} from './heart-movies';
import { searchTitles, tmdbImage, tmdbConfigured } from './tmdb';

export type PosterSource = 'heartmovies' | 'imdbio' | 'tmdb' | 'placeholder';

export type PosterMeta = {
  slug?: string | null;
  title?: string;
  year?: number;
  mediaType?: 'movie' | 'tv';
};

export type PosterResult = {
  url: string | null;
  source: PosterSource;
  meta?: PosterMeta;
};

export type PosterInput = {
  title: string;
  year?: number;
  mediaType?: 'movie' | 'tv';
  imdbId?: string | null;
  source?: 'imdbio' | 'tmdb';
};

const POSITIVE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const NEGATIVE_TTL_MS = 60 * 1000; // 1 minute (avoid re-hammering on a missing poster)

type CacheEntry = { value: PosterResult; expiresAt: number };
const positiveCache = new Map<string, CacheEntry>();
const negativeCache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<PosterResult>>();

function cacheKey(input: PosterInput): string {
  const type = input.mediaType === 'tv' ? 'tv' : 'movie';
  const identity = input.imdbId ? `imdb:${input.imdbId}` : normalizeTitle(input.title);
  return `${input.source === 'tmdb' ? 'tmdb' : 'imdbio'}|${type}|${identity}|${input.year ?? 0}`;
}

function now(): number {
  return Date.now();
}

function readCache(key: string): PosterResult | undefined {
  const positive = positiveCache.get(key);
  if (positive) {
    if (positive.expiresAt > now()) return positive.value;
    positiveCache.delete(key);
  }
  const negative = negativeCache.get(key);
  if (negative) {
    if (negative.expiresAt > now()) return negative.value;
    negativeCache.delete(key);
  }
  return undefined;
}

function writeCache(key: string, result: PosterResult): void {
  const ttl = result.url ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS;
  const entry = { value: result, expiresAt: now() + ttl };
  if (result.url) positiveCache.set(key, entry);
  else negativeCache.set(key, entry);
  // Keep the maps bounded in long-running instances.
  if (positiveCache.size > 500) {
    const oldest = positiveCache.keys().next().value;
    if (oldest) positiveCache.delete(oldest);
  }
  if (negativeCache.size > 500) {
    const oldest = negativeCache.keys().next().value;
    if (oldest) negativeCache.delete(oldest);
  }
}

// ---------------------------------------------------------------------------
// Step 3 — TMDB (existing integration, exact-title + year-close matching)
// ---------------------------------------------------------------------------
async function tmdbPoster(input: PosterInput): Promise<PosterResult | null> {
  if (!tmdbConfigured() || input.title.trim().length < 2) return null;
  const mediaType = input.mediaType === 'tv' ? 'tv' : 'movie';
  const { results } = await searchTitles(input.title);
  const wanted = normalizeTitle(input.title);
  const match = results
    .filter((item) => item.media_type === mediaType)
    .filter((item) => normalizeTitle(item.title ?? item.name ?? '') === wanted)
    .filter((item) => {
      const resultYear = Number((item.release_date ?? item.first_air_date ?? '').slice(0, 4)) || 0;
      return !input.year || !resultYear || Math.abs(resultYear - input.year) <= 1;
    })
    .sort((a, b) => {
      const aYear = Number((a.release_date ?? a.first_air_date ?? '').slice(0, 4)) || 0;
      const bYear = Number((b.release_date ?? b.first_air_date ?? '').slice(0, 4)) || 0;
      return Number(bYear === input.year) - Number(aYear === input.year);
    })[0];
  const url = match ? tmdbImage(match.poster_path, 'w500') || null : null;
  if (!url) return null;
  return { url, source: 'tmdb', meta: { title: match.title ?? match.name ?? input.title, year: Number((match.release_date ?? match.first_air_date ?? '').slice(0, 4)) || undefined, mediaType: match.media_type } };
}

// ---------------------------------------------------------------------------
// Step 2 — IMDbio (existing IMDb cover source, preserved)
// ---------------------------------------------------------------------------
async function imdbioPoster(input: PosterInput): Promise<PosterResult | null> {
  try {
    // Dynamic import keeps this module unit-testable outside the Next runtime.
    const { getImdbTitleForCatalogue } = await import('./imdbio');
    const linked = await getImdbTitleForCatalogue({
      title: input.title,
      year: input.year ?? 0,
      mediaType: input.mediaType === 'tv' ? 'tv' : 'movie',
      imdbId: input.imdbId ?? null
    });
    const cover = linked?.coverUrl?.trim();
    if (!cover || !isUsableImageUrl(cover)) return null;
    return {
      url: cover,
      source: 'imdbio',
      meta: { title: linked?.title ?? input.title, year: linked?.year ?? undefined, mediaType: input.mediaType ?? 'movie' }
    };
  } catch {
    return null; // IMDbio optional — any failure is non-fatal
  }
}

// ---------------------------------------------------------------------------
// Uncached resolution — single pass through the fallback chain
// ---------------------------------------------------------------------------
async function resolvePosterUncached(input: PosterInput): Promise<PosterResult> {
  const hasTitle = input.title.trim().length >= 2;

  // 1. Heart Movies (priority 1). Any failure — error, timeout, invalid JSON,
  //    empty poster, broken URL, 429 — falls straight through to the next step.
  if (heartMoviesConfigured() && hasTitle) {
    try {
      const match = await resolveHeartMoviePoster({
        title: input.title,
        year: input.year,
        mediaType: input.mediaType
      });
      const url = match?.posterUrl ?? match?.imageUrl ?? null;
      if (match && url) {
        return {
          url,
          source: 'heartmovies',
          meta: {
            slug: match.slug,
            title: match.title,
            year: match.year || input.year,
            mediaType: match.mediaType ?? input.mediaType
          }
        };
      }
    } catch (error) {
      console.warn('[poster-service] Heart Movies lookup failed:', error instanceof Error ? error.message : 'unknown');
    }
  }

  // 2. IMDbio (existing feature, preserved — only in imdbio mode).
  if (input.source !== 'tmdb') {
    const imdbio = await imdbioPoster(input);
    if (imdbio) return imdbio;
  }

  // 3. TMDB (priority 2 — existing integration, exact-title + year-close match).
  const tmdb = await tmdbPoster(input);
  if (tmdb) return tmdb;

  // 4. Placeholder (priority 3). Null URL → the client renders the clean tile.
  return { url: null, source: 'placeholder' };
}

/**
 * Resolve a poster for a title/year/mediaType with the full fallback chain.
 * Cached per-instance and de-duplicated against in-flight duplicates.
 */
export async function resolvePoster(input: PosterInput): Promise<PosterResult> {
  const title = input.title.trim().slice(0, 100);
  if (!title && !input.imdbId) return { url: null, source: 'placeholder' };

  const key = cacheKey({ ...input, title });
  const cached = readCache(key);
  if (cached) return cached;

  const inflightPromise = inflight.get(key);
  if (inflightPromise) return inflightPromise;

  const promise = resolvePosterUncached({ ...input, title });
  inflight.set(key, promise);
  try {
    const result = await promise;
    writeCache(key, result);
    return result;
  } finally {
    inflight.delete(key);
  }
}

/** Test hook — clear all in-memory state. */
export function resetPosterCaches(): void {
  positiveCache.clear();
  negativeCache.clear();
  inflight.clear();
}
