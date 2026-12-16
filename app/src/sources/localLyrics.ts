import { Directory, File, Paths } from 'expo-file-system';
import ImpalaLibrary from '../../modules/impala-library';
import { cleanLine, fromLrclib, parseLrc, plainLines } from '@/api/lrclib';
import type { Lyrics, Song } from './types';

/**
 * Letras de la música del teléfono: primero un `.lrc` junto al audio (mismo nombre) y, si no hay, LRCLIB
 * pedido desde el teléfono (como hace el servidor). Las letras incrustadas en el archivo (USLT/SYLT, Vorbis
 * LYRICS) no se leen: Android no las expone y haría falta un lector de etiquetas propio.
 *
 * Lo de LRCLIB se guarda en el teléfono (un JSON por canción); también el «no hay letra», que caduca para
 * volver a probar más adelante. El `.lrc` no se guarda: se lee cada vez, así un cambio en el archivo se ve.
 */
/** Cuánto se recuerda que una canción no tiene letra en LRCLIB. */
const NOT_FOUND_TTL_MS = 7 * 24 * 3600_000;

const NONE: Lyrics = { source: null, synced: false, lines: [] };

const cacheDir = new Directory(Paths.cache, 'lyrics-local');

type CacheEntry = { lyrics: Lyrics; at: number };

/** La clave incluye título y artista: si el id del índice se reutiliza para otro archivo, no se mezcla. */
function cacheFile(song: Song) {
  const key = `${song.id}-${hash(`${song.title}|${song.artist ?? ''}`)}`;
  return new File(cacheDir, `${key}.json`);
}

function hash(text: string) {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function readCache(song: Song): Lyrics | null {
  try {
    const file = cacheFile(song);
    if (!file.exists) return null;
    const entry = JSON.parse(file.textSync()) as CacheEntry;
    if (!entry?.lyrics) return null;
    if (entry.lyrics.source === null && Date.now() - entry.at > NOT_FOUND_TTL_MS) return null;
    // Las guardadas antes de quitar las marcas de voz se limpian al leerlas.
    return { ...entry.lyrics, lines: entry.lyrics.lines.map(cleanLine) };
  } catch {
    return null;
  }
}

function writeCache(song: Song, lyrics: Lyrics) {
  try {
    if (!cacheDir.exists) cacheDir.create({ intermediates: true });
    cacheFile(song).writeSync(JSON.stringify({ lyrics, at: Date.now() } satisfies CacheEntry));
  } catch (e) {
    console.warn('No se pudo guardar la letra', e);
  }
}

/** La letra guardada de LRCLIB (no el .lrc), para moverla al recortar la canción. */
export const cachedLyrics = (song: Song): Lyrics | null => readCache(song);

/** Sustituye la letra guardada (null la borra: se volverá a buscar). */
export function replaceCachedLyrics(song: Song, lyrics: Lyrics | null) {
  if (lyrics) return writeCache(song, lyrics);
  try {
    const file = cacheFile(song);
    if (file.exists) file.delete();
  } catch {
    // sin caché que borrar
  }
}

export async function localLyrics(song: Song): Promise<Lyrics> {
  const sidecar = await ImpalaLibrary.readSidecarLyrics(song.id).catch(() => null);
  if (sidecar?.trim()) {
    const lines = parseLrc(sidecar);
    if (lines.length > 0) return { source: 'file', synced: true, lines };
    // Un .lrc sin marcas de tiempo: letra sin sincronizar.
    return { source: 'file', synced: false, lines: plainLines(sidecar) };
  }
  const cached = readCache(song);
  if (cached) return cached;
  const found = (await fromLrclib(song)) ?? NONE;
  writeCache(song, found);
  return found;
}
