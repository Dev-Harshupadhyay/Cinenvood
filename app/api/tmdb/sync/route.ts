import { NextResponse } from 'next/server';
import { z } from 'zod';
import { syncFromTmdb, type SyncKind } from '@/lib/tmdb-sync';
import { tmdbConfigured } from '@/lib/tmdb';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const KINDS = ['trending', 'now_playing', 'upcoming', 'on_the_air', 'popular_tv'] as const;

const schema = z.object({
  kinds: z.array(z.enum(KINDS)).min(1).max(5).default(['trending', 'now_playing', 'on_the_air']),
  limit: z.number().int().min(1).max(40).default(14)
});

function authorized(req: Request) {
  const secret = (process.env.CRON_SECRET ?? '').trim();
  if (!secret) return false;
  const header = req.headers.get('authorization') ?? '';
  if (header === `Bearer ${secret}`) return true;
  const url = new URL(req.url);
  return url.searchParams.get('secret') === secret;
}

/**
 * GET /api/tmdb/sync — scheduled catalogue refresh.
 *
 * Vercel Cron isse roz chalata hai (vercel.json → crons). Manual test:
 *   curl -H "Authorization: Bearer $CRON_SECRET" \
 *     "https://site/api/tmdb/sync?kinds=trending,now_playing,on_the_air&limit=14"
 */
export async function GET(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!tmdbConfigured()) {
    return NextResponse.json({ error: 'TMDB_API_KEY missing on this deployment.' }, { status: 400 });
  }

  const url = new URL(req.url);
  const kindsParam = url.searchParams.get('kinds');
  const parsed = schema.safeParse({
    kinds: kindsParam ? kindsParam.split(',').map((value) => value.trim()).filter(Boolean) : undefined,
    limit: url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined
  });
  const input = parsed.success ? parsed.data : { kinds: ['trending', 'now_playing', 'on_the_air'] as SyncKind[], limit: 14 };

  const summary = await syncFromTmdb(input);
  return NextResponse.json(summary, { status: summary.ok ? 200 : 502, headers: { 'Cache-Control': 'no-store' } });
}
