import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { spawn } from 'child_process';
import { createHash } from 'crypto';
import { API_BASE, API_VERSION, TORBOX_MANAGER_VERSION } from '@/components/constants';
import { getChapterCache, setChapterCache } from '@/app/api/lib/audiobook-cache';
import { getFfprobePath } from '@/app/api/lib/ffprobe-bootstrap';

const FFPROBE_TIMEOUT_MS = 60000;
const REQUESTDL_TIMEOUT_MS = 15000;
const MAX_CONCURRENT_FFPROBE = 2;
const URL_PATTERN = /https?:\/\/\S+/gi;

const REQUESTDL = {
  torrents: { path: '/api/torrents/requestdl', idParam: 'torrent_id' },
  usenet: { path: '/api/usenet/requestdl', idParam: 'usenet_id' },
  webdl: { path: '/api/webdl/requestdl', idParam: 'web_id' },
};

let runningFfprobe = 0;

function stripUrls(message) {
  return (message || '').replace(URL_PATTERN, '<url>');
}

function cacheOwner(apiKey, assetType) {
  return createHash('sha256').update(apiKey).digest('hex').slice(0, 32) + '-' + assetType;
}

async function resolveStreamUrl(apiKey, assetType, id, fileId) {
  const { path, idParam } = REQUESTDL[assetType];
  const params = new URLSearchParams({ token: apiKey, [idParam]: id, file_id: fileId });
  const response = await fetch(`${API_BASE}/${API_VERSION}${path}?${params}`, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'User-Agent': `TorBoxManager/${TORBOX_MANAGER_VERSION}`,
    },
    signal: AbortSignal.timeout(REQUESTDL_TIMEOUT_MS),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success !== true || typeof data.data !== 'string') {
    return { status: response.status === 429 ? 429 : response.ok ? 502 : response.status, error: data.error };
  }
  let url;
  try {
    url = new URL(data.data);
  } catch {
    return { status: 502, error: 'INVALID_LINK' };
  }
  if (url.protocol !== 'https:') {
    return { status: 502, error: 'INVALID_LINK' };
  }
  return { url: url.toString() };
}

/** Classify ffprobe failure for API response. */
function classifyExtractionError(message) {
  const msg = (message || '').trim();
  if (/timed out/i.test(msg)) {
    return {
      code: 'TIMEOUT',
      error: 'Chapter extraction timed out; the file may be too large or the URL too slow.',
      hint: 'Try again or use a faster CDN. Timeout is 60s.',
    };
  }
  if (/401|403|forbidden|unauthorized|expired/i.test(msg) || /Invalid data/i.test(msg)) {
    return {
      code: 'ACCESS_DENIED',
      error: 'Chapter extraction failed: link may have expired or file is not accessible.',
      hint: 'Debrid and time-limited URLs often require cookies or headers that ffprobe cannot send. Use a publicly reachable URL or a proxy that adds auth.',
    };
  }
  if (/Invalid ffprobe output|parse error/i.test(msg)) {
    return {
      code: 'INVALID_OUTPUT',
      error: 'Chapter extraction failed: ffprobe returned invalid data.',
      hint: 'The URL might point to an HTML error page instead of an audio file.',
    };
  }
  if (/ENOENT|not found|no such file/i.test(msg)) {
    return {
      code: 'FFPROBE_NOT_FOUND',
      error: 'Chapter extraction failed: ffprobe could not be run.',
      hint: 'Set FFPROBE_PATH or allow auto-download. See DEPLOYMENT.md.',
    };
  }
  if (/ECONNREFUSED|ETIMEDOUT|ENOTFOUND|getaddrinfo/i.test(msg)) {
    return {
      code: 'NETWORK_ERROR',
      error: 'Chapter extraction failed: server could not reach the URL.',
      hint: 'Check that the URL is reachable from this server (DNS, firewall, VPN).',
    };
  }
  return {
    code: 'EXTRACTION_FAILED',
    error: msg.length > 300 ? msg.slice(0, 297) + '...' : msg || 'Chapter extraction failed.',
    hint: 'Check that the URL returns an audio file (e.g. .m4a, .m4b) and is reachable without auth from this server.',
  };
}

/**
 * POST /api/audiobook/chapters
 * Body: { id, file_id, asset_type }. The stream URL is resolved from TorBox with the caller's key,
 * so callers can only probe their own files.
 */
