import { API_BASE, API_VERSION, TORBOX_MANAGER_VERSION } from '@/components/constants';
import { safeJsonParse } from '@/utils/safeJsonParse';

const CREATE_TIMEOUT_MS = 60000;

const CREATE_PATHS = {
  torrent: '/api/torrents/createtorrent',
  usenet: '/api/usenet/createusenetdownload',
  webdl: '/api/webdl/createwebdownload',
};

const ALLOWED_FIELDS = {
  torrent: ['file', 'magnet', 'link', 'seed', 'allow_zip', 'name', 'as_queued'],
  usenet: ['file', 'link', 'name', 'password', 'post_processing', 'as_queued'],
  webdl: ['link', 'password', 'name', 'as_queued'],
};

export async function createDownloadDirect(type, apiKey, formData) {
  if (!apiKey) {
    return Response.json({ success: false, error: 'API key is required' }, { status: 400 });
  }

  const body = new FormData();
  for (const field of ALLOWED_FIELDS[type]) {
    const value = formData.get(field);
    if (value !== null && value !== '') {
      body.append(field, value);
    }
  }

  try {
    const response = await fetch(`${API_BASE}/${API_VERSION}${CREATE_PATHS[type]}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'User-Agent': `TorBoxManager/${TORBOX_MANAGER_VERSION}`,
      },
      body,
      signal: AbortSignal.timeout(CREATE_TIMEOUT_MS),
    });

    const data = await safeJsonParse(response);

    if (!response.ok || data.success === false) {
      const retryAfter = response.headers.get('Retry-After');
      return Response.json(
        {
          success: false,
          error: data.error || `API responded with status: ${response.status}`,
          detail: data.detail,
        },
        {
          status: response.ok ? 422 : response.status,
          headers: retryAfter ? { 'Retry-After': retryAfter } : undefined,
        },
      );
    }

    return Response.json(data);
  } catch (error) {
    const timedOut = error.name === 'TimeoutError';
    return Response.json(
      { success: false, error: timedOut ? 'TorBox did not respond in time' : 'Could not reach TorBox' },
      { status: timedOut ? 504 : 502 },
    );
  }
}
