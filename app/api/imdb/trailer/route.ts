import { NextResponse } from 'next/server';
import { clientIp, LIMITS, rateLimit } from '@/lib/rate-limit';
import { fetchTitleVideos, searchTitles, tmdbConfigured, type MediaType, type TmdbVideo } from '@/lib/tmdb';

export const dynamic = 'force-dynamic';

type YoutubeItem = {
  id?: { videoId?: string };
  snippet?: {
    title?: string;
    channelTitle?: string;
    publishedAt?: string;
    thumbnails?: { high?: { url?: string }; medium?: { url?: string }; default?: { url?: string } };
  };
};
type YoutubeResponse = {
  items?: YoutubeItem[];
  error?: { message?: string; errors?: { reason?: string }[] };
};
type TrailerResult = {
  videoId: string;
  title: string;
  channelTitle: string;
  thumbnail: string | null;
  publishedAt: string | null;
  watchUrl: string;
  likelyOfficial: boolean;
  language: 'en' | 'hi' | 'other';
};

function normalizeTitle(value: string) {
  return value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();
}

function isLikelyOfficial(title: string, channel: string) {
  return /\bofficial\b/i.test(`${title} ${channel}`);
}

async function findTmdbTrailers(title: string, year: number, mediaType: MediaType, requestedTmdbId: number | null): Promise<TrailerResult[]> {
  if (!tmdbConfigured()) return [];
  let tmdbId = requestedTmdbId;
  if (!tmdbId) {
    const results = (await searchTitles(title)).results;
    const wanted = normalizeTitle(title);
    const match = results
      .filter((item) => item.media_type === mediaType)
      .filter((item) => normalizeTitle(item.title ?? item.name ?? '') === wanted)
      .filter((item) => {
        const resultYear = Number((item.release_date ?? item.first_air_date ?? '').slice(0, 4)) || 0;
        return !year || !resultYear || Math.abs(resultYear - year) <= 1;
      })
      .sort((a, b) => {
        const yearOf = (value: typeof a) => Number((value.release_date ?? value.first_air_date ?? '').slice(0, 4)) || 0;
        return Number(yearOf(b) === year) - Number(yearOf(a) === year);
      })[0];
    tmdbId = match?.id ?? null;
  }
  if (!tmdbId) return [];

  const isYoutubeVideo = (video: TmdbVideo) =>
    video.site === 'YouTube' && /^[A-Za-z0-9_-]{11}$/.test(video.key);
  const isTrailerLike = (video: TmdbVideo) => video.type === 'Trailer' || video.type === 'Teaser';
  const [englishVideos, hindiVideos] = await Promise.all([
    fetchTitleVideos(tmdbId, mediaType, 'en-US'),
    fetchTitleVideos(tmdbId, mediaType, 'hi-IN')
  ]);
  const videos = [...new Map([...englishVideos, ...hindiVideos].filter(isYoutubeVideo).map((video) => [video.key, video])).values()];
  // Trailer/Teaser pehli pasand — lekin premiere/special titles par kabhi ye na mile,
  // tab Featurette/Clip jaisi koi bhi YouTube video chalegi (empty modal se to behtar).
  const trailerLike = videos.filter(isTrailerLike);
  const pool = trailerLike.length ? trailerLike : videos;
  return pool
    .sort((a, b) =>
      Number(b.official) - Number(a.official) ||
      Number(b.type === 'Trailer') - Number(a.type === 'Trailer') ||
      Number(b.iso_639_1 === 'en') - Number(a.iso_639_1 === 'en')
    )
    .slice(0, 16)
    .map((video) => ({
      videoId: video.key,
      title: video.name || `${title} ${video.type.toLowerCase()}`,
      channelTitle: video.official ? 'Official trailer listing · TMDB' : 'TMDB video listing',
      thumbnail: `https://img.youtube.com/vi/${video.key}/hqdefault.jpg`,
      publishedAt: video.published_at ?? null,
      watchUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(video.key)}`,
      likelyOfficial: video.official,
      language: video.iso_639_1 === 'hi' ? 'hi' as const : video.iso_639_1 === 'en' ? 'en' as const : 'other' as const
    }));
}

async function searchYouTube(key: string, query: string, language: 'en' | 'hi') {
  const params = new URLSearchParams({
    part: 'snippet', type: 'video', maxResults: '8', q: query,
    videoEmbeddable: 'true', safeSearch: 'moderate', relevanceLanguage: language,
    regionCode: language === 'hi' ? 'IN' : 'US', key
  });
  const response = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`, {
    signal: AbortSignal.timeout(4000), next: { revalidate: 1800 },
    headers: { accept: 'application/json' }
  });
  const data = await response.json().catch(() => ({})) as YoutubeResponse;
  return { response, data };
}

function searchError(response: Response, data: YoutubeResponse) {
  const reason = data.error?.errors?.[0]?.reason;
  if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') {
    return NextResponse.json({ results: [], configured: true, code: 'quota_exceeded' }, { status: 429 });
  }
  if (reason === 'keyInvalid' || reason === 'accessNotConfigured' || response.status === 403) {
    return NextResponse.json({ results: [], configured: true, code: 'api_unavailable' }, { status: 503 });
  }
  return NextResponse.json({ results: [], configured: true, code: 'upstream_error' }, { status: 502 });
}

