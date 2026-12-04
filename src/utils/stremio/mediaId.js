export const FALLBACK_ID_PREFIXES = ['tt', 'anilist', 'kitsu', 'mal', 'anidb', 'tmdb', 'tvdb'];

const ANIME_PREFIXES = new Set(['anilist', 'kitsu', 'mal', 'anidb']);
const SAFE_ID_REST = /^[A-Za-z0-9._-]+(?::[A-Za-z0-9._-]+)*$/;

export function parseMediaId(raw, installedPrefixes = []) {
  const mediaId = String(raw || '').trim();
  if (!mediaId) return { ok: false, error: 'empty' };

  if (/^tt\d+$/i.test(mediaId)) {
    return { ok: true, mediaId: mediaId.toLowerCase() };
  }

  if (/^tt\d+:\d+:\d+$/i.test(mediaId)) {
    const [id, season, episode] = mediaId.split(':');
    return { ok: true, mediaId: `${id.toLowerCase()}:${Number(season)}:${Number(episode)}` };
  }

  const prefixMatch = mediaId.match(/^([a-zA-Z][a-zA-Z0-9]*):(.+)$/);
  if (!prefixMatch) return { ok: false, error: 'invalid' };

  const prefix = prefixMatch[1].toLowerCase();
  const rest = prefixMatch[2].trim();
  if (!rest || !SAFE_ID_REST.test(rest)) return { ok: false, error: 'invalid' };

  if (prefix === 'imdb' && /^tt\d+$/i.test(rest)) {
    return { ok: true, mediaId: rest.toLowerCase() };
  }

  const allowed = new Set([
    ...FALLBACK_ID_PREFIXES,
    ...installedPrefixes.map((p) => String(p).toLowerCase()),
  ]);
  if (!allowed.has(prefix)) return { ok: false, error: 'unknown_prefix' };

  return { ok: true, mediaId: `${prefix}:${rest}` };
}

export function isBareImdbId(mediaId) {
  return /^tt\d+$/.test(String(mediaId || ''));
}

export function inferTypesForMediaId(mediaId) {
  const id = String(mediaId || '');
  if (/^tt\d+:\d+:\d+$/i.test(id)) return ['series'];
  if (/^tt\d+$/i.test(id)) return ['movie'];
  if (/^tmdb:\d+:\d+:\d+$/i.test(id)) return ['series'];

  const prefixMatch = id.match(/^([a-zA-Z][a-zA-Z0-9]*):/);
  if (prefixMatch && ANIME_PREFIXES.has(prefixMatch[1].toLowerCase())) {
    return ['anime', 'series', 'movie'];
  }
  return ['movie', 'series'];
}

export function addonSupportsQuery(addon, mediaId, type) {
  if (!addon?.enabled) return false;

  const types = Array.isArray(addon.types) ? addon.types : [];
  if (types.length > 0 && !types.includes(type)) return false;

  const prefixes = Array.isArray(addon.idPrefixes) ? addon.idPrefixes : [];
  if (prefixes.length === 0) return true;

  const id = String(mediaId || '').toLowerCase();
  return prefixes.some((prefix) => {
    const p = String(prefix).toLowerCase();
    if (p === 'tt') return /^tt\d+/.test(id);
    return id.startsWith(p.endsWith(':') ? p : `${p}:`);
  });
}

export function collectInstalledPrefixes(addons = []) {
  const set = new Set(FALLBACK_ID_PREFIXES);
  for (const addon of addons) {
    for (const p of addon.idPrefixes || []) {
      if (p) set.add(String(p).toLowerCase().replace(/:$/, ''));
    }
  }
  return [...set];
}
