/**
 * Server-only: in-memory cache and delta computation for torrents/usenet/webdl list proxies.
 * Keyed by a hash of the API key, list type and cursor; TTL 30 minutes and an entry cap.
 * List data is gzip-compressed in memory to reduce RAM usage.
 */

import zlib from 'zlib';
import { createHash } from 'crypto';

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const GZIP_LEVEL = 6; // balance of speed vs ratio
const MAX_ENTRIES = 1000;
const MAX_CURSORS_PER_LIST = 4;

/** @type {Map<string, { compressedData: Buffer, cursor: string, lastAccess: number }>} */
const cache = new Map();

function listPrefix(apiKey, type) {
  return `${createHash('sha256').update(apiKey).digest('hex')}:${type}:`;
}

function cacheKey(apiKey, type, cursor) {
  return listPrefix(apiKey, type) + cursor;
}

function trimList(prefix) {
  const keys = [...cache.keys()].filter((key) => key.startsWith(prefix));
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_CURSORS_PER_LIST + 1))) {
    cache.delete(key);
  }
}

function compressData(data) {
  return zlib.gzipSync(JSON.stringify(data), { level: GZIP_LEVEL });
}

function decompressData(buffer) {
  return JSON.parse(zlib.gunzipSync(buffer).toString('utf8'));
}

function isItemChanged(prev, curr) {
  if (prev.updated_at != null && curr.updated_at != null) {
    return prev.updated_at !== curr.updated_at;
  }
  return JSON.stringify(prev) !== JSON.stringify(curr);
}

/**
 * Compute delta between previous and current list. Item identity by id.
 * @param {Array<object>} prevList
 * @param {Array<object>} currList
 * @returns {{ data: Array<object>, removed: number[] }}
 */
function computeDelta(prevList, currList) {
  const prevIds = new Set((prevList || []).map((i) => i.id));
  const currIds = new Set((currList || []).map((i) => i.id));
  const prevById = new Map((prevList || []).map((i) => [i.id, i]));

  const removed = [...prevIds].filter((id) => !currIds.has(id));
  const data = [];

  for (const item of currList || []) {
    const id = item.id;
    if (!prevIds.has(id)) {
      data.push(item);
    } else {
      const prev = prevById.get(id);
      if (prev && isItemChanged(prev, item)) {
        data.push(item);
      }
    }
  }

  return { data, removed };
}

/**
 * @param {string} apiKey
 * @param {string} type
 * @returns {{ data: Array<object>, cursor: string } | null}
 */
function getCached(apiKey, type, cursor) {
  if (!cursor) return null;
  const key = cacheKey(apiKey, type, cursor);
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.lastAccess > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  entry.lastAccess = Date.now();
  const data = decompressData(entry.compressedData);
  return { data, cursor: entry.cursor };
}

/**
 * @param {string} apiKey
 * @param {string} type
 * @param {Array<object>} data
 * @returns {string} new cursor
 */
function setCached(apiKey, type, data, previousCursor) {
  const now = Date.now();
  const cursor = now.toString(36) + Math.random().toString(36).slice(2, 8);
  const key = cacheKey(apiKey, type, cursor);
  const list = Array.isArray(data) ? data : [];
  if (previousCursor) {
    cache.delete(cacheKey(apiKey, type, previousCursor));
  }
  trimList(listPrefix(apiKey, type));
  while (cache.size >= MAX_ENTRIES) {
    cache.delete(cache.keys().next().value);
  }
  cache.set(key, {
    compressedData: compressData(list),
    cursor,
    lastAccess: now,
  });
  return cursor;
}

function evictExpired() {
  const now = Date.now();
  for (const [key, entry] of cache.entries()) {
    if (now - entry.lastAccess > CACHE_TTL_MS) {
      cache.delete(key);
    }
  }
}

// Evict expired entries every 5 minutes.
// Store the ID so a previous interval can be cleared on HMR re-evaluation,
// preventing orphaned closures holding stale cache Maps in memory.
if (typeof setInterval !== 'undefined') {
  const INTERVAL_KEY = '__deltaListCacheEvictInterval';
  if (global[INTERVAL_KEY]) {
    clearInterval(global[INTERVAL_KEY]);
  }
  global[INTERVAL_KEY] = setInterval(evictExpired, 5 * 60 * 1000);
}

export {
  computeDelta,
  getCached,
  setCached,
};