function parseResults(items: YoutubeItem[], language: 'en' | 'hi'): TrailerResult[] {
  return items.flatMap((item) => {
    const videoId = item.id?.videoId;
    if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return [];
    const title = item.snippet?.title ?? 'YouTube trailer';
    const channelTitle = item.snippet?.channelTitle ?? 'YouTube channel';
    return [{
      videoId,
      title,
      channelTitle,
      thumbnail: item.snippet?.thumbnails?.high?.url ?? item.snippet?.thumbnails?.medium?.url ?? item.snippet?.thumbnails?.default?.url ?? null,
      publishedAt: item.snippet?.publishedAt ?? null,
      watchUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
      likelyOfficial: isLikelyOfficial(title, channelTitle),
      language
    }];
  });
}

/* ── Keyless YouTube search ────────────────────────────────────────────
 * YOUTUBE_API_KEY optional hai (aur zaroori nahi): bina key ke bhi YouTube
 * ka results page server-side fetch karke uska `ytInitialData` JSON parse
 * hota hai. Best-effort hai — YouTube markup badle to empty array, aur
 * upar wala flow waise bhi 503 + manual YouTube link deta hai.
 */

type ScrapedVideo = { videoId: string; title: string; channel: string };

const YOUTUBE_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

/** `var ytInitialData = {...};` ka balanced-brace JSON extraction (strings safe). */
function extractYtInitialData(html: string): unknown | null {
  let from = 0;
  for (let hit = 0; hit < 5; hit += 1) {
    const marker = html.indexOf('ytInitialData', from);
    if (marker < 0) return null;
    from = marker + 1;
    const eq = html.indexOf('=', marker);
    if (eq < 0 || eq - marker > 40) continue;
    let start = eq + 1;
    while (start < html.length && /\s/.test(html[start])) start += 1;
    if (html[start] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < html.length; i += 1) {
      const char = html[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') { inString = true; continue; }
      if (char === '{') depth += 1;
      else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          try { return JSON.parse(html.slice(start, i + 1)); } catch { return null; }
        }
      }
    }
  }
  return null;
}

function runsText(value: unknown): string {
  const wrap = value as { runs?: { text?: unknown }[] } | undefined;
  if (!Array.isArray(wrap?.runs)) return '';
  return wrap.runs.map((run) => (typeof run.text === 'string' ? run.text : '')).join(' ').trim();
}

/** ytInitialData ke videoRenderer nodes nikalta hai — sirf validated videoIds. */
function collectScrapedVideos(node: unknown, out: Map<string, ScrapedVideo>, limit = 12): void {
  if (!node || typeof node !== 'object' || out.size >= limit) return;
  if (Array.isArray(node)) {
    for (const child of node) collectScrapedVideos(child, out, limit);
    return;
  }
  const record = node as Record<string, unknown>;
  const renderer = (record.videoRenderer ?? record.videoWithContextRenderer) as Record<string, unknown> | undefined;
  if (renderer && typeof renderer === 'object') {
    const videoId = typeof renderer.videoId === 'string' ? renderer.videoId : '';
    if (/^[A-Za-z0-9_-]{11}$/.test(videoId) && !out.has(videoId)) {
      const title = runsText(renderer.title);
      const channel =
        runsText(renderer.ownerText) ||
        runsText(renderer.longBylineText) ||
        runsText(renderer.shortBylineText) ||
        'YouTube';
      out.set(videoId, { videoId, title: title || 'YouTube trailer', channel });
    }
  }
  for (const value of Object.values(record)) collectScrapedVideos(value, out, limit);
}

