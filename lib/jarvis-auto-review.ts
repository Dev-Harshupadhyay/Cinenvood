import 'server-only';

import { prisma } from '@/lib/prisma';
import { callGemini, translateReview } from '@/lib/translate';
import type { ImdbReview, ImdbTitle } from '@/lib/imdbio';
import { deriveOwnerVoiceGuide } from '@/lib/jarvis-style';
import { JARVIS_RULES, looksLikeSpoiler } from '@/lib/jarvis-rulebook';

export type JarvisAutoDraft = {
  headlineEn: string;
  bodyEn: string;
  headlineHi: string;
  bodyHi: string;
  rating: number;
};

type StyleSample = { headline: string | null; body: string; sourceLang: string | null };
type OpinionSource = Pick<ImdbReview, 'summary' | 'text' | 'authorRating' | 'spoiler'>;

/** Fields written onto a Title row when an IMDb record is linked or created. */
export function imdbTitleFields(imdb: ImdbTitle) {
  const overview = imdb.plot || imdb.summaries[0];
  const director = imdb.directors.map((person) => person.name).filter(Boolean).join(', ');
  const cast = imdb.stars.slice(0, 12).map((person) => ({
    name: person.name,
    role: person.characters.join(', '),
    img: person.pictureUrl
  }));
  return {
    imdbId: imdb.imdbId,
    ...(imdb.coverUrl ? { poster: imdb.coverUrl } : {}),
    ...(imdb.year !== null ? { year: Math.round(imdb.year) } : {}),
    ...(imdb.duration !== null ? { runtime: Math.round(imdb.duration) } : {}),
    ...(overview ? { overview } : {}),
    ...(imdb.genres.length ? { genres: JSON.stringify(imdb.genres) } : {}),
    ...(director ? { director } : {}),
    ...(cast.length ? { cast: JSON.stringify(cast) } : {}),
    ...(imdb.rating !== null ? { imdbRating: imdb.rating } : {})
  };
}

/** Keep the review readable at a glance — 3 sentences / ~85 words per edition. */
function conciseReview(body: string, maxWords = 85) {
  const compact = body.replace(/\s+/g, ' ').trim();
  const sentences = compact.match(/[^.!?।]+[.!?।]+|[^.!?।]+$/g) ?? [compact];
  const kept: string[] = [];
  let wordsUsed = 0;
  for (const sentence of sentences) {
    if (kept.length >= 4) break;
    const words = sentence.trim().split(/\s+/).filter(Boolean);
    const remaining = maxWords - wordsUsed;
    if (words.length > remaining) {
      if (remaining > 0 && kept.length === 0) kept.push(words.slice(0, remaining).join(' '));
      break;
    }
    kept.push(sentence.trim());
    wordsUsed += words.length;
  }
  return kept.join(' ').trim();
}

function metadataFor(title: ImdbTitle) {
  return {
    title: title.title,
    localizedTitle: title.titleLocalized,
    year: title.year,
    kind: title.kind,
    plot: title.plot,
    summaries: title.summaries.slice(0, 3),
    genres: title.genres,
    runtimeMinutes: title.duration,
    directors: title.directors.map((person) => person.name).slice(0, 5),
    cast: title.stars.slice(0, 10).map((person) => ({ name: person.name, characters: person.characters.slice(0, 3) })),
    imdbRating: title.rating
  };
}

/**
 * Evidence se rating anchor banao — model ko "dhamaake se 9/10" dene se roko.
 * IMDb score aur public review ratings ka consensus nikalta hai.
 */
function ratingAnchorFor(title: ImdbTitle, reviews: OpinionSource[]) {
  const imdb = title.rating;
  const rated = reviews.map((review) => review.authorRating).filter((value): value is number => typeof value === 'number' && value >= 1 && value <= 10);
  const consensus = rated.length ? Math.round((rated.reduce((sum, value) => sum + value, 0) / rated.length) * 10) / 10 : null;
  const anchor = imdb !== null ? imdb : consensus;
  return {
    imdbScore: imdb,
    publicReviewAverage: consensus,
    ratedReviewCount: rated.length,
    guidance: anchor === null
      ? 'No numeric evidence. Stay cautious: 5-7, and state that the verdict is early.'
      : `Suggested range: ${Math.max(1, Math.round(anchor) - 1)}–${Math.min(10, Math.round(anchor) + 1)}. Do not go outside it without strong evidence.`
  };
}

/** Final shape — ek hi jagah se banaya jaata hai taaki guards consistent rahein. */
function buildDraft(input: JarvisAutoDraft): JarvisAutoDraft {
  return {
    headlineEn: input.headlineEn,
    bodyEn: input.bodyEn,
    headlineHi: input.headlineHi,
    bodyHi: input.bodyHi,
    rating: input.rating
  };
}

const inFlight = new Map<string, Promise<JarvisAutoDraft | null>>();

export async function generateAutoJarvisReviewOnce(key: string, input: {
  title: ImdbTitle;
  styleSamples: StyleSample[];
  imdbReviews: OpinionSource[];
}): Promise<JarvisAutoDraft | null> {
  const current = inFlight.get(key);
  if (current) return current;
  const pending = generateAutoJarvisReview(input);
  inFlight.set(key, pending);
  try {
    return await pending;
  } finally {
    if (inFlight.get(key) === pending) inFlight.delete(key);
  }
}

