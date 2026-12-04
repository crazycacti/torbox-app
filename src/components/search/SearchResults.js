'use client';

import { useState, useMemo, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { useSearchStore } from '@/store/searchStore';
import Dropdown from '@/components/shared/Dropdown';
import Toast from '@/components/shared/Toast';
import Spinner from '@/components/shared/Spinner';
import { useUpload } from '@/components/shared/hooks/useUpload';
import Icons from '@/components/icons';
import { formatSize } from '@/components/downloads/utils/formatters';

const SEED_COUNT_DEFAULT = 3;
const PAGE_SIZE = 100;

const SORTERS = {
  cached: (a, b) => Number(b.cached) - Number(a.cached) || (b.last_known_seeders || 0) - (a.last_known_seeders || 0),
  seeders: (a, b) => (b.last_known_seeders || 0) - (a.last_known_seeders || 0),
  size: (a, b) => (b.size || 0) - (a.size || 0),
};

function Tag({ children, tone = 'default' }) {
  const tones = {
    default: 'bg-surface-alt dark:bg-surface-alt-dark text-primary-text dark:text-primary-text-dark',
    success: 'bg-label-success-bg dark:bg-label-success-bg-dark text-label-success-text dark:text-label-success-text-dark',
  };
  return <span className={`text-xs px-1.5 py-0.5 rounded ${tones[tone]}`}>{children}</span>;
}

function TitleMatches({ matches, onPick, t }) {
  return (
    <ul className="flex flex-col divide-y divide-border dark:divide-border-dark rounded-lg border border-border dark:border-border-dark">
      {matches.map((match) => (
        <li key={`${match.type}-${match.id}`}>
          <button
            type="button"
            onClick={() => onPick(match)}
            className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-surface-hover dark:hover:bg-surface-hover-dark transition-colors"
          >
            <div className="min-w-0">
              <div className="text-sm font-medium text-primary-text dark:text-primary-text-dark truncate">
                {match.name}
              </div>
              {match.year && (
                <div className="text-xs text-primary-text/60 dark:text-primary-text-dark/60">{match.year}</div>
              )}
            </div>
            <Tag>{t(`types.${match.type}`)}</Tag>
          </button>
        </li>
      ))}
    </ul>
  );
}

function EpisodePicker({ selected, season, episode, onSeason, onEpisode, onFind, onBack, t }) {
  const seasonInfo = selected.seasons?.find((s) => s.season === season);
  const seasonOptions = (selected.seasons?.length ? selected.seasons : [{ season: 1 }]).map((s) => ({
    value: s.season,
    label: t('seasonOption', { season: s.season }),
  }));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onFind();
      }}
      className="flex flex-col gap-3 p-4 rounded-lg border border-border dark:border-border-dark"
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label={t('back')}
          className="p-1 text-primary-text/60 dark:text-primary-text-dark/60 hover:text-primary-text dark:hover:text-primary-text-dark"
        >
          ←
        </button>
        <h2 className="text-base font-semibold text-primary-text dark:text-primary-text-dark truncate">
          {selected.name}
        </h2>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-36">
          <Dropdown options={seasonOptions} value={season} onChange={onSeason} />
        </div>
        {seasonInfo?.episodes ? (
          <div className="w-36">
            <Dropdown
              options={Array.from({ length: seasonInfo.episodes }, (_, i) => ({
                value: String(i + 1),
                label: t('episodeOption', { episode: i + 1 }),
              }))}
              value={episode}
              onChange={onEpisode}
            />
          </div>
        ) : (
          <label className="flex flex-col gap-1 text-xs text-primary-text/70 dark:text-primary-text-dark/70">
            {t('episode')}
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              name="episode"
              value={episode}
              onChange={(e) => onEpisode(e.target.value)}
              className="w-24 px-3 py-2 rounded-lg border border-border dark:border-border-dark bg-transparent text-sm text-primary-text dark:text-primary-text-dark focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
          </label>
        )}
        <button
          type="submit"
          className="px-4 py-2 text-sm bg-accent dark:bg-accent-dark text-white rounded-lg hover:bg-accent/90 dark:hover:bg-accent-dark/90 transition-colors"
        >
          {t('findStreams')}
        </button>
      </div>
    </form>
  );
}

