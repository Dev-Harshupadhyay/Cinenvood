/**
 * Heart Movies API — server-side client.
 *
 * Base URL: https://heartmovies.cv
 *
 * Endpoints used for poster/thumbnail retrieval:
 *   GET /api/search?q={movie_name}&limit=10   — title matching (primary)
 *   GET /api/movie/{slug}                       — authoritative detail + poster/image fields
 *   GET /api/home?page=1                        — browsing feed (intentionally NOT used for poster lookup)
 *
 * Auth: X-API-Key header, read from the HEARTMOVIES_API_KEY environment variable.
 * The key is never exposed to the browser — this module is server-only, and all
 * frontend posters are served through /api/imdb/poster which calls this service.
 *
 * Poster fields: `poster` is used first; `image` is the secondary fallback when
 * the poster field is missing or unusable.
 *
 * Reliability contract (used by the poster service):
 *   - Conservative per-attempt timeout (configurable, default 5s)
 *   - Exponential backoff on transient errors (network failures, 5xx, timeouts)
 *   - Respects Retry-After on 429 (bounded wait; bails out instead of hanging)
 *   - Bounded retries — no infinite loops
 *   - Invalid JSON / malformed responses / empty posters → null (caller falls back)
 *   - Broken image URLs are detected via a HEAD pre-check and rejected
 */

const BASE = 'https://heartmovies.cv';

// Exported so unit tests can shrink the timings. Production defaults are realistic.
export const heartMoviesTiming = {
  timeoutMs: 5_000, // per-attempt timeout
  maxAttempts: 3, // no infinite retries
  baseWaitMs: 200, // initial backoff
  maxWaitMs: 3_000, // cap on any single backoff wait
  maxRetryAfterMs: 5_000 // cap on waiting for a 429 Retry-After header
};

type JsonObject = Record<string, unknown>;

function key(): string {
  return process.env.HEARTMOVIES_API_KEY?.trim() ?? '';
}

export function heartMoviesConfigured(): boolean {
  return Boolean(key());
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function string(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** A usable poster URL: absolute http(s) or a site-relative path. Never a protocol-relative URL. */
export function isUsableImageUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const url = value.trim();
  if (!url) return false;
  if (url.startsWith('//')) return false;
  // Site-relative paths ("/posters/x.jpg", "/api/img?...") are valid for the client.
  if (url.startsWith('/')) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function absolutizeHmUrl(value: string): string {
  const url = value.trim();
  // Relative service-path (e.g. "/img?u=...") only resolves against this API —
  // the browser would request it from OUR domain and 404.
  return url.startsWith('/') ? `${BASE}${url}` : url;
}

function extractUrl(value: unknown): string | null {
  if (typeof value === 'string') return isUsableImageUrl(value) ? absolutizeHmUrl(value) : null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const url = extractUrl(item);
      if (url) return url;
    }
    return null;
  }
  if (isObject(value)) {
    // Some responses nest the URL (e.g. { url: "..." }). Search common keys first.
    for (const name of ['url', 'src', 'href', 'poster_url', 'image_url', 'cover_url', 'large', 'medium', 'src_set']) {
      const url = extractUrl(value[name]);
      if (url) return url;
    }
    return null;
  }
  return null;
}

/** Priority order per spec: `poster` first, `image` as secondary source. */
function extractPoster(item: JsonObject): string | null {
  return extractUrl(item.poster) ?? extractUrl(item.image);
}

function itemTitle(item: JsonObject): string {
  return string(item.title) ?? string(item.name) ?? string(item.original_title) ?? string(item.original_name) ?? '';
}

function itemSlug(item: JsonObject): string | null {
  return string(item.slug) ?? string(item.id) ?? string(item.tmdb_slug) ?? null;
}

function itemYear(item: JsonObject): number {
  const raw = item.year ?? item.release_date ?? item.first_air_date ?? item.releaseYear ?? item.year_of_release;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  const s = string(raw);
  if (!s) return 0;
  const match = s.match(/(19|20)\d{2}/);
  return match ? Number(match[0]) : 0;
}

function itemMediaType(item: JsonObject): 'movie' | 'tv' | null {
  const raw = string(item.media_type) ?? string(item.type) ?? string(item.kind);
  if (!raw) return null;
  const normalized = raw.toLowerCase();
  if (normalized === 'tv' || normalized === 'series' || normalized === 'tvseries' || normalized === 'show') return 'tv';
  if (normalized === 'movie' || normalized === 'film' || normalized === 'movie/film') return 'movie';
  return null;
}

