import 'server-only';

import { prisma } from '@/lib/prisma';
import { collectFeeds, fetchTitle, slugify, tmdbConfigured, type FeedKind } from '@/lib/tmdb';

/**
 * TMDB auto-sync.
 *
 * Home page aur admin ke "Sync now" button dono yahi engine use karte hain.
 * Ek sync = TMDB ke global feeds se top titles uthao → jo DB mein pehle se hain
 * unhe chhod do → baaki ko `fetchTitle` se poora record bana ke `PUBLISHED`
 * ke roop mein daal do. Naye rows ka `createdAt` abhi ka hota hai, isliye home
 * ka "Recently added" rail turant badal jaata hai.
 */

export type SyncKind = 'trending' | 'now_playing' | 'upcoming' | 'on_the_air' | 'popular_tv';

export const SYNC_PRESETS: Record<string, { kinds: SyncKind[]; limit: number; pages: number }> = {
  daily: { kinds: ['trending', 'now_playing', 'on_the_air'], limit: 14, pages: 1 },
  movies: { kinds: ['now_playing', 'upcoming', 'trending'], limit: 14, pages: 1 },
  series: { kinds: ['on_the_air', 'popular_tv'], limit: 12, pages: 1 },
  discover: { kinds: ['trending', 'now_playing', 'upcoming', 'on_the_air', 'popular_tv'], limit: 24, pages: 2 }
};

export type SyncSummary = {
  ok: boolean;
  configured: boolean;
  added: number;
  skipped: number;
  failed: number;
  checked: number;
  addedTitles: { title: string; year: number; mediaType: string; slug: string }[];
  message?: string;
  startedAt: string;
  tookMs: number;
};

const MIN_YEAR = 1940;
const MAX_FUTURE_YEARS = 3;

function uniqueSlug(base: string, tmdbId: number) {
  return `${base || `title-${tmdbId}`}`.slice(0, 80);
}

async function resolveSlug(base: string, tmdbId: number) {
  const candidate = uniqueSlug(base, tmdbId);
  const clash = await prisma.title.findUnique({ where: { slug: candidate }, select: { tmdbId: true } });
  if (!clash || clash.tmdbId === tmdbId) return candidate;
  return uniqueSlug(`${candidate}-${tmdbId}`, tmdbId);
}

async function importOne(item: { id: number; media_type: 'movie' | 'tv' }) {
  const details = await fetchTitle(item.id, item.media_type);
  if (!details) return { status: 'failed' as const };

  const currentYear = new Date().getFullYear();
  if (!details.title || !details.poster || details.year < MIN_YEAR || details.year > currentYear + MAX_FUTURE_YEARS) {
    return { status: 'skipped' as const };
  }

  const existing = await prisma.title.findUnique({ where: { tmdbId: details.tmdbId }, select: { id: true } });
  if (existing) {
    // Keep the row, refresh metadata only — never touch poster/backdrop/full record user might have edited.
    return { status: 'skipped' as const };
  }

  const slug = await resolveSlug(slugify(`${details.title}-${details.year}`), details.tmdbId);
  const created = await prisma.title.create({
    data: {
      tmdbId: details.tmdbId,
      mediaType: details.mediaType,
      slug,
      title: details.title,
      year: details.year,
      runtime: details.runtime,
      overview: details.overview,
      poster: details.poster,
      backdrop: details.backdrop || details.poster,
      genres: JSON.stringify(details.genres),
      director: details.director,
      cast: JSON.stringify(details.cast),
      imdbRating: details.imdbRating,
      tmdbScore: details.imdbRating,
      status: 'PUBLISHED'
    },
    select: { title: true, year: true, mediaType: true, slug: true }
  });
  return { status: 'added' as const, title: created };
}

export async function syncFromTmdb(input: { kinds: SyncKind[]; limit: number; pages?: number }): Promise<SyncSummary> {
  const startedAt = new Date();
  const started = Date.now();
  const limit = Math.max(1, Math.min(40, Math.round(input.limit)));

  if (!tmdbConfigured()) {
    return {
      ok: false,
      configured: false,
      added: 0,
      skipped: 0,
      failed: 0,
      checked: 0,
      addedTitles: [],
      message: 'TMDB_API_KEY missing — sync cannot run.',
      startedAt: startedAt.toISOString(),
      tookMs: Date.now() - started
    };
  }

  let candidates: Awaited<ReturnType<typeof collectFeeds>> = [];
  try {
    candidates = await collectFeeds(input.kinds, input.pages ?? 1);
  } catch (error) {
    return {
      ok: false,
      configured: true,
      added: 0,
      skipped: 0,
      failed: 0,
      checked: 0,
      addedTitles: [],
      message: error instanceof Error ? `TMDB feed failed: ${error.message}` : 'TMDB feed failed.',
      startedAt: startedAt.toISOString(),
      tookMs: Date.now() - started
    };
  }

  let added = 0;
  let skipped = 0;
  let failed = 0;
  const addedTitles: SyncSummary['addedTitles'] = [];

  for (const item of candidates.slice(0, limit)) {
    try {
      const result = await importOne({ id: item.id, media_type: item.media_type });
      if (result.status === 'added') {
        added += 1;
        addedTitles.push(result.title);
      } else if (result.status === 'skipped') {
        skipped += 1;
      } else {
        failed += 1;
      }
    } catch (error) {
      failed += 1;
      console.warn('[tmdb-sync] import failed:', error instanceof Error ? error.message : 'unknown');
    }
  }

  const summary: SyncSummary = {
    ok: true,
    configured: true,
    added,
    skipped,
    failed,
    checked: Math.min(candidates.length, limit),
    addedTitles,
    startedAt: startedAt.toISOString(),
    tookMs: Date.now() - started
  };

  // Best-effort audit trail; never fail the sync because logging failed.
  await prisma.adminLog
    .create({
      data: {
        actor: 'system:tmdb-sync',
        action: 'title.sync',
        target: input.kinds.join('+').slice(0, 60),
        meta: JSON.stringify({ added, skipped, failed, kinds: input.kinds, limit }).slice(0, 400)
      }
    })
    .catch(() => null);

  return summary;
}
