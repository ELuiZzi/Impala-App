import { File, Paths } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import { fold } from '@/api/youtubeMatch';
import type { YoutubeArtistResult, YoutubeResult } from '@/api/ytmusic';
import type { Artist, Song } from '@/sources';

/**
 * Historial del buscador (search-history.json, solo en el equipo): no las búsquedas escritas, sino lo que salió de
 * ellas y llegó a usarse, es decir, las canciones que se reprodujeron desde el buscador y los artistas cuya página
 * se abrió. Con el buscador vacío se muestran, lo más reciente primero, y tocarlos los reproduce o los abre.
 */
export type HistorySong = { key: string; at: number } & ({ youtube: YoutubeResult; library?: never } | { library: Song; youtube?: never });
export type HistoryArtist = { key: string; at: number } & (
  | { youtube: YoutubeArtistResult; library?: never }
  | { library: Artist; youtube?: never }
);
type Saved = { songs: HistorySong[]; artists: HistoryArtist[] };

const MAX_SONGS = 30;
const MAX_ARTISTS = 12;
const FILE = new File(Paths.document, 'search-history.json');
const EMPTY: Saved = { songs: [], artists: [] };

let saved: Saved | null = null;
const listeners = new Set<() => void>();

function load(): Saved {
  if (saved) return saved;
  saved = EMPTY;
  try {
    if (FILE.exists) {
      const p = JSON.parse(FILE.textSync()) as Partial<Saved> | null;
      saved = {
        songs: Array.isArray(p?.songs) ? p.songs.filter((s) => s && typeof s.key === 'string' && (s.youtube || s.library)) : [],
        artists: Array.isArray(p?.artists) ? p.artists.filter((a) => a && typeof a.key === 'string' && (a.youtube || a.library)) : [],
      };
    }
  } catch {
    // Dañado: se empieza de cero (solo se pierde el historial).
  }
  return saved;
}

function update(next: Saved) {
  saved = next;
  for (const l of listeners) l();
  try {
    FILE.writeSync(JSON.stringify(next));
  } catch (e) {
    console.warn('No se pudo guardar el historial de búsqueda', e);
  }
}

/** La misma canción venga de YouTube o de la biblioteca: así no sale dos veces. */
const songKey = (title: string, artist: string | null | undefined) => `${fold(artist)}|${fold(title)}`;

/** Una canción reproducida desde el buscador (la copia de la biblioteca si la había, si no la de YouTube). */
export function rememberSong(entry: { youtube: YoutubeResult } | { library: Song }) {
  const key = 'youtube' in entry ? songKey(entry.youtube.title, entry.youtube.artist) : songKey(entry.library.title, entry.library.artist);
  const { songs, artists } = load();
  update({ artists, songs: [{ ...entry, key, at: Date.now() } as HistorySong, ...songs.filter((s) => s.key !== key)].slice(0, MAX_SONGS) });
}

/** Un artista cuya página se abrió desde el buscador. */
export function rememberArtist(entry: { youtube: YoutubeArtistResult } | { library: Artist }) {
  const key = fold('youtube' in entry ? entry.youtube.name : entry.library.name);
  const { songs, artists } = load();
  update({ songs, artists: [{ ...entry, key, at: Date.now() } as HistoryArtist, ...artists.filter((a) => a.key !== key)].slice(0, MAX_ARTISTS) });
}

export const clearSearchHistory = () => update(EMPTY);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useSearchHistory = () => useSyncExternalStore(subscribe, load);