function normalizeSearchResults(data: unknown, limit: number): RawMovie[] {
  if (Array.isArray(data)) return data.slice(0, limit).map(normalizeItemMaybe).filter((item): item is RawMovie => item !== null);
  if (!isObject(data)) return [];
  const list: unknown[] = Array.isArray(data.results)
    ? data.results
    : Array.isArray(data.movies)
      ? data.movies
      : Array.isArray(data.data)
        ? data.data
        : Array.isArray(data.items)
          ? data.items
          : [];
  return list.slice(0, limit).map(normalizeItemMaybe).filter((item): item is RawMovie => item !== null);
}

function normalizeItemMaybe(value: unknown): RawMovie | null {
  if (!isObject(value)) return null;
  const slug = itemSlug(value);
  const title = itemTitle(value);
  if (!title) return null;
  return {
    slug,
    title,
    year: itemYear(value),
    mediaType: itemMediaType(value),
    posterUrl: extractPoster(value),
    imageUrl: extractUrl(value.image)
  };
}

export interface RawMovie {
  slug: string | null;
  title: string;
  year: number;
  mediaType: 'movie' | 'tv' | null;
  posterUrl: string | null;
  imageUrl: string | null;
}

function parseRetryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
  }
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  const delta = date - Date.now();
  return delta > 0 ? delta : 0;
}

async function callApi(path: string): Promise<unknown | null> {
  const { timeoutMs, maxAttempts, baseWaitMs, maxWaitMs, maxRetryAfterMs } = heartMoviesTiming;
  let wait = baseWaitMs;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(`${BASE}${path}`, {
        method: 'GET',
        headers: { accept: 'application/json', 'X-API-Key': key() },
        // No Next.js data-cache for external APIs — the poster service owns caching.
        cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMs)
      });

      if (response.status === 429) {
        const retryAfterMs = parseRetryAfterMs(response.headers.get('Retry-After'));
        // Respect the rate limit: wait only up to the cap, otherwise bail to TMDB.
        const waitAllowed = retryAfterMs == null ? wait : Math.min(retryAfterMs, maxRetryAfterMs);
        if (retryAfterMs != null && retryAfterMs > maxRetryAfterMs) return null;
        if (attempt >= maxAttempts) return null;
        await sleep(waitAllowed);
        wait = Math.min(wait * 2, maxWaitMs);
        continue;
      }

      if (response.status >= 500) {
        if (attempt >= maxAttempts) return null;
        await sleep(wait);
        wait = Math.min(wait * 2, maxWaitMs);
        continue;
      }

      // 4xx (including 401/403 auth failures) is not transient — bail immediately.
      if (!response.ok) return null;

      try {
        return await response.json() as unknown;
      } catch {
        return null; // invalid JSON — let the caller fall back
      }
    } catch {
      // Network error or AbortSignal timeout — transient, back off + retry.
      if (attempt >= maxAttempts) return null;
      await sleep(wait);
      wait = Math.min(wait * 2, maxWaitMs);
    }
  }
  return null;
}

/** Search the Heart Movies catalogue by title. Never throws. */
export async function searchHeartMovies(query: string, limit = 10): Promise<RawMovie[]> {
  const clean = query.trim().slice(0, 100);
  if (clean.length < 2 || !heartMoviesConfigured()) return [];
  const data = await callApi(`/api/search?q=${encodeURIComponent(clean)}&limit=${Math.max(1, Math.min(limit, 10))}`);
  return normalizeSearchResults(data, limit);
}

/** Authoritative detail for a slug. Never throws. */
export async function fetchMoviePoster(slug: string): Promise<{ title: string; posterUrl: string | null; imageUrl: string | null } | null> {
  const clean = slug.trim().slice(0, 200);
  if (!clean || !heartMoviesConfigured()) return null;
  const data = await callApi(`/api/movie/${encodeURIComponent(clean)}`);
  if (!isObject(data)) return null;
  // Responses may wrap the object ({ data: {...} }) or be wrapped in a single-item list.
  const root = isObject(data.data) && Object.keys(data.data).length ? data.data : data;
  if (!isObject(root)) return null;
  const poster = extractPoster(root);
  const image = extractUrl(root.image);
  const title = string(root.title) ?? string(root.name) ?? '';
  if (!title && !poster && !image) return null;
  return { title, posterUrl: poster, imageUrl: image };
}

/**
 * Lightweight loadability check so we never hand the client a broken image URL.
 * HEAD first (cheap); if the server refuses HEAD (405/501) or the network is
 * unreachable, a 1-byte range GET is used as the source of truth.
 */
