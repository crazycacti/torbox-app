import { create } from 'zustand';
import { useStremioAddonsStore } from '@/store/stremioAddonsStore';
import {
  addonSupportsQuery,
  collectInstalledPrefixes,
  inferTypesForMediaId,
  isBareImdbId,
  parseMediaId,
} from '@/utils/stremio/mediaId';
import { magnetFor, mergeStreams, normalizeStream } from '@/utils/stremio/streams';
import {
  fetchAddonStreams,
  fetchSeriesSeasons,
  resolveImdbType,
  searchTitles,
} from '@/utils/stremio/client';

const HISTORY_KEY = 'torboxSearchHistory';
const HISTORY_LIMIT = 10;
const CACHE_CHECK_BATCH = 100;
const CACHE_CHECK_LIMIT = 300;
const CHECKED_HASHES_LIMIT = 5000;
const BYTES_PER_GB = 1024 ** 3;

const EMPTY_FILTERS = {
  seasonFilter: '',
  episodeFilter: '',
  yearFilter: '',
  qualityFilter: '',
  sizeFilter: '',
  seedersFilter: '',
};

let activeController = null;
const checkedHashes = new Map();

function startRequest() {
  activeController?.abort();
  activeController = new AbortController();
  return activeController;
}

function isCurrent(controller) {
  return controller === activeController && !controller.signal.aborted;
}

function enabledAddons() {
  return useStremioAddonsStore.getState().addons.filter((a) => a.enabled);
}

function toResult(stream) {
  return {
    hash: stream.key,
    kind: stream.kind,
    infoHash: stream.infoHash,
    raw_title: stream.displayTitle,
    size: stream.size,
    last_known_seeders: stream.seeders,
    sources: stream.sources,
    cached: checkedHashes.get(stream.infoHash) === true,
    magnet: stream.kind === 'torrent' ? magnetFor(stream) : null,
    nzb: stream.nzbUrl,
    title_parsed_data: { resolution: stream.resolution, quality: stream.quality },
  };
}

function seasonPatterns(season) {
  return [
    new RegExp(`s${season.padStart(2, '0')}`, 'i'),
    new RegExp(`season\\s*${season}\\b`, 'i'),
    new RegExp(`\\b${season}x\\d+`, 'i'),
  ];
}

function episodePatterns(episode) {
  return [
    new RegExp(`e${episode.padStart(2, '0')}`, 'i'),
    new RegExp(`episode\\s*${episode}\\b`, 'i'),
    new RegExp(`\\b\\d+x${episode.padStart(2, '0')}`, 'i'),
  ];
}

