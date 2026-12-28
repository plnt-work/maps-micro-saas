/**
 * Which business a page is for, and the link a business shares.
 *
 * A business's page lives at its own path on the site: example.com/sanjeevani.
 * One origin serves every business, so one certificate and one set of sign in
 * cookies cover them all. Precedence when reading: ?tenant= query > the path >
 * VITE_DEFAULT_TENANT > "demo".
 */

/** The app's own first path segments. A business cannot take one of these as
 *  its link (the server refuses them: RESERVED_SLUGS in surface/onboard.py). */
const APP_ROUTES = new Set(["atlas", "bookings", "business", "console", "onboard", "operator", "your-page", "privacy"]);

const SLUG_PATH_RE = /^\/([a-z0-9][a-z0-9-]{2,40})(?:\/(?:book|ask))?\/?$/;

/** The business a path is the page of, or null for the app's own routes. */
export function pathTenant(pathname: string = window.location.pathname): string | null {
  const m = SLUG_PATH_RE.exec(pathname);
  return m && !APP_ROUTES.has(m[1]) ? m[1] : null;
}

/** The link a business shares with its customers. */
export function pageLink(tenantId: string, origin: string = window.location.origin): string {
  return `${origin}/${tenantId}`;
}

/** The same link as a person reads it, without the https. */
export function pageLinkWords(tenantId: string, host: string = window.location.host): string {
  return `${host}/${tenantId}`;
}

/** Effective tenant id for this page load. */
export function resolveTenant(
  search: string = window.location.search,
  pathname: string = window.location.pathname,
): string {
  return (
    new URLSearchParams(search).get("tenant") ||
    pathTenant(pathname) ||
    (import.meta.env.VITE_DEFAULT_TENANT as string | undefined) ||
    "demo"
  );
}
