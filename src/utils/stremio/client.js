const CINEMETA_BASE = 'https://v3-cinemeta.strem.io';
const MANIFEST_TIMEOUT_MS = 15000;
const STREAM_TIMEOUT_MS = 20000;
const CINEMETA_TIMEOUT_MS = 10000;
const MAX_TITLE_MATCHES = 8;
const MAX_STREAMS_PER_ADDON = 1000;
const MAX_ADDON_NAME_LENGTH = 60;
const STREAM_CACHE_LIMIT = 50;
const MEDIA_ID_PATTERN = /^[A-Za-z0-9._-]+(?::[A-Za-z0-9._-]+)*$/;
const STREMIO_TYPE_PATTERN = /^[a-z]+$/;

const streamCache = new Map();

export class AddonUrlError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

async function getJson(url, { timeoutMs, signal }) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const response = await fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

export function parseManifestUrl(input) {
  let value = String(input || '').trim();
  if (/^stremio:\/\//i.test(value)) value = `https://${value.slice('stremio://'.length)}`;

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new AddonUrlError('invalid');
  }
  if (parsed.protocol !== 'https:') throw new AddonUrlError('https');
  if (parsed.username || parsed.password) throw new AddonUrlError('invalid');
  if (!parsed.pathname.endsWith('/manifest.json')) throw new AddonUrlError('manifest');

  parsed.hash = '';
  parsed.search = '';
  return parsed.toString();
}

function manifestBase(manifestUrl) {
  return manifestUrl.slice(0, -'/manifest.json'.length);
}

function hasStreamResource(resources) {
  return (
    Array.isArray(resources) &&
    resources.some((r) => r === 'stream' || (r && typeof r === 'object' && r.name === 'stream'))
  );
}

function stringList(value) {
  return Array.isArray(value) ? value.filter((v) => typeof v === 'string' && v).slice(0, 50) : [];
}

export async function fetchAddonManifest(manifestUrl) {
  const manifest = await getJson(manifestUrl, { timeoutMs: MANIFEST_TIMEOUT_MS });
  if (!manifest || typeof manifest !== 'object' || !hasStreamResource(manifest.resources)) {
    throw new AddonUrlError('no_streams');
  }

  const streamResource = manifest.resources.find((r) => r && typeof r === 'object' && r.name === 'stream');
  const name =
    typeof manifest.name === 'string' && manifest.name.trim()
      ? manifest.name.trim().slice(0, MAX_ADDON_NAME_LENGTH)
      : new URL(manifestUrl).hostname;

  return {
    name,
    types: stringList(streamResource?.types || manifest.types),
    idPrefixes: stringList(streamResource?.idPrefixes || manifest.idPrefixes),
  };
}

function rememberStreams(key, streams) {
  streamCache.delete(key);
  streamCache.set(key, streams);
  if (streamCache.size > STREAM_CACHE_LIMIT) {
    streamCache.delete(streamCache.keys().next().value);
  }
}

export async function fetchAddonStreams(addon, type, mediaId, signal) {
  if (!STREMIO_TYPE_PATTERN.test(type) || !MEDIA_ID_PATTERN.test(mediaId)) return [];

  const url = `${manifestBase(addon.manifestUrl)}/stream/${type}/${mediaId}.json`;
  const cacheKey = `${addon.id}|${type}|${mediaId}`;
  if (streamCache.has(cacheKey)) return streamCache.get(cacheKey);

  const body = await getJson(url, { timeoutMs: STREAM_TIMEOUT_MS, signal });
  const streams = Array.isArray(body?.streams) ? body.streams.slice(0, MAX_STREAMS_PER_ADDON) : [];
  if (streams.length > 0) rememberStreams(cacheKey, streams);
  return streams;
}

function toTitleMatch(meta, type) {
  if (!meta || typeof meta.id !== 'string' || !/^tt\d+$/.test(meta.id)) return null;
  const name = typeof meta.name === 'string' ? meta.name.trim() : '';
  if (!name) return null;
  const year = typeof meta.releaseInfo === 'string' ? meta.releaseInfo.trim() : '';
  return { id: meta.id, type, name, year };
}

export async function searchTitles(query, signal) {
  const term = encodeURIComponent(query.trim());
  const lookups = ['movie', 'series'].map(async (type) => {
    const body = await getJson(`${CINEMETA_BASE}/catalog/${type}/top/search=${term}.json`, {
      timeoutMs: CINEMETA_TIMEOUT_MS,
      signal,
    });
    const metas = Array.isArray(body?.metas) ? body.metas : [];
    return metas.map((m) => toTitleMatch(m, type)).filter(Boolean).slice(0, MAX_TITLE_MATCHES);
  });

  const settled = await Promise.allSettled(lookups);
  const failures = settled.filter((s) => s.status === 'rejected');
  if (failures.length === settled.length) throw failures[0].reason;

  const [movies, series] = settled.map((s) => (s.status === 'fulfilled' ? s.value : []));
  const merged = [];
  for (let i = 0; i < Math.max(movies.length, series.length); i += 1) {
    if (movies[i]) merged.push(movies[i]);
    if (series[i]) merged.push(series[i]);
  }
  return merged;
}

export async function fetchSeriesSeasons(imdbId, signal) {
  const body = await getJson(`${CINEMETA_BASE}/meta/series/${imdbId}.json`, {
    timeoutMs: CINEMETA_TIMEOUT_MS,
    signal,
  });
  const name = typeof body?.meta?.name === 'string' ? body.meta.name.trim() : '';
  const videos = Array.isArray(body?.meta?.videos) ? body.meta.videos : [];
  const seasons = new Map();
  for (const video of videos) {
    const season = Number(video?.season);
    const episode = Number(video?.episode ?? video?.number);
    if (!Number.isInteger(season) || !Number.isInteger(episode) || season < 1 || episode < 1) continue;
    seasons.set(season, Math.max(seasons.get(season) || 0, episode));
  }
  return {
    name,
    seasons: [...seasons.entries()]
      .sort(([a], [b]) => a - b)
      .map(([season, episodes]) => ({ season, episodes })),
  };
}

export async function resolveImdbType(imdbId, signal) {
  const series = await fetchSeriesSeasons(imdbId, signal);
  return series.seasons.length > 0
    ? { type: 'series', name: series.name, seasons: series.seasons }
    : { type: 'movie', name: '', seasons: [] };
}
