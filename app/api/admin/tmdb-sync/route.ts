import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { LIMITS, rateLimit } from '@/lib/rate-limit';
import { prisma } from '@/lib/prisma';
import { syncFromTmdb, type SyncKind } from '@/lib/tmdb-sync';
import { tmdbConfigured } from '@/lib/tmdb';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  kinds: z.array(z.enum(['trending', 'now_playing', 'upcoming', 'on_the_air', 'popular_tv'])).min(1).max(5),
  limit: z.number().int().min(1).max(40)
});

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== 'ADMIN') return NextResponse.json({ error: 'Admin only' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  if (!tmdbConfigured()) return NextResponse.json({ error: 'TMDB_API_KEY missing — add it in Vercel and redeploy.' }, { status: 400 });

  const gate = await rateLimit(`admin-tmdb-sync:${user.id}`, LIMITS.adminAction.limit, LIMITS.adminAction.windowMs);
  if (!gate.ok) {
    return NextResponse.json(
      { error: `Sync is cooling down — ${gate.retryAfter}s baad try karo.` },
      { status: 429, headers: { 'Retry-After': String(gate.retryAfter), 'Cache-Control': 'no-store' } }
    );
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Choose at least one feed and a title count between 1 and 40.' }, { status: 400 });

  const summary = await syncFromTmdb({
    kinds: parsed.data.kinds as SyncKind[],
    limit: parsed.data.limit,
    pages: parsed.data.limit > 20 ? 2 : 1
  });

  await prisma.adminLog
    .create({ data: { actor: user.email, action: 'tmdb.sync.manual', target: parsed.data.kinds.join('+').slice(0, 60), meta: JSON.stringify({ added: summary.added, skipped: summary.skipped }) } })
    .catch(() => null);

  return NextResponse.json(summary, { status: summary.ok ? 200 : 502, headers: { 'Cache-Control': 'no-store' } });
}
