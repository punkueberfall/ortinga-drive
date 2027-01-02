/**
 * Prefixes root-relative static asset paths (such as `/vehicles/*.webp`) with Vite's
 * `BASE_URL` so deployments under a sub-path (e.g. GitHub Pages `/ortinga-drive/`)
 * resolve static assets cleanly while root (`/`) deployments remain unchanged.
 */
export function withBaseUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  if (!url.startsWith('/')) return url;
  const base = import.meta.env.BASE_URL || '/';
  if (base === '/') return url;
  const normalizedBase = base.endsWith('/') ? base.slice(0, -1) : base;
  if (url.startsWith(`${normalizedBase}/`)) return url;
  return `${normalizedBase}${url}`;
}
