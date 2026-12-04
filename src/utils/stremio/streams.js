const MAX_TEXT_LENGTH = 2000;
const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
const INFOHASH_BYTES = 20;
const MAX_TRACKERS = 20;
const TRACKER_PATTERN = /^(udp|https?):\/\/[^\s]+$/i;

function cleanText(value) {
  return typeof value === 'string' ? value.slice(0, MAX_TEXT_LENGTH).trim() : '';
}

function sceneNormalize(text) {
  return String(text || '')
    .replace(/[[\]()]/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseResolution(s) {
  const match = s.match(/\b(4320p|2160p|1440p|1080p|1080i|720p|576p|480p|360p|4K|UHD)\b/i);
  if (!match) return null;
  const token = match[1].toUpperCase();
  if (token === '4K' || token === 'UHD' || token === '2160P' || token === '4320P') return '2160p';
  if (token === '1080I' || token === '1080P' || token === '1440P') return '1080p';
  if (token === '720P') return '720p';
  return '480p';
}

function parseQuality(s) {
  const match = s.match(
    /\b(UHD[\s.-]*Blu-?Ray|Blu-?Ray|REMUX|WEB-?DL|WEBDL|WEB-?Rip|WEB|HDTV|BDRip|BRRip|DVDRip|HDRip)\b/i
  );
  if (!match) return null;
  const t = match[1].toLowerCase().replace(/[\s.-]/g, '');
  if (t === 'remux') return 'REMUX';
  if (t.includes('bluray')) return 'BluRay';
  if (t === 'webdl' || t === 'web') return 'WEB-DL';
  if (t === 'webrip') return 'WEBRip';
  if (t === 'hdtv') return 'HDTV';
  if (t === 'bdrip' || t === 'brrip') return 'BDRip';
  if (t === 'dvdrip') return 'DVDRip';
  return 'HDRip';
}

export function parseReleaseMetadata(text) {
  const s = sceneNormalize(text);
  return {
    resolution: s ? parseResolution(s) : null,
    quality: s ? parseQuality(s) : null,
  };
}

function parseSizeFromText(text) {
  const match = String(text || '').match(/(\d+(?:\.\d+)?)\s*(GiB|GB|MiB|MB|KiB|KB)\b/i);
  if (!match) return null;
  const n = parseFloat(match[1]);
  const unit = match[2].toUpperCase();
  if (unit === 'GIB' || unit === 'GB') return Math.round(n * 1024 ** 3);
  if (unit === 'MIB' || unit === 'MB') return Math.round(n * 1024 ** 2);
  return Math.round(n * 1024);
}

function parseSeedersFromText(text) {
  const match = String(text || '').match(/\u{1F464}\s*(\d+)/u);
  return match ? parseInt(match[1], 10) : null;
}

function decodeBase32Infohash(encoded) {
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of encoded) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) return null;
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  if (bytes.length !== INFOHASH_BYTES) return null;
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function normalizeInfoHash(hash) {
  if (typeof hash !== 'string') return null;
  let cleaned = hash.trim();
  const fromUrn = cleaned.match(/urn:btih:([a-zA-Z0-9]+)/i);
  if (fromUrn) cleaned = fromUrn[1];
  const lower = cleaned.toLowerCase();
  if (/^[a-f0-9]{40}$/.test(lower)) return lower;
  if (/^[a-z2-7]{32}$/.test(lower)) return decodeBase32Infohash(lower);
  return null;
}

function infoHashFromMagnet(url) {
  if (typeof url !== 'string' || !url.trim().toLowerCase().startsWith('magnet:')) return null;
  return normalizeInfoHash(url);
}

function infoHashFromLinkPath(url) {
  if (typeof url !== 'string') return null;
  let pathname;
  try {
    pathname = new URL(url.trim()).pathname;
  } catch {
    return null;
  }
  const hashes = new Set(
    pathname
      .split('/')
      .map((segment) => segment.toLowerCase())
      .filter((segment) => /^[a-f0-9]{40}$/.test(segment))
  );
  return hashes.size === 1 ? [...hashes][0] : null;
}

function trackersFrom(sources) {
  if (!Array.isArray(sources)) return [];
  return sources
    .filter((source) => typeof source === 'string' && source.startsWith('tracker:'))
    .map((source) => source.slice('tracker:'.length).trim())
    .filter((tracker) => TRACKER_PATTERN.test(tracker))
    .slice(0, MAX_TRACKERS);
}

function webUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function firstLine(text) {
  return String(text || '').split('\n')[0].trim();
}

export function normalizeStream(raw, addon) {
  if (!raw || typeof raw !== 'object') return null;

  const infoHash =
    normalizeInfoHash(raw.infoHash) || infoHashFromMagnet(raw.url) || infoHashFromLinkPath(raw.url);
  const nzbUrl = infoHash ? null : webUrl(raw.nzbUrl);
  if (!infoHash && !nzbUrl) return null;

  const name = cleanText(raw.name);
  const title = cleanText(raw.title) || cleanText(raw.description);
  const hints = raw.behaviorHints && typeof raw.behaviorHints === 'object' ? raw.behaviorHints : {};
  const filename = cleanText(hints.filename) || cleanText(raw.filename);
  const labelText = [name, title].filter(Boolean).join('\n');

  const fromLabels = parseReleaseMetadata(labelText);
  const fromFilename = parseReleaseMetadata(filename);

  const size =
    typeof hints.videoSize === 'number' && Number.isFinite(hints.videoSize) && hints.videoSize > 0
      ? hints.videoSize
      : parseSizeFromText(filename) || parseSizeFromText(labelText);

  return {
    key: infoHash ? `ih:${infoHash}` : `nzb:${nzbUrl}`,
    kind: infoHash ? 'torrent' : 'usenet',
    infoHash,
    nzbUrl,
    displayTitle: filename || firstLine(title) || firstLine(name) || infoHash || 'NZB',
    size: size || null,
    seeders: parseSeedersFromText(labelText),
    resolution: fromFilename.resolution || fromLabels.resolution,
    quality: fromFilename.quality || fromLabels.quality,
    sources: [addon.name],
    trackers: infoHash ? trackersFrom(raw.sources) : [],
    cached: false,
  };
}

function richness(stream) {
  return (stream.size ? 1 : 0) + (stream.resolution ? 1 : 0) + (stream.seeders != null ? 1 : 0);
}

export function mergeStreams(existing, incoming) {
  const map = new Map(existing.map((s) => [s.key, s]));
  for (const s of incoming) {
    const prev = map.get(s.key);
    if (!prev) {
      map.set(s.key, s);
      continue;
    }
    const keep = richness(s) > richness(prev) ? s : prev;
    const other = keep === s ? prev : s;
    map.set(s.key, {
      ...keep,
      size: keep.size ?? other.size,
      seeders: keep.seeders ?? other.seeders,
      resolution: keep.resolution || other.resolution,
      quality: keep.quality || other.quality,
      sources: [...new Set([...keep.sources, ...other.sources])],
      trackers: [...new Set([...keep.trackers, ...other.trackers])].slice(0, MAX_TRACKERS),
    });
  }
  return [...map.values()];
}

export function magnetFor(stream) {
  const trackers = stream.trackers.map((tracker) => `&tr=${encodeURIComponent(tracker)}`).join('');
  return `magnet:?xt=urn:btih:${stream.infoHash}&dn=${encodeURIComponent(stream.displayTitle)}${trackers}`;
}
