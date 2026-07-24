import type { APIRoute } from 'astro';

// Generated so the sitemap URL always matches the deployed origin (PUBLIC_URL).
export const GET: APIRoute = ({ site }) => {
  const origin = site?.origin ?? 'https://heirloom-app.com';
  return new Response(
    ['User-agent: *', 'Allow: /', '', `Sitemap: ${origin}/sitemap-index.xml`, ''].join('\n'),
    { headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
  );
};
