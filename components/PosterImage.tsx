'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { resolveMediaSrc, type MediaSize } from '@/lib/media';

type PosterImageProps = {
  src?: string | null;
  secondarySrc?: string | null;
  title: string;
  year?: number | null;
  mediaType?: 'movie' | 'tv';
  imdbId?: string | null;
  fallbackSource?: 'imdbio' | 'tmdb';
  alt?: string;
  className?: string;
  width?: number;
  height?: number;
  loading?: 'eager' | 'lazy';
  style?: CSSProperties;
};

const PLACEHOLDER = '/posters/placeholder.svg';

/**
 * Thumbnail resolution chain (har step ek hi baar):
 *   1. `src` — DB ka saved poster (TMDB relay / local seed / IMDb cover)
 *   2. `secondarySrc` — movie page par IMDb cover (agar DB poster fail ho)
 *   3. `/api/imdb/poster` — IMDbio → fallback TMDB ka best match
 *  Teeno fail hone par hi "thumbnail unavailable" tile aata hai.
 */
export default function PosterImage({
  src,
  secondarySrc,
  title,
  year,
  mediaType = 'movie',
  imdbId,
  fallbackSource = 'imdbio',
  alt = `${title} poster`,
  className,
  width = 500,
  height = 750,
  loading = 'lazy',
  style
}: PosterImageProps) {
  // Raw TMDB paths ("/abc.jpg") ko relay par bhejo — warna browser site root
  // par 404 karega aur fallback chain ke baad "thumbnail unavailable" aayega.
  const size: MediaSize = width <= 342 ? 'w342' : width <= 500 ? 'w500' : width <= 780 ? 'w780' : 'w1280';
  const initial = resolveMediaSrc(src, size);
  const secondary = resolveMediaSrc(secondarySrc, size);
  const [imageUrl, setImageUrl] = useState(initial === PLACEHOLDER ? '' : initial);
  const [failed, setFailed] = useState(false);
  const [resolving, setResolving] = useState(false);
  // 0 = kuch nahi, 1 = secondary, 2 = api lookup ho chuka
  const step = useRef(0);

  const swapTo = useCallback((next: string | null | undefined) => {
    const value = (next ?? '').trim();
    if (!value || value === PLACEHOLDER) return false;
    setImageUrl(value);
    return true;
  }, []);

  const findFallbackPoster = useCallback(async () => {
    // step 1: alternate stored poster
    if (step.current < 1 && secondary && secondary !== imageUrl) {
      step.current = 1;
      if (swapTo(secondary)) return;
    }

    // step 2: server-side lookup
    if (step.current < 2 && (title.trim().length >= 2 || imdbId)) {
      step.current = 2;
      setResolving(true);
      try {
        const params = new URLSearchParams({ title, mediaType, source: fallbackSource });
        if (year) params.set('year', String(year));
        if (imdbId) params.set('imdbId', imdbId);
        const response = await fetch(`/api/imdb/poster?${params.toString()}`, {
          headers: { accept: 'application/json' }
        });
        const data: { coverUrl?: unknown } = response.ok ? await response.json() : {};
        const coverUrl = typeof data.coverUrl === 'string' ? data.coverUrl.trim() : '';
        if (coverUrl && coverUrl !== imageUrl) {
          setImageUrl(coverUrl);
          setResolving(false);
          return;
        }
      } catch {
        // Best-effort only; the page must stay usable.
      }
      setResolving(false);
    }

    setFailed(true);
  }, [fallbackSource, imageUrl, imdbId, mediaType, secondary, swapTo, title, year]);

  // Poster missing ya placeholder ho to turant chain chalao.
  useEffect(() => {
    if (!failed && !imageUrl) void findFallbackPoster();
  }, [failed, findFallbackPoster, imageUrl]);

  if (failed) {
    return (
      <div
        className={`poster-image-unavailable${className ? ` ${className}` : ''}`}
        role="img"
        aria-label={`${title}: thumbnail unavailable`}
        style={style}
      >
        <span className="poster-image-unavailable-icon" aria-hidden="true">▧</span>
        <span>{mediaType === 'tv' ? 'Series thumbnail unavailable' : 'Movie thumbnail unavailable'}</span>
      </div>
    );
  }

  if (resolving && !imageUrl) {
    return (
      <div className="poster-image-unavailable poster-image-loading" role="status" aria-label={`Finding a thumbnail for ${title}`} style={style}>
        Finding thumbnail…
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={imageUrl || PLACEHOLDER}
      alt={alt}
      className={className}
      loading={loading}
      decoding="async"
      fetchPriority={loading === 'eager' ? 'high' : 'auto'}
      width={width}
      height={height}
      style={style}
      onError={() => {
        // current image fail → agla step chain mein
        const hadSecondary = step.current >= 1;
        const hadApi = step.current >= 2;
        if (!hadSecondary && !hadApi) {
          void findFallbackPoster();
          return;
        }
        if (!hadApi) {
          void findFallbackPoster();
          return;
        }
        setFailed(true);
        setResolving(false);
      }}
    />
  );
}
