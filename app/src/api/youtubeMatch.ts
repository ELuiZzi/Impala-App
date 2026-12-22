import type { MusicSource, Song } from '@/sources';
import type { YoutubeResult } from './ytmusic';

/** "Beyoncé — HALO!" → "beyonce halo" */
export const fold = (text: string | null | undefined) =>
  (text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s*[([][^)\]]*[)\]]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Los artistas de una canción, por separado: los del campo de artista («Olivia Rodrigo y Chappell Roan», «A, B & C»,
 * «A feat. B», «A; B» de las etiquetas) más los invitados del título («Canción (feat. B)», «(with B)»).
 */
export function artistsOf(artist: string | null | undefined, title = ''): string[] {
  const guests = [...title.matchAll(/[([]\s*(?:feat\.?|ft\.?|featuring|with|con)\s+([^)\]]+)[)\]]/gi)].map((m) => m[1]);
  return [artist ?? '', ...guests]
    .flatMap((part) => part.split(/\s*(?:,|;|\/|&|\+|•|·|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|\s+y\s+|\s+and\s+|\s+x\s+)\s*/i))
    .map(fold)
    .filter(Boolean);
}

/** Lo que distingue una versión de otra en el título: remix, en vivo, acústica, sped up… (la remasterización no). */
const VERSION_WORDS = /\b(remix|mix|live|en vivo|directo|acoustic|acustic[ao]|version|versión|edit|instrumental|demo|cover|karaoke|sped|speed|slowed|reverb|nightcore|unplugged|orchestral|piano|extended|radio)\b/i;
function versionOf(title: string): string {
  const parts = [...title.matchAll(/[([]([^)\]]*)[)\]]/g)].map((m) => m[1]);
  const dash = / - (.+)$/.exec(title.replace(/[([][^)\]]*[)\]]/g, ''));
  if (dash) parts.push(dash[1]);
  return parts
    .filter((p) => VERSION_WORDS.test(p))
    .map(fold)
    .sort()
    .join('|');
}

/** El título sin añadidos de versión («Canción - Live», «Canción - Remastered 2011» → «cancion»). */
const coreTitle = (title: string) =>
  fold(title.replace(/ - (.+)$/, (whole, suffix: string) => (VERSION_WORDS.test(suffix) || /remaster/i.test(suffix) ? '' : whole)));

/** Mismos artistas, contando en ambos sentidos: «Olivia Rodrigo» no es «Olivia Rodrigo y Chappell Roan». */
function sameArtists(a: string[], b: string[]): boolean {
  if (a.length === 0 || b.length === 0) return true; // sin artista en un lado: no se puede comparar
  const found = (name: string, list: string[]) => list.some((other) => other === name || other.includes(name) || name.includes(other));
  return a.every((name) => found(name, b)) && b.every((name) => found(name, a));
}

/**
 * La misma canción ya en la biblioteca: mismo título, misma versión (no un remix, en vivo…), los mismos artistas (no la
 * versión con otro artista, que suele llamarse igual y durar casi lo mismo) y duración parecida.
 */
export function matchSong(songs: Song[], result: Pick<YoutubeResult, 'title' | 'artist' | 'durationSec'>): Song | null {
  const title = coreTitle(result.title);
  if (!title) return null;
  const version = versionOf(result.title);
  const artists = artistsOf(result.artist, result.title);
  return (
    songs.find((song) => {
      // Guardada sin descargar: no es una copia tuya.
      if (song.id?.startsWith('yt:')) return false;
      if (coreTitle(song.title) !== title || versionOf(song.title) !== version) return false;
      if (!sameArtists(artists, artistsOf(song.artist, song.title))) return false;
      return !result.durationSec || !song.duration || Math.abs(song.duration - result.durationSec) <= 5;
    }) ?? null
  );
}

/** Como matchSong, buscando antes en la biblioteca por el título. */
export async function findInLibrary(source: MusicSource, result: Pick<YoutubeResult, 'title' | 'artist' | 'durationSec'>): Promise<Song | null> {
  if (!fold(result.title)) return null;
  const { songs } = await source.search(result.title, { songCount: 30, albumCount: 0, artistCount: 0 });
  return matchSong(songs, result);
}
