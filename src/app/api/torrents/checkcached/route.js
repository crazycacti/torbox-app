import { headers } from 'next/headers';
import { API_BASE, API_VERSION, TORBOX_MANAGER_VERSION } from '@/components/constants';
import { safeJsonParse } from '@/utils/safeJsonParse';

const MAX_HASHES = 100;
const CHECK_TIMEOUT_MS = 20000;
const INFOHASH_PATTERN = /^[a-f0-9]{40}$/;

function cachedHashes(data) {
  const entries = Array.isArray(data) ? data : data && typeof data === 'object' ? Object.values(data) : [];
  const hashes = new Set();
  for (const entry of entries) {
    const hash = typeof entry === 'string' ? entry : entry?.hash;
    if (typeof hash === 'string' && INFOHASH_PATTERN.test(hash.toLowerCase())) {
      hashes.add(hash.toLowerCase());
    }
  }
  return [...hashes];
}

export async function POST(request) {
  const apiKey = (await headers()).get('x-api-key');
  if (!apiKey) {
    return Response.json({ success: false, error: 'API key is required' }, { status: 400 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const hashes = Array.isArray(body?.hashes)
    ? [...new Set(body.hashes.filter((h) => typeof h === 'string').map((h) => h.toLowerCase()))]
    : [];
  if (hashes.length === 0 || hashes.length > MAX_HASHES || !hashes.every((h) => INFOHASH_PATTERN.test(h))) {
    return Response.json(
      { success: false, error: `hashes must be 1 to ${MAX_HASHES} hex info hashes` },
      { status: 400 }
    );
  }

  try {
    const response = await fetch(
      `${API_BASE}/${API_VERSION}/api/torrents/checkcached?format=list&list_files=false`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'User-Agent': `TorBoxManager/${TORBOX_MANAGER_VERSION}`,
        },
        body: JSON.stringify({ hashes }),
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      }
    );
    const data = await safeJsonParse(response);

    if (!response.ok || data.success !== true) {
      const retryAfter = response.headers.get('Retry-After');
      return Response.json(
        {
          success: false,
          error: data.error || `API responded with status: ${response.status}`,
          detail: data.detail,
        },
        {
          status: response.ok ? 502 : response.status,
          headers: retryAfter ? { 'Retry-After': retryAfter } : undefined,
        }
      );
    }

    return Response.json({ success: true, data: cachedHashes(data.data) });
  } catch (error) {
    const timedOut = error.name === 'TimeoutError';
    return Response.json(
      { success: false, error: timedOut ? 'TorBox did not respond in time' : 'Could not reach TorBox' },
      { status: timedOut ? 504 : 502 }
    );
  }
}
