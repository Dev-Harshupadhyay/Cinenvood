import { prisma } from '@/lib/prisma';
import { parseList } from '@/lib/format';
import { resolveMediaSrc } from '@/lib/media';
import { withAuthor, withAuthors, type Authored } from '@/lib/reviews';

export type PosterTitle = {
  id: string;
  slug: string;
  title: string;
  year: number;
  runtime: number;
  poster: string;
  imdbId?: string | null;
  genres: string[];
  imdbRating: number | null;
  tmdbScore: number | null;
  mediaType?: 'movie' | 'tv';
  overview?: string;
  backdrop?: string;
  reviewCount: number;
  likes: number;
  addedAt?: string;
  communityScore: number | null;
  trailerEn?: string | null;
  trailerHi?: string | null;
};

/* ── Row types (schema.prisma se) ──────────────────────────────────────
 * Explicit shapes zaroori hain: `withAuthors()` / `withViewerLikes()` generic
 * hain, aur jab Prisma ka inferred row type kisi wajah se `any` ban jaye to
 * callback params implicit-`any` ho jaate hain aur `next build` type-check
 * fail karta hai. Yahan contract likha hua hai, isliye build deterministic hai.
 */
export type TitleRow = {
  id: string;
  slug: string;
  tmdbId: number | null;
  mediaType: string;
  title: string;
  year: number;
  runtime: number;
  overview: string;
  poster: string;
  backdrop: string;
  genres: string;
  director: string | null;
  cast: string | null;
  tmdbScore: number | null;
  imdbRating: number | null;
  imdbId: string | null;
  rtRating: number | null;
  metascore: number | null;
  imdbVotes: number | null;
  trailerEn: string | null;
  trailerHi: string | null;
  featured: boolean;
  status: string;
  createdAt: Date;
};

/** Card/rail ke liye chhota title shape (index queries isi ko select karti hain). */
export type TitleCardRow = Pick<TitleRow, 'id' | 'slug' | 'title' | 'year' | 'poster' | 'mediaType' | 'imdbId'> & {
  imdbRating?: number | null;
};

export type ReviewRow = {
  id: string;
  rating: number;
  headline: string | null;
  body: string;
  headlineEn: string | null;
  bodyEn: string | null;
  headlineHi: string | null;
  bodyHi: string | null;
  sourceLang: string | null;
  spoiler: boolean;
  featured: boolean;
  homeSpot: boolean;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  userId: string | null;
  authorName: string | null;
  editorial: boolean;
  titleId: string;
  user: ReviewAuthorRow | null;
  title: TitleCardRow;
  _count: { likes: number; comments: number };
};

/** Prisma select ka user shape (role yahan string aata hai, enum nahi). */
export type ReviewAuthorRow = {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  role?: string | null;
  bio?: string | null;
};

export type CommentRow = {
  id: string;
  body: string;
  status: string;
  createdAt: Date;
  userId: string;
  reviewId: string;
  user: ReviewAuthorRow;
};

/** Title detail page ka poora hydrated shape (reviews + parsed genres/cast). */
export type TitleDetail = Omit<TitleRow, 'genres' | 'cast'> & {
  genres: string[];
  cast: { name: string; role: string }[];
  reviews: Authored<ReviewRow>[];
  _count: { likes: number };
  communityReviewCount: number;
  communityScore: number | null;
  ratingBuckets: { rating: number; count: number }[];
};

/** Home page ka poora payload — explicit type taaki consumers ko `any` na mile. */
export type HomeData = {
  hero: (PosterTitle & { backdrop: string; overview: string; director: string | null; cast: { name: string; role: string }[] }) | null;
  trending: PosterTitle[];
  newest: PosterTitle[];
  series: PosterTitle[];
  genres: string[];
  total: number;
};

const titleSelect = {
  id: true,
  slug: true,
  title: true,
  mediaType: true,
  year: true,
  runtime: true,
  poster: true,
  imdbId: true,
  createdAt: true,
  backdrop: true,
  overview: true,
  genres: true,
  trailerEn: true,
  trailerHi: true,
  imdbRating: true,
  tmdbScore: true,
  _count: { select: { reviews: { where: { status: 'PUBLISHED' as const, editorial: false } }, likes: true } },
  reviews: { where: { status: 'PUBLISHED' as const, editorial: false }, select: { rating: true } }
} as const;

