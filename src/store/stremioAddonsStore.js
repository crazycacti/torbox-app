import { create } from 'zustand';
import { fetchAddonManifest, parseManifestUrl, AddonUrlError } from '@/utils/stremio/client';

const STORAGE_KEY = 'torboxStremioAddons';
const MAX_ADDONS = 10;

function readStored() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((a) => a && typeof a.id === 'string' && typeof a.manifestUrl === 'string')
      .filter((a) => {
        try {
          return parseManifestUrl(a.manifestUrl) === a.manifestUrl;
        } catch {
          return false;
        }
      })
      .slice(0, MAX_ADDONS);
  } catch {
    return [];
  }
}

function persist(addons) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(addons));
}

export function addonHost(addon) {
  try {
    return new URL(addon.manifestUrl).hostname;
  } catch {
    return '';
  }
}

export const useStremioAddonsStore = create((set, get) => ({
  addons: [],
  loaded: false,

  load: () => {
    if (get().loaded) return;
    set({ addons: readStored(), loaded: true });
  },

  addAddon: async (input) => {
    const manifestUrl = parseManifestUrl(input);
    const { addons } = get();
    if (addons.some((a) => a.manifestUrl === manifestUrl)) throw new AddonUrlError('duplicate');
    if (addons.length >= MAX_ADDONS) throw new AddonUrlError('limit');

    const manifest = await fetchAddonManifest(manifestUrl);
    const addon = {
      id: crypto.randomUUID(),
      manifestUrl,
      name: manifest.name,
      types: manifest.types,
      idPrefixes: manifest.idPrefixes,
      enabled: true,
    };
    const next = [...get().addons, addon];
    persist(next);
    set({ addons: next });
    return addon;
  },

  toggleAddon: (id) => {
    const next = get().addons.map((a) => (a.id === id ? { ...a, enabled: !a.enabled } : a));
    persist(next);
    set({ addons: next });
  },

  removeAddon: (id) => {
    const next = get().addons.filter((a) => a.id !== id);
    persist(next);
    set({ addons: next });
  },
}));
