import type { Song } from '../sources/types';

/**
 * Canciones guardadas sin descargar (`yt:<videoId>`): qué se guarda de ellas y cómo se mezclan con las de la fuente.
 * Ni Navidrome ni el índice de Android admiten canciones sin archivo, así que van en una capa aparte: sus datos, si
 * están en la biblioteca o en favoritas, y en qué posición de cada playlist. Sin dependencias, para las pruebas.
 */

export type OnlineSong = Pick<Song, 'id' | 'title' | 'artist' | 'album' | 'coverArt' | 'duration'>;

/** Una canción sin descargar en una playlist; `at`: su posición en la lista que se ve (con las descargadas). */
export type Slot = { id: string; at: number };

export type OnlineState = {
  songs: Record<string, OnlineSong>;
  /** En la biblioteca: id → fecha ISO en que se añadió. */
  library: Record<string, string>;
  /** Favoritas: id → fecha ISO. */
  favorites: Record<string, string>;
  /** Por id de playlist, ordenadas por posición. */
  playlists: Record<string, Slot[]>;
};

export const emptyState = (): OnlineState => ({ songs: {}, library: {}, favorites: {}, playlists: {} });

export const isOnlineId = (id: string) => id.startsWith('yt:');

/** Solo lo necesario para mostrarla y volver a pedirla (el enlace del audio caduca: no se guarda). */
export const toOnlineSong = ({ id, title, artist, album, coverArt, duration }: OnlineSong): OnlineSong => ({ id, title, artist, album, coverArt, duration });

/** Mete las canciones sin descargar en su sitio entre las de la fuente. */
export function merge<T>(base: T[], slots: Slot[], songOf: (id: string) => T | null): T[] {
  const out = [...base];
  for (const slot of [...slots].sort((a, b) => a.at - b.at)) {
    const song = songOf(slot.id);
    if (song) out.splice(Math.min(slot.at, out.length), 0, song);
  }
  return out;
}

/** Lo contrario: de la lista entera, los ids de la fuente y las posiciones de las que no se han descargado. */
export function split(ids: string[]): { base: string[]; slots: Slot[] } {
  return {
    base: ids.filter((id) => !isOnlineId(id)),
    slots: ids.flatMap((id, at) => (isOnlineId(id) ? [{ id, at }] : [])),
  };
}

/** Quita posiciones de la lista que se ve: qué quitar de la fuente y cómo quedan las demás. */
export function removeAt(baseLength: number, slots: Slot[], indexes: number[]): { baseIndexes: number[]; slots: Slot[] } {
  type Item = { base: number } | { id: string };
  const items = merge<Item>(Array.from({ length: baseLength }, (_, base) => ({ base })), slots, (id) => ({ id }));
  const drop = new Set(indexes);
  const baseIndexes = items.flatMap((item, i) => (drop.has(i) && 'base' in item ? [item.base] : []));
  const kept = items.filter((_, i) => !drop.has(i));
  return { baseIndexes, slots: kept.flatMap((item, at) => ('id' in item ? [{ id: item.id, at }] : [])) };
}

/** `from` pasa a ser `to` en su mismo sitio; si `to` ya estaba en la lista, solo se quita (sin duplicados). */
export function swapId(ids: string[], from: string, to: string): string[] {
  return ids.includes(to) ? ids.filter((id) => id !== from) : ids.map((id) => (id === from ? to : id));
}

/** Deja solo los datos de las canciones que siguen guardadas en algún sitio, y ninguna referencia sin datos. */
export function tidy(state: OnlineState, known: (id: string) => OnlineSong | undefined): OnlineState {
  const songs: OnlineState['songs'] = {};
  const has = (id: string) => {
    const song = songs[id] ?? state.songs[id] ?? known(id);
    if (song) songs[id] = song;
    return !!song;
  };
  const dates = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).filter(([id]) => has(id)));
  const library = dates(state.library);
  const favorites = dates(state.favorites);
  const playlists: OnlineState['playlists'] = {};
  for (const [id, slots] of Object.entries(state.playlists)) {
    const kept = slots.filter((s) => has(s.id));
    if (kept.length > 0) playlists[id] = kept;
  }
  return { songs, library, favorites, playlists };
}

const fold = (text: string | undefined) =>
  (text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Con texto, busca entre todas las guardadas; sin texto, las de la biblioteca (como `search` de las fuentes). */
export function searchOnline(state: OnlineState, text: string): OnlineSong[] {
  const words = fold(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return Object.keys(state.library).flatMap((id) => state.songs[id] ?? []);
  return Object.values(state.songs).filter((s) => {
    const haystack = fold([s.title, s.artist, s.album].filter(Boolean).join(' '));
    return words.every((w) => haystack.includes(w));
  });
}
