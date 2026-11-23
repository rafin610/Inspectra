const EXCLUDED_PATH_PARTS = [
  /(?:^|\/)(?:logout|log[-_]out|signout|sign[-_]out)(?:[-_].*)?(?:\/|$)/i,
  /(?:^|\/)(?:delete|remove|destroy|deactivate|unsubscribe|cancel)(?:[-_].*)?(?:\/|$)/i,
  /(?:^|\/)(?:checkout|payments?|pay|purchase|orders?)(?:[-_].*)?(?:\/|$)/i,
  /(?:^|\/)(?:login|log[-_]in|signin|sign[-_]in|signup|sign[-_]up|register|oauth|sso)(?:[-_].*)?(?:\/|$)/i,
];
const NON_HTML_FILE = /\.(?:pdf|zip|rar|7z|tar|gz|exe|dmg|pkg|iso|jpg|jpeg|png|gif|svg|webp|avif|ico|mp3|mp4|wav|mov|webm|woff2?|ttf|eot|css|js|json|xml|csv|docx?|xlsx?|pptx?)$/i;
const SENSITIVE_QUERY_KEYS = /^(?:key|api[_-]?key|token|access[_-]?token|refresh[_-]?token|id[_-]?token|auth|authorization|session(?:id)?|password|passwd|secret|signature|code)$/i;

export function sanitizeReportedUrl(value: string): string {
  try {
    const url = new URL(value);
    url.hash = '';
    url.username = '';
    url.password = '';
    for (const key of [...url.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEYS.test(key) || /^(utm_.+|fbclid|gclid|_ga)$/i.test(key)) {
        url.searchParams.delete(key);
      }
    }
    const segments = url.pathname.split('/');
    for (let index = 0; index < segments.length; index += 1) {
      let segment = segments[index];
      try {
        segment = decodeURIComponent(segment);
      } catch {
        // Keep malformed path segments for URL serialization.
      }
      if (SENSITIVE_QUERY_KEYS.test(segment) && segments[index + 1]) {
        segments[index + 1] = '[redacted]';
        index += 1;
      } else if (
        /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(segment) ||
        (segment.length >= 32 && /^[A-Za-z0-9._~-]+$/.test(segment))
      ) {
        segments[index] = '[redacted]';
      }
    }
    url.pathname = segments.join('/');
    return url.href.slice(0, 300);
  } catch {
    return '';
  }
}

export function normalizeCrawlUrl(value: string, baseUrl: string): string | null {
  if (value.length > 2000) return null;
  try {
    const url = new URL(value, baseUrl);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    url.hash = '';
    url.username = '';
    url.password = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.+|fbclid|gclid|_ga)$/i.test(key) || SENSITIVE_QUERY_KEYS.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
    return url.href;
  } catch {
    return null;
  }
}

function matchesPattern(url: string, pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed) return false;
  const escaped = trimmed.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  try {
    return new RegExp(escaped, 'i').test(url);
  } catch {
    return false;
  }
}

export function isAllowedCrawlUrl(
  candidate: string,
  startUrl: string,
  includePatterns: string[] = [],
  excludePatterns: string[] = [],
): boolean {
  const normalized = normalizeCrawlUrl(candidate, startUrl);
  const start = normalizeCrawlUrl(startUrl, startUrl);
  if (!normalized || !start) return false;

  const url = new URL(normalized);
  const root = new URL(start);
  if (url.origin !== root.origin) return false;
  if (NON_HTML_FILE.test(url.pathname)) return false;
  if (EXCLUDED_PATH_PARTS.some((pattern) => pattern.test(url.pathname))) return false;
  if (excludePatterns.slice(0, 30).some((pattern) => matchesPattern(normalized, pattern.slice(0, 200)))) return false;
  const includes = includePatterns.slice(0, 30);
  return includes.length === 0 || includes.some((pattern) => matchesPattern(normalized, pattern.slice(0, 200)));
}
