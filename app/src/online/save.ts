import { invalidateLibrary } from '@/api/queryClient';
import { findInLibrary } from '@/api/youtubeMatch';
import type { YoutubeResult } from '@/api/ytmusic';
import { showToast } from '@/components/Toast';
import { setFavorite } from '@/library/favorites';
import type { MusicSource, Song } from '@/sources';
import { isInLibrary, setInLibrary } from './source';
import { rememberOnline } from './store';

/** Guardar es instantáneo: si la fuente tarda en decir si ya la tienes, se guarda sin descargar. */
const LOOKUP_MS = 3000;

type Result = Pick<YoutubeResult, 'id' | 'title' | 'artist' | 'album' | 'thumbnail' | 'durationSec'>;

/**
 * Un resultado de YouTube como canción que se puede guardar en favoritas o playlists: tu copia si ya la tienes
 * descargada o, si no, la propia canción sin descargarla.
 */
export async function savableSong(source: MusicSource, result: Result): Promise<Song> {
  const owned = await Promise.race([
    findInLibrary(source, result).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), LOOKUP_MS)),
  ]);
  if (owned) return owned;
  const song = onlineSong(result);
  rememberOnline(song);
  return song;
}

const onlineSong = (result: Result): Song => ({
  id: `yt:${result.id}`,
  title: result.title,
  artist: result.artist ?? undefined,
  album: result.album ?? undefined,
  coverArt: result.thumbnail ?? undefined,
  duration: result.durationSec ?? undefined,
});

export const removeFavoriteResult = (source: MusicSource, result: Result) => setFavorite(source, onlineSong(result), false);

export async function favoriteResult(source: MusicSource, result: Result) {
  await setFavorite(source, await savableSong(source, result), true);
  showToast(`«${result.title}» está en tus favoritas`, 'star');
}

export async function addResultToLibrary(source: MusicSource, result: Result) {
  const song = await savableSong(source, result);
  if (song.id !== `yt:${result.id}` || isInLibrary(source, song.id)) return showToast(`«${result.title}» ya está en tu biblioteca`);
  setInLibrary(source, song.id, true);
  showToast(`«${result.title}» añadida a tu biblioteca`);
  await invalidateLibrary(source);
}
