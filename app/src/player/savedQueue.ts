import type { Song } from '../sources/types';

/**
 * La cola que se guarda al cerrar la app, en forma compacta: cada canción es una fila de valores (sin nombres de
 * campo) y solo lo necesario para mostrarla y volver a pedir su audio. Sin dependencias, para las pruebas.
 */

/** Como mucho estas canciones (las de alrededor de la que suena): una cola enorme no se guarda entera. */
export const SAVED_MAX = 500;
/** De las guardadas, cuántas pueden ir antes de la que suena. */
export const SAVED_BEFORE = 50;

type Row = [
  id: string,
  title: string,
  artist: string | null,
  album: string | null,
  coverArt: string | null,
  duration: number | null,
  seq: number,
  albumId: string | null,
  artistId: string | null,
  streamUrl: string | null,
];

export type SavedSong = Song & { seq: number };

/** queue.json: la cola (se reescribe solo cuando cambia). `start`: posición de la primera guardada en la cola. */
export type SavedQueueFile = { v: 1; source: string; start: number; rows: Row[] };
/** queue-pos.json: dónde iba (se reescribe a menudo, por eso aparte y diminuto). */
export type SavedPosition = { source: string; index: number; positionMs: number; shuffle: boolean };

/** Qué tramo de la cola se guarda para que la que suena quede dentro. */
export function windowStart(length: number, index: number): number {
  if (length <= SAVED_MAX) return 0;
  return Math.max(0, Math.min(index - SAVED_BEFORE, length - SAVED_MAX));
}

/** ¿La que suena se salió (o casi) del tramo guardado? Entonces hay que volver a guardar la cola. */
export function needsNewWindow(length: number, start: number, index: number): boolean {
  if (length <= SAVED_MAX) return start !== 0;
  return index < start + 10 || index >= start + SAVED_MAX - 10;
}

export function encodeQueue(source: string, queue: SavedSong[], index: number): SavedQueueFile {
  const start = windowStart(queue.length, index);
  const rows = queue.slice(start, start + SAVED_MAX).map(
    (s): Row => [
      s.id,
      s.title,
      s.artist ?? null,
      s.album ?? null,
      s.coverArt ?? null,
      s.duration ?? null,
      s.seq,
      s.albumId ?? null,
      s.artistId ?? null,
      s.streamUrl ?? null,
    ],
  );
  return { v: 1, source, start, rows };
}

/** La cola guardada y la canción en la que iba, o null si no hay, es de otra fuente o está dañada. */
export function decodeQueue(
  file: unknown,
  pos: unknown,
  source: string,
): { songs: SavedSong[]; index: number; positionMs: number; shuffle: boolean } | null {
  const q = file as Partial<SavedQueueFile> | null;
  const p = pos as Partial<SavedPosition> | null;
  if (!q || q.v !== 1 || q.source !== source || !Array.isArray(q.rows) || q.rows.length === 0) return null;
  const songs: SavedSong[] = [];
  for (const r of q.rows) {
    if (!Array.isArray(r) || typeof r[0] !== 'string' || typeof r[1] !== 'string') continue;
    const song: SavedSong = { id: r[0], title: r[1], seq: typeof r[6] === 'number' ? r[6] : songs.length };
    if (typeof r[2] === 'string') song.artist = r[2];
    if (typeof r[3] === 'string') song.album = r[3];
    if (typeof r[4] === 'string') song.coverArt = r[4];
    if (typeof r[5] === 'number') song.duration = r[5];
    if (typeof r[7] === 'string') song.albumId = r[7];
    if (typeof r[8] === 'string') song.artistId = r[8];
    if (typeof r[9] === 'string') song.streamUrl = r[9];
    songs.push(song);
  }
  if (songs.length === 0) return null;
  const samePos = p && p.source === source;
  const absolute = samePos && typeof p.index === 'number' ? p.index : (q.start ?? 0);
  const index = Math.max(0, Math.min(songs.length - 1, absolute - (q.start ?? 0)));
  const positionMs = samePos && typeof p.positionMs === 'number' && p.positionMs > 0 ? p.positionMs : 0;
  return { songs, index, positionMs, shuffle: !!(samePos && p.shuffle) };
}
