const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'magnet:']);

export function openExternalUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return false;
  }
  window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
  return true;
}
