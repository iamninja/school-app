/**
 * The site's public address. One place for it, so a domain change is one
 * line. Safe in client components (no secrets, no server-only imports).
 */
export const SITE_URL = "https://www.modusmath.gr";

/**
 * Base for the absolute URLs in page metadata (og:image, twitter:image...).
 * Production uses SITE_URL: VERCEL_URL there is the per-deployment
 * *.vercel.app address, so shared links would show that instead. Previews
 * keep their own deployment URL, so their images exist and match the code.
 */
export function metadataBaseUrl(): URL {
  if (process.env.VERCEL_ENV === "production") return new URL(SITE_URL);
  if (process.env.VERCEL_URL) return new URL(`https://${process.env.VERCEL_URL}`);
  return new URL("http://localhost:3000");
}
