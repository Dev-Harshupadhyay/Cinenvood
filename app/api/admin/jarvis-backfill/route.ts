import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/session';
import { LIMITS, rateLimit } from '@/lib/rate-limit';
import { getImdbReviews, getImdbTitle, searchImdbTitles, imdbTitleNamesMatch } from '@/lib/imdbio';
import { generateAutoJarvisReviewOnce, imdbTitleFields } from '@/lib/jarvis-auto-review';
import { JARVIS_AUTHOR, JARVIS_SOURCE_LANG, JARVIS_LEGACY_SOURCE_LANGS } from '@/lib/jarvis-rulebook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const schema = z.object({ limit: z.number().int().min(1).max(10).default(3) });

/**
 * POST /api/admin/jarvis-backfill
 *
 * Har uss published title ke liye Jarvis review banao jiske paas pehle se koi
 * Jarvis review nahi hai. Har call max 10 titles leti hai (Vercel ki 60s limit
 * ki wajah se) — button baar-baar dabane par aage badhta jaata hai.
 */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Admin only' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!process.env.GEMINI_API_KEY?.trim()) {
    return NextResponse.json({ error: 'GEMINI_API_KEY missing — Jarvis reviews cannot be written.' }, { status: 400 });
  }

  const gate = await rateLimit(`jarvis-backfill:${user.id}`, LIMITS.jarvisAutoReview.limit, LIMITS.jarvisAutoReview.windowMs);
  if (!gate.ok) {
    return NextResponse.json(
      { error: `Backfill cooling down — ${gate.retryAfter}s baad try karo.` },
      { status: 429, headers: { 'Retry-After': String(gate.retryAfter), 'Cache-Control': 'no-store' } }
    );
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  const limit = parsed.success ? parsed.data.limit : 3;

  const ownerEmail = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  const owner = ownerEmail ? await prisma.user.findUnique({ where: { email: ownerEmail }, select: { id: true, name: true } }) : null;
  const personal = owner
    ? await prisma.review.findMany({
        where: { userId: owner.id, status: 'PUBLISHED', spoiler: false, editorial: false, body: { not: '' } },
        orderBy: { createdAt: 'desc' },
        take: 6,
        select: { headline: true, body: true, sourceLang: true }
      })
    : [];
  const names = [...new Set(['CiNEMAsFLiX', owner?.name].filter((name): name is string => Boolean(name)))];
  const editorial = personal.length >= 6 || names.length === 0
    ? []
    : await prisma.review.findMany({
        where: { editorial: true, status: 'PUBLISHED', spoiler: false, authorName: { in: names }, body: { not: '' } },
        orderBy: { createdAt: 'desc' },
        take: 6 - personal.length,
        select: { headline: true, body: true, sourceLang: true }
      });
  const styleSamples = [...personal, ...editorial].slice(0, 6);

  if (styleSamples.length === 0) {
    return NextResponse.json(
      { error: 'Jarvis ko style seekhne ke liye Harsh ka kam se kam ek published non-spoiler review chahiye.' },
      { status: 409 }
    );
  }

  // Titles jinke paas Jarvis review hai — unhe skip karo.
  const covered = new Set(
    (
      await prisma.review.findMany({
        where: { status: 'PUBLISHED', editorial: true, authorName: JARVIS_AUTHOR, sourceLang: { in: JARVIS_LEGACY_SOURCE_LANGS } },
        select: { titleId: true }
      })
    ).map((row) => row.titleId)
  );
  const pending = await prisma.title.findMany({
    where: { status: 'PUBLISHED', id: { notIn: [...covered] } },
    orderBy: [{ featured: 'desc' }, { createdAt: 'desc' }],
    take: limit,
    select: { id: true, title: true, year: true, mediaType: true, imdbId: true }
  });

  const done: string[] = [];
  const failed: string[] = [];

  for (const title of pending) {
    try {
      let imdbId = title.imdbId;
      if (!imdbId) {
        const candidates = await searchImdbTitles(`${title.title} ${title.year}`).catch(() => []);
        imdbId = candidates.find((candidate) =>
          [candidate.title, candidate.titleLocalized].some((name) => name && imdbTitleNamesMatch(title.title, name)) &&
          (!candidate.year || Math.abs(candidate.year - title.year) <= 1)
        )?.imdbId ?? null;
      }
      if (!imdbId) {
        failed.push(`${title.title} (no IMDb match)`);
        continue;
      }

      const imdb = await getImdbTitle(imdbId);
      if (!imdb) {
        failed.push(`${title.title} (IMDbio unavailable)`);
        continue;
      }

      const imdbReviews = await getImdbReviews(imdbId).catch(() => []);
      const draft = await generateAutoJarvisReviewOnce(imdb.imdbId, { title: imdb, styleSamples, imdbReviews });
      if (!draft) {
        failed.push(`${title.title} (draft rejected)`);
        continue;
      }

      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${imdb.imdbId}, 0))`;
        const prior = await tx.review.findFirst({
          where: { titleId: title.id, editorial: true, authorName: JARVIS_AUTHOR, sourceLang: { in: JARVIS_LEGACY_SOURCE_LANGS } },
          select: { id: true }
        });
        if (prior) return;
        await tx.review.create({
          data: {
            titleId: title.id,
            rating: draft.rating,
            headline: draft.headlineEn,
            body: draft.bodyEn,
            headlineEn: draft.headlineEn,
            bodyEn: draft.bodyEn,
            headlineHi: draft.headlineHi,
            bodyHi: draft.bodyHi,
            sourceLang: JARVIS_SOURCE_LANG,
            editorial: true,
            authorName: JARVIS_AUTHOR,
            status: 'PUBLISHED',
            spoiler: false,
            featured: false,
            homeSpot: false
          }
        });
        await tx.title.update({ where: { id: title.id }, data: imdbTitleFields(imdb) }).catch(() => null);
      });

      done.push(title.title);
    } catch (error) {
      failed.push(`${title.title} (${error instanceof Error ? error.message.slice(0, 40) : 'error'})`);
    }
  }

  const remaining = await prisma.title.count({ where: { status: 'PUBLISHED' } }).then(async (total) => {
    const coveredNow = await prisma.review.count({
      where: { status: 'PUBLISHED', editorial: true, authorName: JARVIS_AUTHOR, sourceLang: { in: JARVIS_LEGACY_SOURCE_LANGS } }
    });
    return Math.max(0, total - coveredNow);
  });

  return NextResponse.json(
    {
      ok: true,
      created: done,
      failed,
      checked: pending.length,
      remaining,
      message: `${done.length} Jarvis review${done.length === 1 ? '' : 's'} saved. ${remaining} titles baaki hain.`
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
