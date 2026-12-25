/**
 * Unit tests for the Heart Movies → TMDB → placeholder fallback chain.
 *
 * Every external call is stubbed via globalThis.fetch — no network, no real keys.
 * Run with: npx tsx tests/poster-service.test.mjs
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const realFetch = globalThis.fetch;
const HM_BASE = 'https://heartmovies.cv';
const TMDB_BASE = 'https://api.themoviedb.org/3';

let stubCalls = { search: 0, movie: 0, head: 0, tmdb: 0 };
let headStatus = 200;
let getRangeStatus = 206;
let hmSearchJson = { results: [] };
let hmMovieJson = {};
let tmdbJson = { results: [] };
let tmdbOk = true;
let hmSearchError = null; // Error to throw / Response status to return
let hmMovieError = null;

function json(obj, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
    json: async () => JSON.parse(JSON.stringify(obj))
  };
}

function headOkResponse(status = 200) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null } };
}

function stubFetch(url, init = {}) {
  const u = String(url);
  const method = String(init.method ?? 'GET').toUpperCase();

  if (u.startsWith(`${HM_BASE}/api/search`)) {
    stubCalls.search++;
    if (hmSearchError) {
      if (hmSearchError instanceof Error) return Promise.reject(hmSearchError);
      return Promise.resolve(hmSearchError);
    }
    return Promise.resolve(json(hmSearchJson, hmSearchError?.status ?? 200));
  }
  if (u.startsWith(`${HM_BASE}/api/movie/`)) {
    stubCalls.movie++;
    if (hmMovieError) {
      if (hmMovieError instanceof Error) return Promise.reject(hmMovieError);
      return Promise.resolve(hmMovieError);
    }
    return Promise.resolve(json(hmMovieJson));
  }
  if (u.startsWith(TMDB_BASE)) {
    stubCalls.tmdb++;
    if (!tmdbOk) return Promise.resolve(json({}, 500));
    return Promise.resolve(json(tmdbJson));
  }
  // image URL checks (HEAD first, then 1-byte range GET)
  const isApiEndpoint = u.includes('/api/search') || u.includes('/api/movie/') || u.startsWith(TMDB_BASE);
  if (!isApiEndpoint) {
    stubCalls.head++;
    const ok = method === 'HEAD' ? headStatus < 400 : getRangeStatus < 400;
    return Promise.resolve({ ok, status: method === 'HEAD' ? headStatus : getRangeStatus, headers: { get: () => null } });
  }
  return Promise.resolve(json({ ok: true }));
}

async function freshResolve() {
  // reset module state between tests
  const { resetPosterCaches } = await import('../lib/poster-service.ts');
  resetPosterCaches();
  const { heartMoviesTiming } = await import('../lib/heart-movies.ts');
  heartMoviesTiming.baseWaitMs = 0;
  heartMoviesTiming.maxWaitMs = 0;
  heartMoviesTiming.maxRetryAfterMs = 5_000;
  heartMoviesTiming.maxAttempts = 3;
  const { resolvePoster } = await import('../lib/poster-service.ts');
  return resolvePoster;
}

beforeEach(() => {
  stubCalls = { search: 0, movie: 0, head: 0, tmdb: 0 };
  headStatus = 200;
  getRangeStatus = 206;
  hmSearchJson = { results: [] };
  hmMovieJson = {};
  tmdbJson = { results: [] };
  tmdbOk = true;
  hmSearchError = null;
  hmMovieError = null;
  process.env.HEARTMOVIES_API_KEY = 'test-hm-key';
  process.env.TMDB_API_KEY = 'test-tmdb-key';
  globalThis.fetch = stubFetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.HEARTMOVIES_API_KEY;
  delete process.env.TMDB_API_KEY;
});

const tmdbResult = (title, { year = '2020', posterPath = '/abc.jpg', id = 1, mediaType = 'movie' } = {}) => ({
  id, media_type: mediaType, title, release_date: `${year}-01-15`,
  poster_path: posterPath, vote_average: 7.5
});

const hmResult = (title, { slug = 'some-slug', year = 2020, poster = null, image = null, mediaType = 'movie' } = {}) => ({
  slug, title, year, poster, image, media_type: mediaType
});

// ---------------------------------------------------------------------------
test('HM success: exact title, year-close match, verified poster', async () => {
  hmSearchJson = { results: [hmResult('Inception', { year: 2010, slug: 'inception', poster: 'https://img.heartmovies.cv/poster.jpg' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'heartmovies');
  assert.equal(result.url, 'https://img.heartmovies.cv/poster.jpg');
  assert.equal(stubCalls.head, 1);
});

// ---------------------------------------------------------------------------
test('HM empty poster → falls back to TMDB', async () => {
  hmSearchJson = { results: [hmResult('Inception', { year: 2010, slug: 'inception', poster: '', image: '' })] };
  hmMovieJson = { title: 'Inception', poster: '', image: '' };
  tmdbJson = { results: [tmdbResult('Inception', { year: '2010' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'tmdb');
  assert.ok(result.url.includes('image.tmdb.org') || result.url.includes('/api/img'));
});

// ---------------------------------------------------------------------------
test('HM broken image URL → detail endpoint recovery; if also broken → TMDB', async () => {
  // search poster broken; detail poster also broken → TMDB
  hmSearchJson = { results: [hmResult('Inception', { year: 2010, slug: 'inception', poster: 'https://img.heartmovies.cv/broken.jpg' })] };
  hmMovieJson = { title: 'Inception', poster: 'https://img.heartmovies.cv/broken2.jpg' };
  headStatus = 404;
  tmdbJson = { results: [tmdbResult('Inception', { year: '2010' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'tmdb');
});

// ---------------------------------------------------------------------------
test('HM broken search poster → detail poster recovered (no TMDB needed)', async () => {
  // search poster broken; detail poster fine → HM wins
  hmSearchJson = { results: [hmResult('Inception', { year: 2010, slug: 'inception', poster: 'https://img.heartmovies.cv/broken.jpg' })] };
  hmMovieJson = { title: 'Inception', poster: 'https://img.heartmovies.cv/good.jpg' };
  tmdbJson = { results: [tmdbResult('Inception', { year: '2010' })] };
  let headCalls = 0;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method ?? 'GET').toUpperCase();
    if (method === 'HEAD') {
      headCalls++;
      // first HEAD (search poster) = 404, second (detail poster) = 200
      return headOkResponse(headCalls === 1 ? 404 : 200);
    }
    return stubFetch(url, init);
  };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'heartmovies');
  assert.equal(result.url, 'https://img.heartmovies.cv/good.jpg');
});

// ---------------------------------------------------------------------------
test('HM 429 with no Retry-After → backs off, retries, then falls back to TMDB', async () => {
  hmSearchError = { ok: false, status: 429, headers: { get: () => null }, json: async () => ({}) };
  tmdbJson = { results: [tmdbResult('Inception', { year: '2010' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'tmdb');
  assert.ok(stubCalls.search >= 2 && stubCalls.search <= 3, `expected 2-3 search attempts, got ${stubCalls.search}`);
});

// ---------------------------------------------------------------------------
test('HM 429 with long Retry-After → bails immediately (TMDB), no infinite retry', async () => {
  hmSearchError = { ok: false, status: 429, headers: { get: (n) => (String(n).toLowerCase() === 'retry-after' ? '30' : null) }, json: async () => ({}) };
  tmdbJson = { results: [tmdbResult('Inception', { year: '2010' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'tmdb');
  assert.equal(stubCalls.search, 1, 'large Retry-After must not be waited out');
});

// ---------------------------------------------------------------------------
test('HM network timeout → retries with backoff → falls back to TMDB', async () => {
  hmSearchError = new Error('The operation was aborted'); // simulates AbortSignal.timeout
  tmdbJson = { results: [tmdbResult('Inception', { year: '2010' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'tmdb');
  assert.equal(stubCalls.search, 3, 'should retry exactly maxAttempts times');
});

// ---------------------------------------------------------------------------
test('HM invalid JSON → falls back to TMDB', async () => {
  hmSearchError = { ok: true, status: 200, headers: { get: () => null }, json: async () => { throw new SyntaxError('Unexpected token < in JSON'); } };
  tmdbJson = { results: [tmdbResult('Inception', { year: '2010' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'tmdb');
});

// ---------------------------------------------------------------------------
test('HM empty search → falls back to TMDB', async () => {
  hmSearchJson = { results: [] };
  tmdbJson = { results: [tmdbResult('Inception', { year: '2010' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'tmdb');
});

// ---------------------------------------------------------------------------
test('TMDB failure → placeholder', async () => {
  tmdbOk = false;
  hmSearchError = new Error('network down');
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'placeholder');
  assert.equal(result.url, null);
});

// ---------------------------------------------------------------------------
test('No HM key and no TMDB key → placeholder, no duplicate calls', async () => {
  delete process.env.HEARTMOVIES_API_KEY;
  delete process.env.TMDB_API_KEY;
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'placeholder');
  assert.equal(result.url, null);
  assert.equal(stubCalls.search, 0);
  assert.equal(stubCalls.tmdb, 0);
});

// ---------------------------------------------------------------------------
test('No exact-title match and no year match → TMDB, never an unrelated poster', async () => {
  hmSearchJson = { results: [hmResult('Inception II (1975)', { year: 1975, slug: 'x', poster: 'https://img.heartmovies.cv/x.jpg' })] };
  tmdbJson = { results: [tmdbResult('Inception', { year: '2010' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'tmdb');
});

// ---------------------------------------------------------------------------
test('Exact title but year far off (>1) → TMDB', async () => {
  hmSearchJson = { results: [hmResult('Inception', { year: 1999, slug: 'inception-remake', poster: 'https://img.heartmovies.cv/old.jpg' })] };
  tmdbJson = { results: [tmdbResult('Inception', { year: '2010' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'tmdb');
});

// ---------------------------------------------------------------------------
test('Similar-name only (partial) with matching year → HM used (close match)', async () => {
  hmSearchJson = { results: [hmResult('Inception Legacy', { year: 2010, slug: 'inception-legacy', poster: 'https://img.heartmovies.cv/legacy.jpg' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'heartmovies');
  assert.equal(result.url, 'https://img.heartmovies.cv/legacy.jpg');
});

// ---------------------------------------------------------------------------
test('Year-close exact match wins over far-year exact match', async () => {
  hmSearchJson = {
    results: [
      hmResult('Inception', { year: 1962, slug: 'a', poster: 'https://img.heartmovies.cv/a.jpg' }),
      hmResult('Inception', { year: 2010, slug: 'b', poster: 'https://img.heartmovies.cv/b.jpg' })
    ]
  };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.url, 'https://img.heartmovies.cv/b.jpg');
});

// ---------------------------------------------------------------------------
test('Cache: repeated lookups do not refetch the API', async () => {
  hmSearchJson = { results: [hmResult('Inception', { year: 2010, slug: 'inception', poster: 'https://img.heartmovies.cv/poster.jpg' })] };
  const resolvePoster = await freshResolve();
  const first = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  const second = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(first.url, 'https://img.heartmovies.cv/poster.jpg');
  assert.equal(second.url, 'https://img.heartmovies.cv/poster.jpg');
  assert.equal(stubCalls.search, 1, 'cached — only ONE API call');
});

// ---------------------------------------------------------------------------
test('Negative cache: missing poster does not refetch', async () => {
  hmSearchJson = { results: [hmResult('Inception', { year: 2010, slug: 'inception', poster: '', image: '' })] };
  hmMovieJson = { title: 'Inception' };
  tmdbOk = false;
  const resolvePoster = await freshResolve();
  const first = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  const second = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(first.url, null);
  assert.equal(second.url, null);
  assert.equal(stubCalls.search, 1, 'negative result cached — only ONE API call');
});

// ---------------------------------------------------------------------------
test('In-flight dedup: parallel identical lookups share one API call', async () => {
  hmSearchJson = { results: [hmResult('Inception', { year: 2010, slug: 'inception', poster: 'https://img.heartmovies.cv/poster.jpg' })] };
  const resolvePoster = await freshResolve();
  const [a, b] = await Promise.all([
    resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' }),
    resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' })
  ]);
  assert.equal(a.url, b.url);
  assert.equal(stubCalls.search, 1, 'deduplicated — only ONE API call');
});

// ---------------------------------------------------------------------------
test('IMDbio source with no IMDbio configured → HM first, then TMDB (IMDbio skipped)', async () => {
  hmSearchJson = { results: [hmResult('Inception', { year: 2010, slug: 'inception', poster: 'https://img.heartmovies.cv/poster.jpg' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'imdbio' });
  assert.equal(result.source, 'heartmovies', 'HM results are used before IMDbio');
});

// ---------------------------------------------------------------------------
test('TMDB search key stays server-side — key never appears in poster URL', async () => {
  hmSearchJson = { results: [hmResult('Inception', { year: 2010, slug: 'inception', poster: 'https://img.heartmovies.cv/poster.jpg' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.ok(!result.url.includes('test-tmdb-key'), 'TMDB key must never leak into the response');
  assert.ok(!JSON.stringify(result).includes('test-hm-key'), 'HM key must never leak into the response');
});

// ---------------------------------------------------------------------------
test('TMDB-only filter: tv media type must not match movie results', async () => {
  hmSearchJson = { results: [] };
  tmdbJson = { results: [tmdbResult('Inception', { year: '2010', mediaType: 'movie' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'tv', source: 'tmdb' });
  assert.equal(result.source, 'placeholder', 'movie result must not be served for a TV lookup');
});

// ---------------------------------------------------------------------------
test('isUsableImageUrl rejects protocol-relative and garbage URLs', async () => {
  const { isUsableImageUrl } = await import('../lib/heart-movies.ts');
  assert.equal(isUsableImageUrl('https://example.com/a.jpg'), true);
  assert.equal(isUsableImageUrl('/posters/x.jpg'), true);
  assert.equal(isUsableImageUrl('//evil.example/a.jpg'), false);
  assert.equal(isUsableImageUrl('not a url'), false);
  assert.equal(isUsableImageUrl(''), false);
  assert.equal(isUsableImageUrl(42), false);
});


// ---------------------------------------------------------------------------
test('Relative HM image path (/img?u=...) is absolutized against heartmovies.cv', async () => {
  hmSearchJson = { results: [hmResult('Inception', { year: 2010, slug: 'inception', poster: '', image: '/img?u=abc123' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'heartmovies');
  assert.equal(result.url, 'https://heartmovies.cv/img?u=abc123');
});

// ---------------------------------------------------------------------------
test('HEAD refused (405) → range GET decides loadability', async () => {
  hmSearchJson = { results: [hmResult('Inception', { year: 2010, slug: 'inception', poster: 'https://cdn.heartmovies.cv/poster.jpg' })] };
  headStatus = 405;
  getRangeStatus = 206;
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'heartmovies');
  assert.equal(result.url, 'https://cdn.heartmovies.cv/poster.jpg');
});

// ---------------------------------------------------------------------------
test('HEAD 404 and range GET 404 → broken poster → TMDB fallback', async () => {
  hmSearchJson = { results: [hmResult('Inception', { year: 2010, slug: 'inception', poster: 'https://cdn.heartmovies.cv/broken.jpg' })] };
  headStatus = 404;
  getRangeStatus = 404;
  tmdbJson = { results: [tmdbResult('Inception', { year: '2010' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  assert.equal(result.source, 'tmdb');
});

// ---------------------------------------------------------------------------
test('HEAD network error → range GET decides (404 → TMDB)', async () => {
  hmSearchJson = { results: [hmResult('Inception', { year: 2010, slug: 'inception', poster: 'https://cdn.heartmovies.cv/broken.jpg' })] };
  getRangeStatus = 404; // range GET also fails → poster broken
  // Actually simulate a network error by throwing on HEAD
  const realFetch2 = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method ?? 'GET').toUpperCase();
    const isApiEndpoint = u.includes('/api/search') || u.includes('/api/movie/') || u.startsWith(TMDB_BASE);
    if (method === 'HEAD' && !isApiEndpoint) throw new TypeError('network unavailable');
    return stubFetch(url, init);
  };
  tmdbJson = { results: [tmdbResult('Inception', { year: '2010' })] };
  const resolvePoster = await freshResolve();
  const result = await resolvePoster({ title: 'Inception', year: 2010, mediaType: 'movie', source: 'tmdb' });
  globalThis.fetch = realFetch2;
  assert.equal(result.source, 'tmdb');
});

// ---------------------------------------------------------------------------
console.info('poster-service tests done');
