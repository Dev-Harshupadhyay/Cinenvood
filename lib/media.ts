/**
 * Poster/backdrop URL normalisation.
 *
 * DB mein media URLs do tarah ke raw form mein aa sakti hain:
 *   1. Bare TMDB image path: "/fayItKZb....jpg"
 *      → browser ise site root par request karta hai → 404 → "thumbnail unavailable".
 *   2. Full TMDB URL: "https://image.tmdb.org/t/p/w500/..." (legacy rows) — chalta hai,
 *      isliye use as-is chhodte hain (sirf raw paths relay par bhejte hain).
 *
 * Local seed assets ("/posters/...", "/backdrops/...") aur pehle se ban chuke
 * relay values ("/api/img?p=...") ko unchanged rehne dete hain — function
 * idempotent hai, ise kahin bhi do baar lagaana safe hai.
 */

/** Root-level image file = TMDB ka apna path (subdirectory wale local assets nahi). */
export const TMDB_BARE_IMAGE = /^\/[A-Za-z0-9._-]+\.(?:jpe?g|png|webp)$/i;

export type MediaSize = 'w342' | 'w500' | 'w780' | 'w1280' | 'original';

/**
 * Media src ko render-ready form mein laata hai.
 * Bare TMDB paths ko ISP-safe `/api/img` relay par bhejta hai; baaki sab as-is.
 */
export function resolveMediaSrc(src: string | null | undefined, size: MediaSize = 'w500'): string {
  if (!src) return '';
  const value = src.trim();
  if (!value) return '';
  if (TMDB_BARE_IMAGE.test(value)) {
    return `/api/img?p=${encodeURIComponent(`${size}/${value.slice(1)}`)}`;
  }
  return value;
}
