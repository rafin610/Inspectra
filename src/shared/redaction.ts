// Best-effort redaction for text that may leave the browser (AI prompts) or
// appear in exported reports. This is a heuristic, not a guarantee: visible
// page text can still contain personal information.

const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const SECRET_PREFIX = /\b(?:sk|pk|rk|api|token|secret|key)[-_][A-Za-z0-9_-]{10,}\b/gi;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const PHONE = /\b(?:\+?\d[\d ().-]{8,}\d)\b/g;

export function redactSensitiveText(value: string, maxLen = 600): string {
  const out = value
    .replace(EMAIL, '[redacted email]')
    .replace(SECRET_PREFIX, '[redacted secret]')
    .replace(BEARER, 'Bearer [redacted]')
    .replace(PHONE, '[redacted phone]');
  return out.slice(0, maxLen);
}

/** Redacts provider keys and auth-looking fragments from error text. */
export function redactSecrets(value: string, apiKey = ''): string {
  let out = value;
  if (apiKey) out = out.split(apiKey).join('••••');
  out = out.replace(/([?&]key=)[^&\s"']+/gi, '$1••••');
  out = out.replace(/(Bearer\s+)[^\s"']+/gi, '$1••••');
  return out.slice(0, 600);
}