function mapTitle(t: any): PosterTitle {
  const ratings: number[] = (t.reviews ?? []).map((r: { rating: number }) => r.rating);
  return {
    id: t.id,
    slug: t.slug,
    title: t.title,
    mediaType: t.mediaType === 'tv' ? 'tv' : 'movie',
    overview: t.overview ?? '',
    backdrop: resolveMediaSrc(t.backdrop, 'w1280'),
    year: t.year,
    runtime: t.runtime,
    poster: resolveMediaSrc(t.poster),
    imdbId: t.imdbId ?? null,
    genres: parseList<string>(t.genres),
    imdbRating: t.imdbRating,
    tmdbScore: t.tmdbScore ?? null,
    reviewCount: t._count?.reviews ?? 0,
    likes: t._count?.likes ?? 0,
    addedAt: t.createdAt ? new Date(t.createdAt).toISOString() : undefined,
    communityScore: ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : null,
    trailerEn: (t as any).trailerEn ?? null,
    trailerHi: (t as any).trailerHi ?? null
  };
}

export async function getCatalogue(opts: { q?: string; genre?: string; sort?: string; take?: number; skip?: number; mediaType?: 'movie' | 'tv' | 'all' } = {}): Promise<PosterTitle[]> {
  const { q, genre, sort = 'trending', take = 60, skip = 0, mediaType = 'all' } = opts;
  const where: any = { status: 'PUBLISHED' };
  if (mediaType !== 'all') where.mediaType = mediaType;
  if (q) {
    where.OR = [{ title: { contains: q, mode: 'insensitive' } }, { overview: { contains: q, mode: 'insensitive' } }, { director: { contains: q, mode: 'insensitive' } }];
  }
  const rows = await prisma.title.findMany({ where, select: titleSelect });
  let list = rows.map(mapTitle);
  if (genre && genre !== 'All') list = list.filter((t) => t.genres.some((g) => g.toLowerCase() === genre.toLowerCase()));
  const by: Record<string, (a: PosterTitle, b: PosterTitle) => number> = {
    trending: (a, b) => b.likes * 2 + b.reviewCount * 3 - (a.likes * 2 + a.reviewCount * 3),
    // "Newest" ka matlab: catalogue mein sabse pehle aaya (sync/import ka time).
    // Release year sort se naya imported title purane 2027-release ke neeche chhup jaata tha.
    newest: (a, b) => (Date.parse(b.addedAt ?? '') || 0) - (Date.parse(a.addedAt ?? '') || 0) || b.year - a.year,
    rating: (a, b) => (b.communityScore ?? b.imdbRating ?? 0) - (a.communityScore ?? a.imdbRating ?? 0),
    title: (a, b) => a.title.localeCompare(b.title)
  };
  list.sort(by[sort] ?? by.trending);
  return list.slice(Math.max(0, skip), Math.max(0, skip) + take);
}

/** Ek hi DB pass mein page + total — pagination ke liye (duplicate query se bacho). */
export async function getCataloguePage(opts: { q?: string; genre?: string; sort?: string; take?: number; skip?: number; mediaType?: 'movie' | 'tv' | 'all' } = {}): Promise<{ page: PosterTitle[]; total: number; hasMore: boolean }> {
  const { q, genre, sort = 'trending', take = 48, skip = 0, mediaType = 'all' } = opts;
  const where: any = { status: 'PUBLISHED' };
  if (mediaType !== 'all') where.mediaType = mediaType;
  if (q) {
    where.OR = [{ title: { contains: q, mode: 'insensitive' } }, { overview: { contains: q, mode: 'insensitive' } }, { director: { contains: q, mode: 'insensitive' } }];
  }
  const rows = await prisma.title.findMany({ where, select: titleSelect });
  let list = rows.map(mapTitle);
  if (genre && genre !== 'All') list = list.filter((t) => t.genres.some((g) => g.toLowerCase() === genre.toLowerCase()));
  const by: Record<string, (a: PosterTitle, b: PosterTitle) => number> = {
    trending: (a, b) => b.likes * 2 + b.reviewCount * 3 - (a.likes * 2 + a.reviewCount * 3),
    newest: (a, b) => (Date.parse(b.addedAt ?? '') || 0) - (Date.parse(a.addedAt ?? '') || 0) || b.year - a.year,
    rating: (a, b) => (b.communityScore ?? b.imdbRating ?? 0) - (a.communityScore ?? a.imdbRating ?? 0),
    title: (a, b) => a.title.localeCompare(b.title)
  };
  list.sort(by[sort] ?? by.trending);
  const total = list.length;
  const page = list.slice(Math.max(0, skip), Math.max(0, skip) + take);
  return { page, total, hasMore: skip + page.length < total };
}