export async function isImageUrlLoadable(url: string, timeoutMs = heartMoviesTiming.timeoutMs): Promise<boolean> {
  if (!isUsableImageUrl(url)) return false;
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store'
    });
    if (response.status === 405 || response.status === 501) throw new Error(`HEAD not allowed (${response.status})`);
    return response.ok || (response.status >= 300 && response.status < 400);
  } catch {
    // HEAD refused or network error — the 1-byte GET proves the bytes exist.
    try {
      const response = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        headers: { Range: 'bytes=0-0' },
        signal: AbortSignal.timeout(timeoutMs),
        cache: 'no-store'
      });
      return response.ok || response.status === 206;
    } catch {
      return false; // timeout, DNS, TLS — treat as unverified/broken
    }
  }
}

export function normalizeTitle(value: string): string {
  return value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();
}

export type HeartMovieMatch = {
  slug: string | null;
  title: string;
  year: number;
  mediaType: 'movie' | 'tv' | null;
  posterUrl: string | null;
  imageUrl: string | null;
};

/**
 * Find the best Heart Movies match for a title. Prefers an exact title match,
 * then a year-close match; otherwise bails out so the caller can fall back to TMDB.
 * Never throws.
 */
export async function findHeartMovie(input: {
  title: string;
  year?: number;
  mediaType?: 'movie' | 'tv';
}): Promise<HeartMovieMatch | null> {
  const wanted = normalizeTitle(input.title);
  if (wanted.length < 2 || !heartMoviesConfigured()) return null;

  const results = await searchHeartMovies(input.title, 10);
  if (!results.length) return null;

  const exact = results.filter((item) => normalizeTitle(item.title) === wanted);
  if (exact.length) {
    exact.sort((a, b) => {
      if (input.year) {
        const aDistance = a.year ? Math.abs(a.year - input.year) : 99;
        const bDistance = b.year ? Math.abs(b.year - input.year) : 99;
        if (aDistance !== bDistance) return aDistance - bDistance;
      }
      const aHasPoster = (a.posterUrl ? 1 : 0) + (a.imageUrl ? 1 : 0);
      const bHasPoster = (b.posterUrl ? 1 : 0) + (b.imageUrl ? 1 : 0);
      return bHasPoster - aHasPoster;
    });
    const best = exact[0];
    // An exact-title hit with a year far apart (>1) is unreliable — bail to TMDB.
    if (input.year && best.year && Math.abs(best.year - input.year) > 1) return null;
    return { slug: best.slug, title: best.title, year: best.year, mediaType: best.mediaType, posterUrl: best.posterUrl, imageUrl: best.imageUrl };
  }

  // No exact title match — only trust a close-name, year-matching candidate.
  const partial = results.filter((item) => {
    if (input.year) {
      if (!item.year || Math.abs(item.year - input.year) > 1) return false;
    }
    const candidate = normalizeTitle(item.title);
    return candidate.startsWith(wanted) || wanted.startsWith(candidate);
  });
  if (partial.length) {
    const best = partial[0];
    return { slug: best.slug, title: best.title, year: best.year, mediaType: best.mediaType, posterUrl: best.posterUrl, imageUrl: best.imageUrl };
  }

  return null; // similar-name-only — do not show an unrelated poster
}

/**
 * Resolve the best poster URL from Heart Movies for a title.
 * Returns a verified URL or null. Never throws.
 */
export async function resolveHeartMoviePoster(input: {
  title: string;
  year?: number;
  mediaType?: 'movie' | 'tv';
}): Promise<HeartMovieMatch | null> {
  const match = await findHeartMovie(input);
  if (!match) return null;

  // 1. Trusted poster from the search result, verified by a HEAD pre-check.
  const fromSearch = match.posterUrl ?? match.imageUrl;
  if (fromSearch) {
    const loadable = await isImageUrlLoadable(fromSearch);
    if (loadable) return match;
    // Search-result URL broken — try the authoritative detail endpoint once.
    if (match.slug) {
      const detail = await fetchMoviePoster(match.slug);
      if (detail) {
        const detailPoster = detail.posterUrl ?? detail.imageUrl;
        if (detailPoster && await isImageUrlLoadable(detailPoster)) {
          return { ...match, posterUrl: detailPoster, imageUrl: detail.imageUrl };
        }
      }
    }
    return null;
  }

  // 2. Search result had no usable poster — try the authoritative detail endpoint.
  if (match.slug) {
    const detail = await fetchMoviePoster(match.slug);
    if (detail) {
      const detailPoster = detail.posterUrl ?? detail.imageUrl;
      if (detailPoster && await isImageUrlLoadable(detailPoster)) {
        return { ...match, posterUrl: detailPoster, imageUrl: detail.imageUrl };
      }
    }
  }

  return null; // no reliable poster — caller falls back to TMDB
}
