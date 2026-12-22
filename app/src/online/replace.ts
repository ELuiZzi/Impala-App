import { invalidateLibrary } from '@/api/queryClient';
import { isFavoritesPlaylist, syncFavoritesPlaylist } from '@/library/favorites';
import { swapInQueue } from '@/player/store';
import type { MusicSource, Song } from '@/sources';
import { onlineScope, setInLibrary } from './source';
import { swapId } from './state';
import { onlineState } from './store';

let chain: Promise<unknown> = Promise.resolve();

export const isSaved = (source: MusicSource, id: string) => id in onlineState(onlineScope(source)).songs;

/**
 * La canción guardada `id` (`yt:…`) ya está descargada como `song`: ocupa su lugar en favoritas, playlists, biblioteca
 * y cola. De una en una (cada playlist se lee y se vuelve a escribir) y sin perder nada si algo falla a medias: lo que
 * no se pudo cambiar sigue guardado sin descargar y se puede repetir.
 */
export function replaceSaved(source: MusicSource, id: string, song: Song): Promise<void> {
  const run = chain.then(() => swap(source, id, song));
  chain = run.catch(() => {});
  return run;
}

async function swap(source: MusicSource, id: string, song: Song) {
  if (song.id === id) return;
  await swapInQueue(id, song);
  if (!isSaved(source, id)) return;
  const { favorites, playlists } = onlineState(onlineScope(source));
  const favorite = !!favorites[id];
  const holding = Object.keys(playlists).filter((p) => playlists[p].some((slot) => slot.id === id));
  if (holding.length > 0) {
    const lists = await source.getPlaylists();
    for (const playlist of lists) {
      // «Canciones Favoritas» se iguala sola a las estrellas, más abajo.
      if (!holding.includes(playlist.id) || isFavoritesPlaylist(playlist, source)) continue;
      const ids = ((await source.getPlaylist(playlist.id)).entry ?? []).map((s) => s.id);
      await source.setPlaylistSongs(playlist.id, swapId(ids, id, song.id));
    }
  }
  if (favorite) {
    await source.setFavorite(song.id, true);
    await source.setFavorite(id, false);
  }
  setInLibrary(source, id, false);
  if (favorite) await syncFavoritesPlaylist(source);
  await invalidateLibrary(source);
}