/**
 * Home page ka poora data — ek hi table scan.
 *
 * Pehle home `getCatalogue` ko do baar (trending + newest), `getFeatured` aur
 * `getGenres` ko bhi alag-alag call karta tha: 4 queries, aur do baar poore
 * 266 rows + unke review ratings. Yahi "site bahut heavy hai" ki asli wajah thi.
 * Ab ek findMany se hero/rails/genres/tv sab nikal aate hain.
 */
export async function getHomeData(): Promise<HomeData> {
  const [featured, rows] = await Promise.all([
    prisma.title.findFirst({
      where: { status: 'PUBLISHED' },
      orderBy: [{ featured: 'desc' }, { createdAt: 'desc' }],
      select: { ...titleSelect, backdrop: true, overview: true, director: true, cast: true }
    }),
    prisma.title.findMany({ where: { status: 'PUBLISHED' }, select: titleSelect })
  ]);

  const all = rows.map(mapTitle);
  const trending = [...all]
    .sort((a, b) => (b.likes * 2 + b.reviewCount * 3) - (a.likes * 2 + a.reviewCount * 3))
    .slice(0, 16);
  const newest = [...all]
    .sort((a, b) => (Date.parse(b.addedAt ?? '') || 0) - (Date.parse(a.addedAt ?? '') || 0) || b.year - a.year)
    .slice(0, 12);
  const series = [...all]
    .filter((title) => title.mediaType === 'tv')
    .sort((a, b) => (Date.parse(b.addedAt ?? '') || 0) - (Date.parse(a.addedAt ?? '') || 0) || b.year - a.year)
    .slice(0, 12);

  const genreSet = new Set<string>();
  for (const title of all) for (const g of title.genres) genreSet.add(g);
  const genres = [...genreSet].sort();

  const hero = featured
    ? {
        ...mapTitle(featured),
        backdrop: resolveMediaSrc((featured as any).backdrop as string, 'w1280'),
        overview: ((featured as any).overview as string) ?? '',
        director: (featured as any).director as string | null,
        cast: parseList<{ name: string; role: string }>((featured as any).cast)
      }
    : null;

  return { hero, trending, newest, series, genres, total: all.length };
}

export async function getFeatured() {
  const row = await prisma.title.findFirst({
    where: { status: 'PUBLISHED' },
    orderBy: [{ featured: 'desc' }, { createdAt: 'desc' }],
    select: { ...titleSelect, backdrop: true, overview: true, director: true, cast: true }
  });
  if (!row) return null;
  return {
    ...mapTitle(row),
    backdrop: resolveMediaSrc((row as any).backdrop, 'w1280'),
    overview: (row as any).overview,
    director: (row as any).director,
    cast: parseList<{ name: string; role: string }>((row as any).cast)
  };
}

export async function getTitleBySlug(slug: string): Promise<TitleDetail | null> {
  const row = await prisma.title.findUnique({
    where: { slug },
    include: {
      reviews: {
        where: { status: 'PUBLISHED' },
        orderBy: [{ homeSpot: 'desc' }, { editorial: 'desc' }, { featured: 'desc' }, { createdAt: 'desc' }],
        include: {
          user: { select: { id: true, name: true, email: true, image: true, bio: true, role: true } },
          _count: { select: { likes: true, comments: true } }
        }
      },
      _count: { select: { likes: true } }
    }
  });
  if (!row) return null;
  const reviewRows = row.reviews as ReviewRow[];
  const communityRatings: number[] = reviewRows.filter((review) => !review.editorial).map((review) => review.rating);
  return {
    ...row,
    poster: resolveMediaSrc(row.poster),
    backdrop: resolveMediaSrc(row.backdrop, 'w1280'),
    reviews: withAuthors(reviewRows) as Authored<ReviewRow>[],
    genres: parseList<string>(row.genres),
    cast: parseList<{ name: string; role: string }>(row.cast),
    communityReviewCount: communityRatings.length,
    communityScore: communityRatings.length ? Math.round((communityRatings.reduce((a, b) => a + b, 0) / communityRatings.length) * 10) / 10 : null,
    ratingBuckets: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => ({ rating: n, count: communityRatings.filter((r) => r === n).length }))
  };
}

