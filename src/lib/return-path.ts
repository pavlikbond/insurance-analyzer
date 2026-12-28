/** Where people land after signing in when no other page was requested. */
export const DEFAULT_RETURN_PATH = "/dashboard";

// Only used to resolve relative paths; any other origin after parsing means the value points off-site.
const BASE = "http://app.invalid";

/**
 * Returns `value` if it is a path inside this app (query string and hash included), otherwise the dashboard.
 * The value comes from the URL, so anything that could leave the site must be rejected (open redirect).
 */
export function safeReturnPath(value: string | null | undefined): string {
  if (!value?.startsWith("/")) return DEFAULT_RETURN_PATH;
  try {
    // The URL parser treats "/\host" and "/<tab>/host" like "//host", exactly as browsers do
    const url = new URL(value, BASE);
    const path = url.pathname + url.search + url.hash;
    // "/.//host" stays on this origin but normalizes to the off-site path "//host"
    if (url.origin !== BASE || path.startsWith("//")) return DEFAULT_RETURN_PATH;
    return path;
  } catch {
    return DEFAULT_RETURN_PATH;
  }
}

/** Adds the return path to an auth page link, e.g. "/signin" -> "/signin?next=%2Freviews%2F1". */
export function withReturnPath(authPath: string, returnPath: string): string {
  return returnPath === DEFAULT_RETURN_PATH ? authPath : `${authPath}?next=${encodeURIComponent(returnPath)}`;
}