export default function SearchResults({ apiKey, canUsenet = true }) {
  const {
    phase,
    titleMatches,
    selected,
    season,
    episode,
    filteredResults,
    results,
    loading,
    error,
    failedAddons,
    skippedLinks,
    resultsVersion,
    cacheStatus,
    seasonFilter,
    episodeFilter,
    yearFilter,
    qualityFilter,
    sizeFilter,
    seedersFilter,
    clearResults,
    pickTitle,
    setSeason,
    setEpisode,
    findEpisodeStreams,
    backToTitles,
  } = useSearchStore();
  const { uploadItem } = useUpload(apiKey);
  const [sortKey, setSortKey] = useState('cached');
  const [toast, setToast] = useState(null);
  const [isUploading, setIsUploading] = useState({});
  const [showCachedOnly, setShowCachedOnly] = useState(false);
  const [addedKeys, setAddedKeys] = useState(() => new Set());
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const t = useTranslations('SearchResults');

  useEffect(() => {
    clearResults();
  }, [apiKey, clearResults]);

  const [pagedFor, setPagedFor] = useState(resultsVersion);
  if (pagedFor !== resultsVersion) {
    setPagedFor(resultsVersion);
    setVisibleCount(PAGE_SIZE);
  }

  const filtersActive =
    showCachedOnly ||
    [seasonFilter, episodeFilter, yearFilter, qualityFilter, sizeFilter, seedersFilter].some(Boolean);

  const sortOptions = [
    { value: 'cached', label: t('sort.cached') },
    { value: 'seeders', label: t('sort.seeders') },
    { value: 'size', label: t('sort.size') },
  ];

  const displayResults = useMemo(() => {
    let list = filteredResults;
    if (!canUsenet) list = list.filter((item) => item.kind !== 'usenet');
    if (showCachedOnly) list = list.filter((item) => item.cached);
    return [...list].sort(SORTERS[sortKey]);
  }, [filteredResults, canUsenet, showCachedOnly, sortKey]);

  const copyLink = async (item) => {
    const isUsenet = item.kind === 'usenet';
    try {
      await navigator.clipboard.writeText(isUsenet ? item.nzb : item.magnet);
      setToast({ message: t(`toast.${isUsenet ? 'nzbCopied' : 'magnetCopied'}`), type: 'success' });
    } catch {
      setToast({ message: t('toast.copyFailed'), type: 'error' });
    }
  };

  const handleUpload = async (item) => {
    const isUsenet = item.kind === 'usenet';
    setIsUploading((prev) => ({ ...prev, [item.hash]: true }));
    try {
      const result = isUsenet
        ? await uploadItem({ type: 'usenet', data: item.nzb, name: item.raw_title, asQueued: false })
        : await uploadItem({
            type: 'magnet',
            data: item.magnet,
            name: item.raw_title,
            seed: SEED_COUNT_DEFAULT,
            allowZip: true,
            asQueued: false,
          });
      if (!result.success) throw new Error(result.detail || result.error);
      setAddedKeys((prev) => new Set(prev).add(item.hash));
      setToast({ message: t(`toast.${isUsenet ? 'nzbAdded' : 'torrentAdded'}`), type: 'success' });
    } catch (err) {
      setToast({
        message: t(`toast.${isUsenet ? 'nzbAddFailed' : 'torrentAddFailed'}`, { error: err.message }),
        type: 'error',
      });
    } finally {
      setIsUploading((prev) => ({ ...prev, [item.hash]: false }));
    }
  };

  const showStreams = phase === 'streams' && !loading;

  return (
    <div className="flex flex-col gap-4 py-4">
      {phase === 'titles' && titleMatches.length > 0 && (
        <TitleMatches matches={titleMatches} onPick={pickTitle} t={t} />
      )}

      {phase === 'episode' && selected && (
        <EpisodePicker
          selected={selected}
          season={season}
          episode={episode}
          onSeason={setSeason}
          onEpisode={setEpisode}
          onFind={findEpisodeStreams}
          onBack={backToTitles}
          t={t}
        />
      )}

      {phase === 'streams' && selected && (
        <div className="flex items-center gap-2">
          {titleMatches.length > 0 && (
            <button
              type="button"
              onClick={backToTitles}
              aria-label={t('back')}
              className="p-1 text-primary-text/60 dark:text-primary-text-dark/60 hover:text-primary-text dark:hover:text-primary-text-dark"
            >
              ←
            </button>
          )}
          <h2 className="text-base font-semibold text-primary-text dark:text-primary-text-dark truncate">
            {selected.name}
          </h2>
          {selected.mediaId?.includes(':') && selected.type === 'series' && (
            <Tag>{t('episodeTag', { season, episode })}</Tag>
          )}
        </div>
      )}

      {showStreams && results.length > 0 && (
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-col">
            <span className="text-lg font-semibold text-primary-text dark:text-primary-text-dark">
              {t('results', { count: displayResults.length })}
            </span>
            {cacheStatus === 'checking' && (
              <span className="text-xs text-primary-text/60 dark:text-primary-text-dark/60">{t('cacheChecking')}</span>
            )}
            {cacheStatus === 'failed' && (
              <span className="text-xs text-amber-600 dark:text-amber-400">{t('cacheFailed')}</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-primary-text/70 dark:text-primary-text-dark/70">
              <Icons.Bolt />
              {t('cachedOnly')}
              <button
                type="button"
                role="switch"
                aria-checked={showCachedOnly}
                aria-label={t('cachedOnly')}
                onClick={() => setShowCachedOnly(!showCachedOnly)}
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                  showCachedOnly ? 'bg-accent dark:bg-accent-dark' : 'bg-border dark:bg-border-dark'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    showCachedOnly ? 'translate-x-4' : 'translate-x-1'
                  }`}
                />
              </button>
            </label>
            <Dropdown options={sortOptions} value={sortKey} onChange={setSortKey} className="w-40" />
          </div>
        </div>
      )}

      {showStreams && failedAddons.length > 0 && !error && (
        <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-amber-600 dark:text-amber-400">
          {t('noResponse')}
          {failedAddons.map((name) => (
            <Tag key={name}>{name}</Tag>
          ))}
        </div>
      )}

      {showStreams && skippedLinks > 0 && (
        <p role="status" className="text-sm text-primary-text/70 dark:text-primary-text-dark/70">
          {t('skippedLinks', { count: skippedLinks })}
        </p>
      )}

      {showStreams && displayResults.length > 0 && (
        <ul className="flex flex-col gap-3">
          {displayResults.slice(0, visibleCount).map((item) => {
            const added = addedKeys.has(item.hash);
            const uploading = Boolean(isUploading[item.hash]);
            return (
              <li
                key={item.hash}
                className="p-4 rounded-lg border border-border dark:border-border-dark bg-surface dark:bg-surface-dark flex flex-col gap-3"
              >
                <div className="flex flex-col gap-2">
                  <h3 className="text-sm md:text-base font-medium text-primary-text dark:text-primary-text-dark break-all">
                    {item.raw_title}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <Tag>{t(`kinds.${item.kind}`)}</Tag>
                    {item.title_parsed_data.resolution && <Tag>{item.title_parsed_data.resolution}</Tag>}
                    {item.title_parsed_data.quality && <Tag>{item.title_parsed_data.quality}</Tag>}
                    {item.cached && <Tag tone="success">{t('metadata.cached')}</Tag>}
                    {item.sources.map((source) => (
                      <Tag key={source}>{source}</Tag>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col md:flex-row justify-between md:items-center gap-3">
                  <div className="flex items-center gap-4 text-sm text-primary-text/70 dark:text-primary-text-dark/70">
                    {item.size > 0 && (
                      <span className="flex items-center gap-1.5">
                        <Icons.Layers />
                        {formatSize(item.size)}
                      </span>
                    )}
                    {item.last_known_seeders != null && (
                      <span className="flex items-center gap-1.5" aria-label={t('metadata.seeders')}>
                        <Icons.UpArrow />
                        {item.last_known_seeders}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => copyLink(item)}
                      className="shrink-0 px-3 py-1 text-sm border border-border dark:border-border-dark rounded-md text-primary-text dark:text-primary-text-dark hover:bg-surface-hover dark:hover:bg-surface-hover-dark transition-colors"
                    >
                      {t(`actions.${item.kind === 'usenet' ? 'copyLink' : 'copyMagnet'}`)}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleUpload(item)}
                      disabled={uploading || added}
                      className={`shrink-0 px-3 py-1 text-sm text-white rounded-md transition-colors ${
                        uploading
                          ? 'bg-gray-400 dark:bg-gray-600 cursor-not-allowed'
                          : added
                            ? 'bg-label-default-text dark:bg-label-default-text-dark cursor-not-allowed'
                            : 'bg-accent dark:bg-accent-dark hover:bg-accent/90 dark:hover:bg-accent-dark/90'
                      }`}
                    >
                      {uploading ? (
                        <span className="flex items-center gap-2">
                          <Spinner size="sm" className="text-white" />
                          {t('actions.adding')}
                        </span>
                      ) : added ? (
                        t('actions.added')
                      ) : (
                        t('actions.addToTorBox')
                      )}
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {showStreams && displayResults.length > visibleCount && (
        <button
          type="button"
          onClick={() => setVisibleCount(visibleCount + PAGE_SIZE)}
          className="self-center px-4 py-2 text-sm border border-border dark:border-border-dark rounded-lg text-primary-text dark:text-primary-text-dark hover:bg-surface-hover dark:hover:bg-surface-hover-dark transition-colors"
        >
          {t('showMore', { count: Math.min(PAGE_SIZE, displayResults.length - visibleCount) })}
        </button>
      )}

      {showStreams && !error && results.length > 0 && displayResults.length === 0 && (
        <p className="text-center text-sm text-primary-text/70 dark:text-primary-text-dark/70">
          {t(filtersActive ? 'noFilteredResults' : 'noResults')}
        </p>
      )}

      {showStreams && !error && results.length === 0 && (
        <p className="text-center text-sm text-primary-text/70 dark:text-primary-text-dark/70">{t('noResults')}</p>
      )}

      {error && (
        <p role="alert" className="text-center text-sm text-red-500 dark:text-red-400">
          {t(`errors.${error}`)}
        </p>
      )}

      {loading && (
        <div className="flex justify-center py-4">
          <Spinner size="md" className="text-accent dark:text-accent-dark" />
        </div>
      )}

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  );
}