export async function withViewerLikes<T extends { id: string }>(reviews: T[], viewerId?: string | null) {
  if (!viewerId || reviews.length === 0) return reviews as (T & { likedByViewer: boolean })[];
  const likes = await prisma.reviewLike.findMany({
    where: { userId: viewerId, reviewId: { in: reviews.map((r) => r.id) } },
    select: { reviewId: true }
  });
  const set = new Set(likes.map((l) => l.reviewId));
  return reviews.map((r) => ({ ...r, likedByViewer: set.has(r.id) }));
}

export async function getLatestReviews(take = 6, opts: { excludeTitleId?: string; userId?: string } = {}): Promise<Authored<ReviewRow>[]> {
  const rows = await prisma.review.findMany({
    where: {
      status: 'PUBLISHED',
      OR: [{ sourceLang: null }, { sourceLang: { notIn: ['jarvis-auto', 'jarvis-auto-v2'] } }],
      ...(opts.excludeTitleId ? { titleId: { not: opts.excludeTitleId } } : {}),
      ...(opts.userId ? { userId: opts.userId } : {})
    },
    orderBy: [{ homeSpot: 'desc' }, { editorial: 'desc' }, { featured: 'desc' }, { createdAt: 'desc' }],
    take,
    include: {
      user: { select: { id: true, name: true, image: true, email: true, role: true } },
      title: { select: { id: true, slug: true, title: true, year: true, poster: true, mediaType: true, imdbId: true } },
      _count: { select: { likes: true, comments: true } }
    }
  });
  return withAuthors(rows as ReviewRow[]) as Authored<ReviewRow>[];
}

export async function getTopReviews(take = 5): Promise<Authored<ReviewRow>[]> {
  const rows = await prisma.review.findMany({
    where: { status: 'PUBLISHED', OR: [{ sourceLang: null }, { sourceLang: { notIn: ['jarvis-auto', 'jarvis-auto-v2'] } }] },
    orderBy: [{ homeSpot: 'desc' }, { editorial: 'desc' }, { featured: 'desc' }, { likes: { _count: 'desc' } }, { createdAt: 'desc' }],
    take,
    include: {
      user: { select: { id: true, name: true, image: true, email: true, role: true } },
      title: { select: { id: true, slug: true, title: true, year: true, poster: true, mediaType: true, imdbId: true } },
      _count: { select: { likes: true, comments: true } }
    }
  });
  return withAuthors(rows as ReviewRow[]) as Authored<ReviewRow>[];
}

export type ReviewDetailRow = Omit<ReviewRow, 'title' | '_count'> & {
  title: TitleCardRow;
  user: ReviewAuthorRow | null;
  comments: CommentRow[];
  _count: { likes: number };
};

export async function getReview(id: string): Promise<Authored<ReviewDetailRow> | null> {
  const row = await prisma.review.findUnique({
    where: { id },
    include: {
      user: { select: { id: true, name: true, email: true, image: true, bio: true } },
      title: true,
      _count: { select: { likes: true } },
      comments: {
        where: { status: 'PUBLISHED' },
        orderBy: { createdAt: 'asc' },
        include: { user: { select: { id: true, name: true, image: true, email: true, role: true } } }
      }
    }
  });
  if (!row) return null;
  return {
    ...(withAuthor(row as ReviewDetailRow) as Authored<ReviewDetailRow>),
    comments: (row.comments as CommentRow[]).map((c) => ({ ...c, user: { ...c.user, role: (c.user.role ?? 'USER') as 'USER' | 'ADMIN' } }))
  };
}

