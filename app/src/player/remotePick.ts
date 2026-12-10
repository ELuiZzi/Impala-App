import type { Album, Artist, Playlist, Song } from '../sources/types';

/**
 * Qué reproducir con "pon <texto>" (órdenes de otros programas: ver components/desktop/remote.ts). Sin
 * dependencias, para probarlo con `npm test`.
 */
export type RemoteKind = 'playlist' | 'artista' | 'album' | 'cancion';

export type RemotePick =
  | { kind: 'playlist'; item: Playlist }
  | { kind: 'artista'; item: Artist }
  | { kind: 'album'; item: Album }
  | { kind: 'cancion'; item: Song; songs: Song[] };

export type RemoteCandidates = { playlists: Playlist[]; artists: Artist[]; albums: Album[]; songs: Song[] };

const KINDS: Record<string, RemoteKind> = {
  playlist: 'playlist',
  lista: 'playlist',
  artista: 'artista',
  artist: 'artista',
  album: 'album',
  disco: 'album',
  cancion: 'cancion',
  song: 'cancion',
};

/** "Álbum" → 'album'; lo que no se reconoce, undefined (se adivina el tipo). */
export function remoteKind(text: string | null | undefined): RemoteKind | undefined {
  return KINDS[normalize(text)];
}

/** Sin acentos, mayúsculas ni signos: lo que reconoce la voz no trae comas ni apóstrofos. */
export function normalize(text: string | null | undefined): string {
  return (text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' y ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** 2: el nombre es la búsqueda; 1: uno contiene al otro (palabras completas); 0: nada. */
function score(name: string | undefined, query: string): number {
  const n = normalize(name);
  if (!n || !query) return 0;
  if (n === query) return 2;
  const pad = (s: string) => ` ${s} `;
  return pad(n).includes(pad(query)) || pad(query).includes(pad(n)) ? 1 : 0;
}

/**
 * "borderline de tame impala": [título, artista] por cada " de " (de derecha a izquierda; "hijo de la luna de
 * mecano" prueba "hijo de la luna" + "mecano" y luego "hijo" + "la luna de mecano").
 */
export function splitByArtist(query: string): [string, string][] {
  const words = normalize(query).split(' ');
  const out: [string, string][] = [];
  for (let i = words.length - 2; i >= 1; i--) {
    if (words[i] === 'de') out.push([words.slice(0, i).join(' '), words.slice(i + 1).join(' ')]);
  }
  return out;
}

/** Una canción o álbum llamado `title` del artista `artist` (lo que encontró la búsqueda de `title`). */
export function pickByArtist(title: string, artist: string, found: RemoteCandidates, only?: RemoteKind): RemotePick | null {
  const t = normalize(title);
  const a = normalize(artist);
  const ofArtist = (x: { artist?: string }) => score(x.artist, a) >= 1;
  if (!only || only === 'cancion') {
    const song = found.songs.find((s) => score(s.title, t) === 2 && ofArtist(s));
    if (song) return { kind: 'cancion', item: song, songs: found.songs.filter(ofArtist) };
  }
  if (!only || only === 'album') {
    const album = found.albums.find((al) => score(al.name, t) === 2 && ofArtist(al));
    if (album) return { kind: 'album', item: album };
  }
  return null;
}

/**
 * Primero los nombres exactos y luego los parecidos; en cada nivel, playlist → artista → álbum → canción. Si nada
 * se parece, las canciones que encontró la búsqueda (todas las palabras en título, artista o álbum).
 */
export function pickRemote(query: string, found: RemoteCandidates, only?: RemoteKind): RemotePick | null {
  const q = normalize(query);
  if (!q) return null;
  const allows = (kind: RemoteKind) => !only || only === kind;
  for (const level of [2, 1]) {
    const best = <T extends { name?: string; title?: string }>(items: T[]) =>
      items.find((item) => score(item.name ?? item.title, q) >= level);
    const playlist = allows('playlist') ? best(found.playlists) : undefined;
    if (playlist) return { kind: 'playlist', item: playlist };
    const artist = allows('artista') ? best(found.artists) : undefined;
    if (artist) return { kind: 'artista', item: artist };
    const album = allows('album') ? best(found.albums) : undefined;
    if (album) return { kind: 'album', item: album };
    const song = allows('cancion') ? best(found.songs) : undefined;
    if (song) return { kind: 'cancion', item: song, songs: found.songs };
  }
  // Lo que devolvió la búsqueda, aunque el nombre no coincida ("tame impala currents" → el álbum Currents).
  if (allows('album') && found.albums.length > 0 && (only === 'album' || found.songs.length === 0))
    return { kind: 'album', item: found.albums[0] };
  if (allows('cancion') && found.songs.length > 0) return { kind: 'cancion', item: found.songs[0], songs: found.songs };
  if (allows('artista') && found.artists.length > 0) return { kind: 'artista', item: found.artists[0] };
  return null;
}
