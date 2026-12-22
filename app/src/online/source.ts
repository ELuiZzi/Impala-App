import type { MusicSource, Playlist, Song } from '@/sources/types';
import { isOnlineId, merge, removeAt, searchOnline, split, type OnlineSong } from './state';
import { knownOnline, onlineState, updateOnline } from './store';

export const onlineScope = (source: Pick<MusicSource, 'key'>) => source.key.join('/');

/**
 * Una fuente que además admite canciones sin descargar (`yt:…`): las suyas se mezclan aquí, por encima, y a la fuente
 * solo le llegan ids de canciones que tiene. El resto de sus métodos queda igual (hereda del original, así que
 * `instanceof` sigue valiendo).
 */
export function withOnline<T extends MusicSource>(base: T): T {
  const scope = onlineScope(base);
  const now = () => new Date().toISOString();
  const state = () => onlineState(scope);

  const toSong = (song: OnlineSong): Song => {
    const { library, favorites } = state();
    return { ...song, starred: favorites[song.id], created: library[song.id] ?? favorites[song.id] };
  };
  const songOf = (id: string): Song | null => {
    const song = state().songs[id];
    return song ? toSong(song) : null;
  };
  const slotsOf = (playlistId: string) => state().playlists[playlistId] ?? [];
  const setSlots = (playlistId: string, slots: ReturnType<typeof slotsOf>) => {
    if (slots.length === 0 && slotsOf(playlistId).length === 0) return;
    updateOnline(scope, ({ playlists }) => ({ playlists: { ...playlists, [playlistId]: slots } }));
  };
  const withSlots = <P extends Playlist>(p: P): P => {
    const songs = slotsOf(p.id).flatMap((s) => songOf(s.id) ?? []);
    if (songs.length === 0) return p;
    return {
      ...p,
      songCount: p.songCount + songs.length,
      duration: p.duration + songs.reduce((t, s) => t + (s.duration ?? 0), 0),
      coverArt: p.coverArt ?? songs.find((s) => s.coverArt)?.coverArt,
    };
  };
  const getPlaylist: MusicSource['getPlaylist'] = async (id) => {
    const p = await base.getPlaylist(id);
    return { ...withSlots(p), entry: merge(p.entry ?? [], slotsOf(id), songOf) };
  };
  const baseLength = async (id: string) => (await base.getPlaylist(id)).entry?.length ?? 0;

  const overrides: Partial<MusicSource> = {
    search: async (text, opts = {}) => {
      const found = await base.search(text, opts);
      // Todas en la primera página: la siguiente se pide según lo que lleva la fuente.
      if (opts.songCount === 0 || opts.songOffset) return found;
      const online = searchOnline(state(), text);
      return online.length > 0 ? { ...found, songs: [...found.songs, ...online.map(toSong)] } : found;
    },
    getSong: async (id) => {
      if (!isOnlineId(id)) return base.getSong(id);
      const song = songOf(id) ?? knownOnline(id);
      if (!song) throw new Error('La canción ya no está guardada');
      return song;
    },

    getPlaylists: async () => (await base.getPlaylists()).map(withSlots),
    getPlaylist,
    createPlaylist: async (name, songIds = []) => {
      const { base: ids, slots } = split(songIds);
      const p = await base.createPlaylist(name, ids);
      setSlots(p.id, slots);
      return slots.length > 0 ? getPlaylist(p.id) : p;
    },
    deletePlaylist: async (id) => {
      await base.deletePlaylist(id);
      setSlots(id, []);
    },
    addToPlaylist: async (id, songIds) => {
      const { base: ids, slots } = split(songIds);
      const start = slots.length > 0 ? (await baseLength(id)) + slotsOf(id).length : 0;
      if (ids.length > 0) await base.addToPlaylist(id, ids);
      if (slots.length > 0) setSlots(id, [...slotsOf(id), ...slots.map((s) => ({ id: s.id, at: start + s.at }))]);
    },
    removeFromPlaylist: async (id, indexes) => {
      if (slotsOf(id).length === 0) return base.removeFromPlaylist(id, indexes);
      const left = removeAt(await baseLength(id), slotsOf(id), indexes);
      if (left.baseIndexes.length > 0) await base.removeFromPlaylist(id, left.baseIndexes);
      setSlots(id, left.slots);
    },
    setPlaylistSongs: async (id, songIds) => {
      const { base: ids, slots } = split(songIds);
      if (slots.length > 0 || slotsOf(id).length > 0) {
        const current = ((await base.getPlaylist(id)).entry ?? []).map((s) => s.id);
        // Subsonic no vacía una playlist al sustituirla por una lista vacía: se quitan por posición.
        if (ids.length === 0 && current.length > 0) await base.removeFromPlaylist(id, current.map((_, i) => i));
        else if (ids.join() !== current.join()) await base.setPlaylistSongs(id, ids);
      } else {
        await base.setPlaylistSongs(id, ids);
      }
      setSlots(id, slots);
    },

    getFavorites: async () => {
      const songs = await base.getFavorites();
      return [...songs, ...Object.keys(state().favorites).flatMap((id) => songOf(id) ?? [])];
    },
    setFavorite: async (id, favorite) => {
      if (!isOnlineId(id)) return base.setFavorite(id, favorite);
      updateOnline(scope, ({ favorites }) => {
        const { [id]: _gone, ...rest } = favorites;
        return { favorites: favorite ? { ...rest, [id]: now() } : rest };
      });
    },
  };
  return Object.assign(Object.create(base) as T, overrides);
}

/** Añade o quita de la biblioteca una canción sin descargar. */
export function setInLibrary(source: MusicSource, id: string, inLibrary: boolean) {
  updateOnline(onlineScope(source), ({ library }) => {
    const { [id]: _gone, ...rest } = library;
    return { library: inLibrary ? { ...rest, [id]: new Date().toISOString() } : rest };
  });
}

export const isInLibrary = (source: MusicSource, id: string) => !!onlineState(onlineScope(source)).library[id];