async function searchYouTubePage(query: string, language: 'en' | 'hi'): Promise<TrailerResult[]> {
  try {
    const params = new URLSearchParams({
      search_query: query,
      hl: language === 'hi' ? 'hi' : 'en',
      gl: language === 'hi' ? 'IN' : 'US'
    });
    const response = await fetch(`https://www.youtube.com/results?${params.toString()}`, {
      headers: {
        'user-agent': YOUTUBE_BROWSER_UA,
        'accept-language': language === 'hi' ? 'hi-IN,hi;q=0.9,en;q=0.8' : 'en-US,en;q=0.9',
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      },
      signal: AbortSignal.timeout(7000),
      next: { revalidate: 1800 }
    });
    if (!response.ok) return [];
    const data = extractYtInitialData(await response.text());
    if (!data) return [];
    const found = new Map<string, ScrapedVideo>();
    collectScrapedVideos(data, found);
    return [...found.values()].map((item) => ({
      videoId: item.videoId,
      title: item.title,
      channelTitle: item.channel,
      thumbnail: `https://img.youtube.com/vi/${item.videoId}/hqdefault.jpg`,
      publishedAt: null,
      watchUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(item.videoId)}`,
      likelyOfficial: isLikelyOfficial(item.title, item.channel),
      language
    }));
  } catch {
    return [];
  }
}

type YoutubeSearchOutcome = {
  items: TrailerResult[];
  rejected: number;
  upstream: { response: Response; data: YoutubeResponse }[];
};

async function runYoutubeSearch(key: string | undefined, queryBase: string): Promise<YoutubeSearchOutcome> {
  if (key) {
    const [english, hindi] = await Promise.allSettled([
      searchYouTube(key, `${queryBase} English`, 'en'),
      searchYouTube(key, `${queryBase} Hindi`, 'hi')
    ]);
    let items: TrailerResult[] = [];
    let rejected = 0;
    const upstream: { response: Response; data: YoutubeResponse }[] = [];
    for (const [result, language] of [[english, 'en'], [hindi, 'hi']] as const) {
      if (result.status === 'rejected') {
        rejected += 1;
        continue;
      }
      if (!result.value.response.ok) {
        upstream.push({ response: result.value.response, data: result.value.data });
        continue;
      }
      items = [...items, ...parseResults(result.value.data.items ?? [], language)];
    }
    return { items, rejected, upstream };
  }
  const [english, hindi] = await Promise.all([
    searchYouTubePage(`${queryBase} English`, 'en'),
    searchYouTubePage(`${queryBase} Hindi`, 'hi')
  ]);
  return { items: [...english, ...hindi], rejected: 0, upstream: [] };
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const title = (url.searchParams.get('title') || '').trim().slice(0, 100);
  const yearValue = (url.searchParams.get('year') || '').trim();
  const year = /^\d{4}$/.test(yearValue) ? Number(yearValue) : 0;
  const mediaType: MediaType = url.searchParams.get('mediaType') === 'tv' ? 'tv' : 'movie';
  const tmdbIdValue = (url.searchParams.get('tmdbId') || '').trim();
  const parsedTmdbId = /^\d+$/.test(tmdbIdValue) ? Number(tmdbIdValue) : 0;
  const tmdbId = Number.isSafeInteger(parsedTmdbId) && parsedTmdbId > 0 ? parsedTmdbId : null;
  if (title.length < 2) return NextResponse.json({ results: [], code: 'invalid_title' }, { status: 400 });

  const gate = await rateLimit(`imdb-trailer:${clientIp(req)}`, LIMITS.search.limit, LIMITS.search.windowMs);
  if (!gate.ok) return NextResponse.json({ results: [], limited: true, code: 'rate_limited' }, { status: 429 });

  try {
    const key = process.env.YOUTUBE_API_KEY?.trim();
    const queryBase = [title, year || '', 'official trailer'].filter(Boolean).join(' ');

    // TMDB videos aur YouTube search parallel chalte hain — click par latency kam.
    const [tmdbResults, youtube] = await Promise.all([
      findTmdbTrailers(title, year, mediaType, tmdbId).catch(() => [] as TrailerResult[]),
      runYoutubeSearch(key, queryBase)
    ]);
    const youtubeResults = youtube.items;
    const upstreamErrors = youtube.upstream;
    const rejectedSearches = youtube.rejected;

    const byVideoId = new Map<string, TrailerResult>();
    for (const item of [...tmdbResults, ...youtubeResults]) {
      const existing = byVideoId.get(item.videoId);
      if (!existing || (existing.language === 'other' && item.language !== 'other') || (!existing.likelyOfficial && item.likelyOfficial)) {
        byVideoId.set(item.videoId, item);
      }
    }
    const combined = [...byVideoId.values()]
      .sort((a, b) => Number(b.likelyOfficial) - Number(a.likelyOfficial));
    // English/Hindi pehle; inka na milne par 'other'-language videos bhi dikhao
    // (null-iso TMDB clips warna drop ho jaate the aur modal khaali rehta tha).
    const preferred = combined.filter((item) => item.language === 'en' || item.language === 'hi');
    const pool = preferred.length ? preferred : combined;
    const results = (['en', 'hi'] as const).flatMap((language) => pool.filter((item) => item.language === language).slice(0, 10))
      .concat(pool.filter((item) => item.language === 'other').slice(0, 8));

    if (!results.length && upstreamErrors.length) return searchError(upstreamErrors[0].response, upstreamErrors[0].data);
    if (!results.length && rejectedSearches === 2) {
      return NextResponse.json({ results: [], configured: true, code: 'upstream_error' }, { status: 502 });
    }
    if (!results.length && !tmdbResults.length && !youtubeResults.length) {
      return NextResponse.json({ results: [], configured: false, code: 'no_trailer_source' }, { status: 503 });
    }
    const source = tmdbResults.length && youtubeResults.length ? 'mixed' : tmdbResults.length ? 'tmdb' : 'youtube';
    return NextResponse.json({ results, configured: Boolean(key) || tmdbResults.length > 0 || youtubeResults.length > 0, source }, {
      headers: { 'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=3600' }
    });
  } catch {
    return NextResponse.json({ results: [], configured: true, code: 'upstream_error' }, { status: 502 });
  }
}
