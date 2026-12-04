import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/session';
import { getOwnerStyleSamples } from '@/lib/jarvis-samples';
import { JARVIS_AUTHOR, JARVIS_LEGACY_SOURCE_LANGS } from '@/lib/jarvis-rulebook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/jarvis-status
 *
 * "Jarvis review kyun nahi likh raha" ka seedha jawab — admin panel se.
 * Batata hai: Gemini key hai ya nahi, style samples mile ya nahi (aur kahan se),
 * kitne titles covered hain, kitne baaki hain.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  }

  const geminiReady = Boolean(process.env.GEMINI_API_KEY?.trim());
  const adminEmailSet = Boolean(process.env.ADMIN_EMAIL?.trim());
  const adminEmail = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();

  const [context, totalTitles, coveredTitles, ownerUser] = await Promise.all([
    getOwnerStyleSamples().catch(() => ({ samples: [], source: 'none' as const })),
    prisma.title.count({ where: { status: 'PUBLISHED' } }),
    prisma.review
      .findMany({
        where: { status: 'PUBLISHED', editorial: true, authorName: JARVIS_AUTHOR, sourceLang: { in: JARVIS_LEGACY_SOURCE_LANGS } },
        select: { titleId: true }
      })
      .then((rows) => new Set(rows.map((row) => row.titleId)).size),
    adminEmail
      ? prisma.user.findUnique({
          where: { email: adminEmail },
          select: { id: true, email: true, name: true, role: true, _count: { select: { reviews: true } } }
        })
      : null
  ]);

  const samplePreview = context.samples.slice(0, 2).map((sample) => ({
    headline: sample.headline,
    excerpt: sample.body.slice(0, 140),
    lang: sample.sourceLang
  }));

  const problems: string[] = [];
  if (!geminiReady) problems.push('GEMINI_API_KEY missing — Jarvis likh hi nahi sakta.');
  if (!adminEmailSet) problems.push('ADMIN_EMAIL set nahi hai — owner account guess nahi ho sakta.');
  if (context.samples.length === 0) {
    problems.push('Koi editorial/owner review nahi mila — Jarvis ke paas seekhne ke liye andaaz nahi hai. Ek review publish karo.');
  }

  return NextResponse.json(
    {
      ok: problems.length === 0,
      geminiReady,
      adminEmailSet,
      styleSamples: context.samples.length,
      styleSource: context.source,
      samplePreview,
      ownerAccount: ownerUser
        ? { email: ownerUser.email, name: ownerUser.name, role: ownerUser.role, reviewCount: ownerUser._count.reviews }
        : null,
      catalogue: { totalTitles, coveredTitles, remaining: Math.max(0, totalTitles - coveredTitles) },
      problems
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
