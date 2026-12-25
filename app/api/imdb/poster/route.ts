import { NextResponse } from 'next/server';
import { clientIp, LIMITS, rateLimit } from '@/lib/rate-limit';
import { resolvePoster } from '@/lib/poster-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Poster fallback endpoint. Thin adapter over lib/poster-service.ts —
 * the only server-side source of poster resolution (Heart Movies → IMDbio → TMDB → placeholder).
 *
 * Response contract is unchanged: { coverUrl, source } on success or
 * { coverUrl: null, error } on failure. The client never sees API keys.
 */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const title = (params.get('title') ?? '').trim().slice(0, 100);
  const yearValue = (params.get('year') ?? '').trim();
  const year = /^\d{4}$/.test(yearValue) ? Number(yearValue) : 0;
  const mediaType = params.get('mediaType') === 'tv' ? 'tv' : 'movie';
  const imdbId = (params.get('imdbId') ?? '').trim();
  const source = params.get('source') === 'tmdb' ? 'tmdb' : 'imdbio';

  if (imdbId && !/^tt\d+$/.test(imdbId)) {
    return NextResponse.json({ coverUrl: null, error: 'Invalid IMDb ID.' }, { status: 400 });
  }
  if (title.length < 2 && !(source === 'imdbio' && imdbId)) {
    return NextResponse.json({ coverUrl: null, error: 'A title or valid IMDb ID is required.' }, { status: 400 });
  }

  const gate = await rateLimit(`poster-fallback:${clientIp(req)}`, LIMITS.search.limit, LIMITS.search.windowMs);
  if (!gate.ok) return NextResponse.json({ coverUrl: null }, { status: 429, headers: { 'Retry-After': String(gate.retryAfter) } });

  try {
    const result = await resolvePoster({ title, year, mediaType, imdbId: imdbId || null, source });

    // Null results are never cached — a single transient failure must not
    // keep the UI in "thumbnail unavailable" state for a full day.
    const cacheable = Boolean(result.url);
    return NextResponse.json(
      { coverUrl: result.url, source: result.source },
      {
        headers: {
          'Cache-Control': cacheable
            ? 'public, s-maxage=86400, stale-while-revalidate=604800'
            : 'no-store, max-age=0'
        }
      }
    );
  } catch (error) {
    console.warn('[poster-fallback] lookup failed:', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json(
      { coverUrl: null },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  }
}