export const useSearchStore = create((set, get) => ({
  query: '',
  phase: 'idle',
  titleMatches: [],
  selected: null,
  season: 1,
  episode: '1',
  results: [],
  resultsVersion: 0,
  skippedLinks: 0,
  filteredResults: [],
  loading: false,
  error: null,
  failedAddons: [],
  cacheStatus: 'idle',
  searchHistory: [],
  showAdvancedOptions: false,
  ...EMPTY_FILTERS,

  clearResults: () => {
    activeController?.abort();
    set({
      phase: 'idle',
      titleMatches: [],
      selected: null,
      results: [],
      filteredResults: [],
      loading: false,
      error: null,
      failedAddons: [],
      skippedLinks: 0,
      cacheStatus: 'idle',
    });
  },

  setQuery: (query) => {
    const trimmed = String(query || '').trim();
    get().clearResults();
    set({ query: trimmed });
    if (!trimmed) return;
    get().addToHistory(trimmed);
    get().runSearch();
  },

  runSearch: async () => {
    const { query } = get();
    const addons = enabledAddons();
    if (addons.length === 0) {
      set({ phase: 'idle', error: 'noAddons' });
      return;
    }

    const controller = startRequest();
    const parsed = parseMediaId(query, collectInstalledPrefixes(addons));

    if (parsed.ok && isBareImdbId(parsed.mediaId)) {
      set({ loading: true });
      let resolved;
      try {
        resolved = await resolveImdbType(parsed.mediaId, controller.signal);
      } catch {
        if (!isCurrent(controller)) return;
        set({ loading: false, error: 'titleSearchFailed' });
        return;
      }
      if (!isCurrent(controller)) return;
      if (resolved.type === 'series') {
        get().openEpisodePicker(
          { id: parsed.mediaId, type: 'series', name: resolved.name || parsed.mediaId, year: '' },
          resolved.seasons
        );
        return;
      }
      get().fetchStreams(parsed.mediaId, ['movie'], { id: parsed.mediaId, type: 'movie', name: parsed.mediaId, year: '' });
      return;
    }

    if (parsed.ok) {
      get().fetchStreams(parsed.mediaId, inferTypesForMediaId(parsed.mediaId), {
        id: parsed.mediaId,
        type: null,
        name: parsed.mediaId,
        year: '',
      });
      return;
    }

    set({ loading: true, phase: 'titles' });
    try {
      const matches = await searchTitles(query, controller.signal);
      if (!isCurrent(controller)) return;
      set({ titleMatches: matches, loading: false, error: matches.length ? null : 'noTitles' });
    } catch {
      if (!isCurrent(controller)) return;
      set({ loading: false, error: 'titleSearchFailed' });
    }
  },

  pickTitle: async (match) => {
    if (match.type === 'movie') {
      get().fetchStreams(match.id, ['movie'], match);
      return;
    }
    const controller = startRequest();
    set({ loading: true, error: null, selected: match });
    try {
      const series = await fetchSeriesSeasons(match.id, controller.signal);
      if (!isCurrent(controller)) return;
      get().openEpisodePicker(match, series.seasons);
    } catch {
      if (!isCurrent(controller)) return;
      set({ loading: false, error: 'titleSearchFailed' });
    }
  },

  openEpisodePicker: (match, seasons) => {
    set({
      phase: 'episode',
      loading: false,
      error: null,
      selected: { ...match, seasons },
      season: seasons[0]?.season ?? 1,
      episode: '1',
      results: [],
      filteredResults: [],
    });
  },

  setSeason: (season) => set({ season: Math.max(1, parseInt(season, 10) || 1), episode: '1' }),
  setEpisode: (episode) => set({ episode: String(episode).replace(/\D/g, '') }),

  findEpisodeStreams: () => {
    const { selected, season } = get();
    if (!selected) return;
    const episode = Math.max(1, parseInt(get().episode, 10) || 1);
    set({ episode: String(episode) });
    get().fetchStreams(`${selected.id}:${season}:${episode}`, ['series'], selected);
  },

  backToTitles: () => {
    activeController?.abort();
    set({
      phase: 'titles',
      selected: null,
      results: [],
      filteredResults: [],
      loading: false,
      error: null,
      failedAddons: [],
      cacheStatus: 'idle',
    });
  },

  fetchStreams: async (mediaId, types, selected) => {
    const addons = enabledAddons();
    const controller = startRequest();
    set({
      phase: 'streams',
      selected: { ...get().selected, ...selected, mediaId },
      loading: true,
      error: null,
      failedAddons: [],
      skippedLinks: 0,
      results: [],
      filteredResults: [],
      resultsVersion: get().resultsVersion + 1,
      cacheStatus: 'idle',
    });

    const jobs = [];
    for (const addon of addons) {
      const type = types.find((candidate) => addonSupportsQuery(addon, mediaId, candidate));
      if (type) {
        jobs.push({ addon, promise: fetchAddonStreams(addon, type, mediaId, controller.signal) });
      }
    }

    if (jobs.length === 0) {
      set({ loading: false, error: 'noMatchingAddons' });
      return;
    }

    const settled = await Promise.allSettled(jobs.map((j) => j.promise));
    if (!isCurrent(controller)) return;

    let merged = [];
    let skipped = 0;
    const failed = new Set();
    settled.forEach((outcome, index) => {
      const { addon } = jobs[index];
      if (outcome.status === 'rejected') {
        failed.add(addon.name);
        return;
      }
      const normalized = outcome.value.map((raw) => normalizeStream(raw, addon)).filter(Boolean);
      skipped += outcome.value.length - normalized.length;
      merged = mergeStreams(merged, normalized);
    });

    const allFailed = failed.size > 0 && settled.every((s) => s.status === 'rejected');
    set({
      results: merged.map(toResult),
      loading: false,
      failedAddons: [...failed],
      skippedLinks: skipped,
      error: allFailed ? 'addonsFailed' : null,
    });
    get().applyFilters();
    get().checkCached(controller);
  },

  checkCached: async (controller) => {
    const apiKey = localStorage.getItem('torboxApiKey');
    const hashes = [
      ...new Set(
        [...get().results]
          .filter((r) => r.infoHash && !checkedHashes.has(r.infoHash))
          .sort((a, b) => (b.last_known_seeders || 0) - (a.last_known_seeders || 0))
          .map((r) => r.infoHash)
      ),
    ].slice(0, CACHE_CHECK_LIMIT);
    if (!apiKey || hashes.length === 0) {
      set({ cacheStatus: hashes.length === 0 && apiKey ? 'done' : 'idle' });
      return;
    }

    set({ cacheStatus: 'checking' });
    const batches = [];
    for (let i = 0; i < hashes.length; i += CACHE_CHECK_BATCH) {
      batches.push(hashes.slice(i, i + CACHE_CHECK_BATCH));
    }

    try {
      const cached = new Set();
      for (const batch of batches) {
        const response = await fetch('/api/torrents/checkcached', {
          method: 'POST',
          headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
          body: JSON.stringify({ hashes: batch }),
          signal: controller.signal,
        });
        const body = await response.json();
        if (!response.ok || !body.success) throw new Error(body.error || `HTTP ${response.status}`);
        for (const hash of body.data) cached.add(hash);
      }
      if (checkedHashes.size > CHECKED_HASHES_LIMIT) checkedHashes.clear();
      for (const hash of hashes) checkedHashes.set(hash, cached.has(hash));
      if (!isCurrent(controller)) return;
      set({
        results: get().results.map((r) => ({ ...r, cached: checkedHashes.get(r.infoHash) === true })),
        cacheStatus: 'done',
      });
      get().applyFilters();
    } catch {
      if (!isCurrent(controller)) return;
      set({ cacheStatus: 'failed' });
    }
  },

  setShowAdvancedOptions: (show) => set({ showAdvancedOptions: show }),

  setSeasonFilter: (value) => {
    set({ seasonFilter: value });
    get().applyFilters();
  },
  setEpisodeFilter: (value) => {
    set({ episodeFilter: value });
    get().applyFilters();
  },
  setYearFilter: (value) => {
    set({ yearFilter: value });
    get().applyFilters();
  },
  setQualityFilter: (value) => {
    set({ qualityFilter: value });
    get().applyFilters();
  },
  setSizeFilter: (value) => {
    set({ sizeFilter: value });
    get().applyFilters();
  },
  setSeedersFilter: (value) => {
    set({ seedersFilter: value });
    get().applyFilters();
  },
  clearFilters: () => {
    set({ ...EMPTY_FILTERS });
    get().applyFilters();
  },

  addToHistory: (query) => {
    const next = [query, ...get().searchHistory.filter((item) => item !== query)].slice(0, HISTORY_LIMIT);
    set({ searchHistory: next });
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  },

  loadHistory: () => {
    try {
      const stored = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      if (Array.isArray(stored)) {
        set({ searchHistory: stored.filter((item) => typeof item === 'string').slice(0, HISTORY_LIMIT) });
      }
    } catch {
      localStorage.removeItem(HISTORY_KEY);
    }
  },

  clearHistory: () => {
    set({ searchHistory: [] });
    localStorage.removeItem(HISTORY_KEY);
  },

  applyFilters: () => {
    const { results, seasonFilter, episodeFilter, yearFilter, qualityFilter, sizeFilter, seedersFilter } = get();
    let filtered = results;

    if (seasonFilter) {
      const patterns = seasonPatterns(String(Number(seasonFilter)));
      filtered = filtered.filter((item) => patterns.some((p) => p.test(item.raw_title)));
    }
    if (episodeFilter) {
      const patterns = episodePatterns(String(Number(episodeFilter)));
      filtered = filtered.filter((item) => patterns.some((p) => p.test(item.raw_title)));
    }
    if (yearFilter) {
      filtered = filtered.filter((item) => item.raw_title.includes(yearFilter));
    }
    if (qualityFilter) {
      const quality = qualityFilter.toLowerCase();
      filtered = filtered.filter(
        (item) =>
          item.raw_title.toLowerCase().includes(quality) ||
          item.title_parsed_data.resolution?.toLowerCase() === quality ||
          item.title_parsed_data.quality?.toLowerCase() === quality
      );
    }
    if (sizeFilter) {
      const minBytes = parseFloat(sizeFilter) * BYTES_PER_GB;
      filtered = filtered.filter((item) => (item.size || 0) >= minBytes);
    }
    if (seedersFilter) {
      const minSeeders = parseInt(seedersFilter, 10);
      filtered = filtered.filter((item) => (item.last_known_seeders || 0) >= minSeeders);
    }

    set({ filteredResults: filtered });
  },
}));
