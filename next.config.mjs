/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'image.tmdb.org' },
      { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
      { protocol: 'https', hostname: 'm.media-amazon.com' }
    ]
  },
  experimental: { serverActions: { bodySizeLimit: '2mb' } },
  async headers() {
    return [
      // Long-lived immutable caching for static art (posters, icons, fonts).
      {
        source: '/_next/static/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }]
      },
      {
        source: '/posters/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=2592000, stale-while-revalidate=86400' }]
      },
      {
        source: '/backdrops/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=2592000, stale-while-revalidate=86400' }]
      },
      // The TMDB relay already sets its own cache headers; keep API responses private by default.
      {
        source: '/api/:path*',
        headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }]
      }
    ];
  }
};
export default nextConfig;