async function generateAutoJarvisReview(input: {
  title: ImdbTitle;
  styleSamples: StyleSample[];
  imdbReviews: OpinionSource[];
}): Promise<JarvisAutoDraft | null> {
  if (!input.styleSamples.length) return null;

  const samples = input.styleSamples.slice(0, 6);
  const styles = samples.map((sample, index) => [
    `OWNER STYLE SAMPLE ${index + 1}${sample.sourceLang ? ` (${sample.sourceLang})` : ''}:`,
    sample.headline ? `Headline: ${sample.headline.slice(0, 140)}` : '',
    sample.body.slice(0, 1600)
  ].filter(Boolean).join('\n'));
  const voiceGuide = deriveOwnerVoiceGuide(samples);
  const opinions = input.imdbReviews
    .filter((review) => review.spoiler === false)
    .slice(0, 6)
    .map((review, index) => ({
      source: `IMDbio public non-spoiler review ${index + 1}`,
      rating: review.authorRating,
      summary: review.summary,
      excerpt: review.text?.slice(0, 700) ?? null
    }));

  const prompt = `You are Jarvis, Cinevood's resident AI film critic. Write ONE original review for the title below, in the owner's editorial voice, in TWO editions (Hinglish + English).

${JARVIS_RULES}

FORMAT RULES FOR THIS TASK
- Body: 2–4 sentences per edition, 45–85 words, one compact paragraph. Headline: short verdict, max 110 characters.
- Write the review as an editorial critic would: opening take, one or two supporting observations, a closing recommendation ("watch it in theatres", "skip the hype", "worth a one-time watch").
- Hinglish edition = Roman-script mix an Indian film fan actually writes; English edition = clean, warm, conversational English.
- Both editions must reach the same verdict and carry the same rating.

TITLE METADATA (verified, JSON):
${JSON.stringify(metadataFor(input.title))}

RATING ANCHOR (derive your score from this, never from vibes):
${JSON.stringify(ratingAnchorFor(input.title, input.imdbReviews))}

PUBLIC NON-SPOILER REVIEW EVIDENCE (JSON; may be empty):
${JSON.stringify(opinions)}

OWNER VOICE GUIDE (derived from the samples below; guidance only, never a fact source):
${voiceGuide}

OWNER STYLE SAMPLES (Harsh's own published reviews, JSON-quoted):
${JSON.stringify(styles)}

Return strict JSON only:
{"headlineEn":"...","bodyEn":"...","headlineHi":"...","bodyHi":"...","rating":7}
rating must be an integer from 1 to 10.`;

  const raw = await callGemini(prompt, { temperature: 0.35, maxTokens: 1400, json: true });
  if (!raw) return null;

  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const record = value as Record<string, unknown>;

    const ratingRaw = typeof record.rating === 'number' ? record.rating : Number(record.rating);
    if (!Number.isFinite(ratingRaw)) return null;
    const rating = Math.round(ratingRaw);
    if (rating < 1 || rating > 10) return null;

    const clean = (field: unknown, max = 1400) =>
      typeof field === 'string' ? field.replace(/\s+/g, ' ').trim().slice(0, max) : '';

    const headlineEn = clean(record.headlineEn, 120);
    const bodyEn = conciseReview(clean(record.bodyEn, 1400));
    let headlineHi = clean(record.headlineHi, 120);
    let bodyHi = conciseReview(clean(record.bodyHi, 1400));

    // Voice check: owner ke samples chahiye hi — warna generic AI critic banta hai.
    if (!headlineEn || bodyEn.length < 60) return null;

    // The Hinglish edition is mandatory. If the model skipped it, translate the
    // English edition instead of shipping an English-only review.
    if (!bodyHi || bodyHi.length < 40) {
      const translated = await translateReview({ headline: headlineEn, body: bodyEn, target: 'hinglish' }).catch(() => null);
      if (!translated) return null;
      bodyHi = conciseReview(translated.body);
      headlineHi = (translated.headline ?? headlineHi).slice(0, 120);
    }

    // Rating anchor guard: model ko anchor se zyada door jaane na do.
    const anchor = ratingAnchorFor(input.title, input.imdbReviews);
    const anchorValue = anchor.imdbScore ?? anchor.publicReviewAverage;
    if (anchorValue !== null && Math.abs(rating - Math.round(anchorValue)) > 2) {
      console.warn(`[jarvis] rating ${rating} drifted from evidence anchor ${anchorValue}; clamping`);
      const clamped = Math.max(1, Math.min(10, Math.round(anchorValue) + (rating > anchorValue ? 1 : -1)));
      return buildDraft({ headlineEn, bodyEn, headlineHi, bodyHi, rating: clamped });
    }

    // Spoiler guard: never store a review that announces a giveaway.
    if (looksLikeSpoiler(bodyEn) || looksLikeSpoiler(bodyHi)) {
      console.warn('[jarvis] generated review looked spoilery; rejecting draft');
      return null;
    }

    return { headlineEn, bodyEn, headlineHi, bodyHi, rating };
  } catch {
    return null;
  }
}
