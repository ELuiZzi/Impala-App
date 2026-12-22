import { File, Paths } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import { emptyState, tidy, toOnlineSong, type OnlineSong, type OnlineState } from './state';

/** Las canciones guardadas sin descargar, por fuente (la del equipo y cada cuenta de servidor). */
type OnlineFile = { v: 1; sources: Record<string, OnlineState> };

const FILE = new File(Paths.document, 'online-songs.json');
let data: OnlineFile | null = null;
const listeners = new Set<() => void>();
/** Datos de canciones que se están guardando: se escriben al añadirlas a algún sitio. */
const known = new Map<string, OnlineSong>();

const isMap = (v: unknown): v is Record<string, never> => !!v && typeof v === 'object' && !Array.isArray(v);

function load(): OnlineFile {
  if (data) return data;
  data = { v: 1, sources: {} };
  try {
    if (FILE.exists) {
      const parsed = JSON.parse(FILE.textSync()) as Partial<OnlineFile> | null;
      if (parsed && isMap(parsed.sources)) {
        for (const [key, s] of Object.entries(parsed.sources as Record<string, Partial<OnlineState>>)) {
          data.sources[key] = {
            songs: isMap(s?.songs) ? s.songs : {},
            library: isMap(s?.library) ? s.library : {},
            favorites: isMap(s?.favorites) ? s.favorites : {},
            playlists: isMap(s?.playlists) ? s.playlists : {},
          };
        }
      }
    }
  } catch {
    // Archivo dañado: se empieza de cero antes que bloquear la app.
  }
  return data;
}

const NONE = emptyState();
export const onlineState = (scope: string): OnlineState => load().sources[scope] ?? NONE;

export function updateOnline(scope: string, change: (current: OnlineState) => Partial<OnlineState>) {
  const file = load();
  const current = onlineState(scope);
  const next = tidy({ ...current, ...change(current) }, (id) => known.get(id));
  data = { ...file, sources: { ...file.sources, [scope]: next } };
  listeners.forEach((l) => l());
  try {
    FILE.writeSync(JSON.stringify(data));
  } catch (e) {
    console.warn('No se pudieron guardar las canciones sin descargar', e);
  }
}

/** Antes de marcarla o añadirla por su id: sus datos (la fuente no los tiene). */
export const rememberOnline = (song: OnlineSong) => void known.set(song.id, toOnlineSong(song));
export const knownOnline = (id: string) => known.get(id);

export function useOnline<T>(selector: () => T): T {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  }, selector);
}