export async function getGenres(): Promise<string[]> {
  const rows = await prisma.title.findMany({ where: { status: 'PUBLISHED' }, select: { genres: true } });
  const set = new Set<string>();
  rows.forEach((r) => parseList<string>(r.genres).forEach((g) => set.add(g)));
  return [...set].sort();
}

export async function getPlatformStats() {
  const [users, titles, reviews, comments, likes, watchlists] = await Promise.all([
    prisma.user.count(),
    prisma.title.count({ where: { status: 'PUBLISHED' } }),
    prisma.review.count({ where: { status: 'PUBLISHED', OR: [{ sourceLang: null }, { sourceLang: { notIn: ['jarvis-auto', 'jarvis-auto-v2'] } }] } }),
    prisma.comment.count({ where: { status: 'PUBLISHED' } }),
    prisma.reviewLike.count(),
    prisma.titleLike.count({ where: { kind: 'WATCHLIST' } })
  ]);
  return { users, titles, reviews, comments, likes, watchlists };
}

export async function getTopMembers(take = 5): Promise<(ReviewAuthorRow & { _count: { reviews: number } })[]> {
  const users = await prisma.user.findMany({
    take,
    include: { _count: { select: { reviews: true } } },
    orderBy: { reviews: { _count: 'desc' } }
  });
  return users.filter((u) => u._count.reviews > 0);
}

/* ── Analytics (admin) ────────────────────────────────────────────────── */
export type DayPoint = { day: string; views: number; visitors: number };
export type TopPath = { path: string; views: number };

export async function getAnalytics() {
  const since30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const since7 = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const [daily, topPaths, topTitles, devices, refs, totals] = await Promise.all([
    prisma.$queryRaw<DayPoint[]>`
      SELECT to_char(d.day, 'DD Mon') AS day,
             COUNT(v.id)::int AS views,
             COUNT(DISTINCT v.visitor)::int AS visitors
      FROM generate_series(current_date - interval '13 days', current_date, interval '1 day') AS d(day)
      LEFT JOIN "cinemood"."PageView" v ON date_trunc('day', v."createdAt") = d.day
      GROUP BY d.day ORDER BY d.day`,
    prisma.$queryRaw<TopPath[]>`
      SELECT path, COUNT(*)::int AS views FROM "cinemood"."PageView"
      WHERE "createdAt" > ${since30}
      GROUP BY path ORDER BY views DESC LIMIT 8`,
    prisma.$queryRaw<{ title: string; slug: string; views: number }[]>`
      SELECT t.title, t.slug, COUNT(*)::int AS views
      FROM "cinemood"."PageView" v JOIN "cinemood"."Title" t ON t.id = v."titleId"
      WHERE v."createdAt" > ${since30}
      GROUP BY t.title, t.slug ORDER BY views DESC LIMIT 8`,
    prisma.$queryRaw<{ device: string; views: number }[]>`
      SELECT COALESCE(device, 'unknown') AS device, COUNT(*)::int AS views
      FROM "cinemood"."PageView" WHERE "createdAt" > ${since30}
      GROUP BY device ORDER BY views DESC`,
    prisma.$queryRaw<{ referrer: string; views: number }[]>`
      SELECT COALESCE(referrer, 'direct') AS referrer, COUNT(*)::int AS views
      FROM "cinemood"."PageView" WHERE "createdAt" > ${since30}
      GROUP BY referrer ORDER BY views DESC LIMIT 6`,
    prisma.$queryRaw<{ total: number; last7: number; visitors7: number; guests: number; members: number }[]>`
      SELECT COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE "createdAt" > ${since7})::int AS last7,
             COUNT(DISTINCT visitor) FILTER (WHERE "createdAt" > ${since7})::int AS visitors7,
             COUNT(*) FILTER (WHERE guest)::int AS guests,
             COUNT(*) FILTER (WHERE NOT guest)::int AS members
      FROM "cinemood"."PageView"`
  ]);

  return {
    daily,
    topPaths,
    topTitles,
    devices,
    refs,
    total: totals[0]?.total ?? 0,
    last7: totals[0]?.last7 ?? 0,
    visitors7: totals[0]?.visitors7 ?? 0,
    guests: totals[0]?.guests ?? 0,
    members: totals[0]?.members ?? 0
  };
}
