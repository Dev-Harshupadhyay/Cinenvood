import 'server-only';

import { prisma } from '@/lib/prisma';

export type StyleSample = { headline: string | null; body: string; sourceLang: string | null };
export type OwnerContext = {
  samples: StyleSample[];
  /** Kahan se mile — admin UI/preview ke liye, taaki debugging aasaan ho. */
  source: 'admin account' | 'admin members' | 'editorial byline' | 'any editorial' | 'none';
};

const SAMPLE_LIMIT = 6;

/**
 * Jarvis ka style rulebook = owner ke *apne* published, non-spoiler reviews.
 *
 * Pehle sirf `ADMIN_EMAIL` user par depend karta tha. Agar wo env var set na ho,
 * ya reviews kisi aur account se likhe gaye hon, to samples zero ho jaate the
 * aur Jarvis har title par "no-style" error deta tha — farakk "Jarvis review hi
 * nahi likh raha" jaisa lagta tha.
 *
 * Cascade:
 *   1. `ADMIN_EMAIL` wala account (agar review usi account se likhe hain)
 *   2. koi bhi user jiska `role = ADMIN` hai
 *   3. editorial byline (`CiNEMAsFLiX`, owner ka naam, admin members ke naam)
 *
 * Kabhi bhi kisi doosre user ka review style source nahi banta.
 */
export async function getOwnerStyleSamples(): Promise<OwnerContext> {
  const email = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  const owner = email ? await prisma.user.findUnique({ where: { email }, select: { id: true, name: true } }) : null;

  // 1) ADMIN_EMAIL account.
  if (owner) {
    const personal = await prisma.review.findMany({
      where: { userId: owner.id, status: 'PUBLISHED', spoiler: false, editorial: false, body: { not: '' } },
      orderBy: { createdAt: 'desc' },
      take: SAMPLE_LIMIT,
      select: { headline: true, body: true, sourceLang: true }
    });
    if (personal.length) return { samples: personal, source: 'admin account' };
  }

  // 2) Koi bhi ADMIN role member.
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN' }, select: { id: true, name: true }, take: 5 });
  if (admins.length) {
    const adminSamples = await prisma.review.findMany({
      where: { userId: { in: admins.map((admin) => admin.id) }, status: 'PUBLISHED', spoiler: false, body: { not: '' } },
      orderBy: { createdAt: 'desc' },
      take: SAMPLE_LIMIT,
      select: { headline: true, body: true, sourceLang: true }
    });
    if (adminSamples.length) return { samples: adminSamples, source: 'admin members' };
  }

  // 3) Editorial byline.
  const names = [...new Set(
    ['CiNEMAsFLiX', owner?.name, ...admins.map((admin) => admin.name)]
      .filter((name): name is string => Boolean(name && name.trim()))
  )];
  const editorial = names.length
    ? await prisma.review.findMany({
        where: { editorial: true, status: 'PUBLISHED', spoiler: false, authorName: { in: names }, body: { not: '' } },
        orderBy: { createdAt: 'desc' },
        take: SAMPLE_LIMIT,
        select: { headline: true, body: true, sourceLang: true }
      })
    : [];

  if (editorial.length) return { samples: editorial, source: 'editorial byline' };

  /**
   * 4) Last resort: koi bhi editorial review.
   *
   * Kabhi kabhi byline kisi aur naam se hota hai (purana import, alag spelling).
   * Us case mein bhi Jarvis ko voice milni chahiye — warna feature silently
   * "no-style" error deta rehta hai. Editorial reviews site ke apne likhe hue
   * hote hain, isliye voice source ke taur par safe hain.
   */
  const anyEditorial = await prisma.review.findMany({
    where: { editorial: true, status: 'PUBLISHED', spoiler: false, body: { not: '' } },
    orderBy: { createdAt: 'desc' },
    take: SAMPLE_LIMIT,
    select: { headline: true, body: true, sourceLang: true }
  });
  return { samples: anyEditorial, source: anyEditorial.length ? 'any editorial' : 'none' };
}

/** Human-readable count — "3 of the owner's own published reviews". */
export function styleSourceLabel(count: number) {
  return count === 0
    ? 'no owner samples yet'
    : `${count} of the owner's own published review${count === 1 ? '' : 's'}`;
}
