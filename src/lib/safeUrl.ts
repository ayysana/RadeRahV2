/**
 * The only schemes anything from the API may turn into an `href` / `window.open` target.
 * The server already refuses other schemes for stored links; this is the second line for the
 * browser (a `javascript:` URL would run in the site's origin).
 */
export const safeUrl = (value: string | null | undefined): string | undefined => {
  if (!value) return undefined;
  const url = value.trim();
  if (/^https?:\/\/\S+$/i.test(url)) return url;
  if (/^mailto:[^\s@]+@[^\s@]+$/i.test(url)) return url;
  // in-app path: a single leading slash only (`//host` and `/\host` are foreign hosts)
  if (/^\/(?![/\\])[^\s]*$/.test(url)) return url;
  return undefined;
};
