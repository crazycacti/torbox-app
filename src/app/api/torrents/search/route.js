import { headers } from 'next/headers';
import {
  API_SEARCH_BASE,
  TORBOX_MANAGER_VERSION,
} from '@/components/constants';

const SEARCH_PREFIXES = ['imdb', 'tvdb', 'jikan'];
const BARE_IMDB_ID = /^tt\d{6,}$/i;
const SEARCH_TIMEOUT_MS = 30000;

export async function GET(req) {
  const headersList = await headers();
  const apiKey = headersList.get('x-api-key');
  const { searchParams } = new URL(req.url);
  const rawQuery = searchParams.get('query')?.trim();
  const query = BARE_IMDB_ID.test(rawQuery || '') ? `imdb:${rawQuery.toLowerCase()}` : rawQuery;
  const searchUserEngines = searchParams.get('search_user_engines') === 'true';
  const season = searchParams.get('season');
  const episode = searchParams.get('episode');
  const year = searchParams.get('year');
  const quality = searchParams.get('quality');

  if (!query) {
    return new Response(
      JSON.stringify({ error: 'Query parameter is required' }),
      { status: 400 },
    );
  }

  if (!apiKey) {
    return new Response(JSON.stringify({ error: 'API key is required' }), {
      status: 401,
    });
  }

  try {
    const params = new URLSearchParams({
      metadata: true,
      check_cache: true,
      search_user_engines: searchUserEngines,
      ...(season && { season }),
      ...(episode && { episode }),
      ...(year && { year }),
      ...(quality && { quality }),
    });

    let endpoint;
    
    // Check for supported search engine prefixes
    const searchEngine = SEARCH_PREFIXES.find((prefix) => query.startsWith(prefix + ":"));
    if (searchEngine) {
      const systemId = query.substring(searchEngine.length + 1);
      endpoint = `${API_SEARCH_BASE}/torrents/${searchEngine}:${encodeURIComponent(systemId)}?${params}`;
    } else {
      endpoint = `${API_SEARCH_BASE}/torrents/search/${encodeURIComponent(query)}?${params}`;
    }

    const res = await fetch(endpoint, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'User-Agent': `TorBoxManager/${TORBOX_MANAGER_VERSION}`,
      },
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });

    if (!res.ok) {
      const upstream = await res.json().catch(() => ({}));
      return new Response(
        JSON.stringify({ error: upstream.error || `TorBox search responded with status ${res.status}` }),
        { status: res.status },
      );
    }

    const data = await res.json();
    return new Response(JSON.stringify(data), { status: 200 });
  } catch (error) {
    console.error('Torrent search error:', error.name, error.message);
    const timedOut = error.name === 'TimeoutError';
    return new Response(
      JSON.stringify({
        error: timedOut
          ? 'TorBox search took too long to respond. Try again later.'
          : 'TorBox search is unavailable right now. Try again later.',
      }),
      { status: timedOut ? 504 : 502 },
    );
  }
}