export async function POST(request) {
  const headersList = await headers();
  const apiKey = headersList.get('x-api-key')?.trim();
  if (!apiKey) {
    return NextResponse.json({ success: false, error: 'API key is required' }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const id = body.id != null ? String(body.id) : '';
  const fileId = body.file_id != null ? String(body.file_id) : '';
  const rawType = typeof body.asset_type === 'string' ? body.asset_type : 'torrents';
  const assetType = rawType === 'torrent' ? 'torrents' : rawType;

  if (!/^\d+$/.test(id) || !/^\d+$/.test(fileId) || !Object.hasOwn(REQUESTDL, assetType)) {
    return NextResponse.json(
      { success: false, error: 'id, file_id and asset_type are required' },
      { status: 400 }
    );
  }

  const owner = cacheOwner(apiKey, assetType);
  const cached = await getChapterCache(owner, id, fileId);
  if (cached) {
    return NextResponse.json({ chapters: cached, cached: true });
  }

  if (runningFfprobe >= MAX_CONCURRENT_FFPROBE) {
    return NextResponse.json(
      { success: false, error: 'Chapter extraction is busy. Try again shortly.', code: 'BUSY' },
      { status: 429, headers: { 'Retry-After': '10' } }
    );
  }
  runningFfprobe += 1;
  try {
    let ffprobePath;
    try {
      ffprobePath = await getFfprobePath();
    } catch (err) {
      console.error('Audiobook chapters: ffprobe bootstrap failed', stripUrls(err.message));
      return NextResponse.json(
        {
          success: false,
          error: 'Chapter extraction unavailable',
          code: 'FFPROBE_UNAVAILABLE',
          hint: 'Set FFPROBE_PATH to your ffprobe binary or allow auto-download. See DEPLOYMENT.md.',
        },
        { status: 503 }
      );
    }

    let resolved;
    try {
      resolved = await resolveStreamUrl(apiKey, assetType, id, fileId);
    } catch {
      resolved = { status: 502, error: 'TORBOX_UNREACHABLE' };
    }
    if (!resolved.url) {
      return NextResponse.json(
        { success: false, error: 'Could not get a stream link from TorBox', code: resolved.error },
        { status: resolved.status }
      );
    }
    const cdnUrl = resolved.url;

    const result = await new Promise((resolve, reject) => {
      const proc = spawn(
        ffprobePath,
        ['-v', 'error', '-protocol_whitelist', 'https,tls,tcp', '-print_format', 'json', '-show_chapters', cdnUrl],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );

      let stdout = '';
      let stderr = '';
      proc.stdout?.on('data', (d) => {
        stdout += d.toString();
      });
      proc.stderr?.on('data', (d) => {
        stderr += d.toString();
      });

      const timeout = setTimeout(() => {
        proc.kill('SIGKILL');
        reject(new Error('ffprobe timed out'));
      }, FFPROBE_TIMEOUT_MS);

      proc.on('close', (code) => {
        clearTimeout(timeout);
        if (code === 0) {
          try {
            const json = JSON.parse(stdout);
            const chapters = (json.chapters || []).map((ch) => {
              const start = ch.start_time != null ? Number(ch.start_time) : 0;
              const title =
                ch.tags && typeof ch.tags.title === 'string'
                  ? ch.tags.title
                  : ch.title || `Chapter ${ch.id != null ? ch.id + 1 : ''}`.trim();
              return { title, startSeconds: start };
            });
            resolve(chapters);
          } catch (e) {
            reject(new Error('Invalid ffprobe output: ' + (e.message || 'parse error')));
          }
        } else {
          reject(new Error(stderr || `ffprobe exited with code ${code}`));
        }
      });
      proc.on('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    })
      .catch((err) => ({ rawMessage: stripUrls(err.message) || 'Chapter extraction failed' }));

    if (result && result.rawMessage) {
      const msg = result.rawMessage;
      const { code, error, hint } = classifyExtractionError(msg);
      if (code !== 'TIMEOUT') {
        console.error('Audiobook chapters: ffprobe error', { id, fileId, code, message: msg });
      }
      const status =
        code === 'ACCESS_DENIED' ? 401 : code === 'FFPROBE_NOT_FOUND' ? 503 : 500;
      return NextResponse.json({ success: false, error, code, hint }, { status });
    }

    const chapters = Array.isArray(result) ? result : [];
    await setChapterCache(owner, id, fileId, chapters);
    return NextResponse.json({ chapters });
  } finally {
    runningFfprobe -= 1;
  }
}
