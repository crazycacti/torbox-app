'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { addonHost, useStremioAddonsStore } from '@/store/stremioAddonsStore';
import Spinner from '@/components/shared/Spinner';
import Icons from '@/components/icons';

const ADD_ERROR_KEYS = new Set(['invalid', 'https', 'manifest', 'no_streams', 'duplicate', 'limit']);

export default function AddonManager() {
  const t = useTranslations('SearchAddons');
  const { addons, loaded, load, addAddon, toggleAddon, removeAddon } = useStremioAddonsStore();
  const [openChoice, setOpen] = useState(null);
  const [input, setInput] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    load();
  }, [load]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!input.trim() || adding) return;
    setAdding(true);
    setError(null);
    try {
      await addAddon(input);
      setInput('');
    } catch (err) {
      setError(ADD_ERROR_KEYS.has(err?.code) ? err.code : 'unreachable');
    } finally {
      setAdding(false);
    }
  };

  const enabledCount = addons.filter((a) => a.enabled).length;
  const open = openChoice ?? (loaded && addons.length === 0);

  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="self-start flex items-center gap-1 text-sm text-primary-text/70 dark:text-primary-text-dark/70 hover:text-primary-text dark:hover:text-primary-text-dark transition-colors"
      >
        <Icons.Cog className="h-4 w-4" />
        {t('title')}
        <span className="text-xs bg-surface-alt dark:bg-surface-alt-dark px-1.5 py-0.5 rounded">
          {enabledCount}
        </span>
      </button>

      {open && (
        <div className="flex flex-col gap-3 p-4 rounded-lg border border-border dark:border-border-dark">
          {addons.length === 0 && (
            <p className="text-sm text-primary-text/70 dark:text-primary-text-dark/70">{t('empty')}</p>
          )}

          {addons.length > 0 && (
            <ul className="flex flex-col divide-y divide-border dark:divide-border-dark">
              {addons.map((addon) => (
                <li key={addon.id} className="flex items-center gap-3 py-2">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-primary-text dark:text-primary-text-dark truncate">
                      {addon.name}
                    </div>
                    <div className="text-xs text-primary-text/60 dark:text-primary-text-dark/60 truncate">
                      {addonHost(addon)}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={addon.enabled}
                    aria-label={t('toggle', { name: addon.name })}
                    onClick={() => toggleAddon(addon.id)}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      addon.enabled ? 'bg-accent dark:bg-accent-dark' : 'bg-border dark:bg-border-dark'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                        addon.enabled ? 'translate-x-4' : 'translate-x-1'
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeAddon(addon.id)}
                    aria-label={t('remove', { name: addon.name })}
                    className="p-2 text-primary-text/50 dark:text-primary-text-dark/50 hover:text-red-500 transition-colors"
                  >
                    <Icons.Trash className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <form onSubmit={handleSubmit} className="flex gap-2">
            <label htmlFor="stremio-addon-url" className="sr-only">
              {t('urlLabel')}
            </label>
            <input
              id="stremio-addon-url"
              name="manifestUrl"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="https://…/manifest.json"
              className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-border dark:border-border-dark bg-transparent text-sm text-primary-text dark:text-primary-text-dark focus:outline-none focus:ring-2 focus:ring-accent/20 dark:focus:ring-accent-dark/20 focus:border-accent dark:focus:border-accent-dark"
            />
            <button
              type="submit"
              disabled={adding || !input.trim()}
              className="px-4 py-2 text-sm bg-accent dark:bg-accent-dark text-white rounded-lg hover:bg-accent/90 dark:hover:bg-accent-dark/90 disabled:opacity-50 transition-colors"
            >
              {adding ? <Spinner size="sm" className="text-white" /> : t('add')}
            </button>
          </form>

          {error && (
            <p role="alert" className="text-sm text-red-500 dark:text-red-400">
              {t(`errors.${error}`)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
