/**
 * Qué hacer con las canciones guardadas sin descargar que hay en la cola: cuáles necesitan ya su audio y cuáles se
 * saltan cuando no se puede conseguir. Sin dependencias, para las pruebas.
 */

/** Con cuántas canciones de antelación se pide el audio (el enlace caduca en horas: no se pide toda la lista). */
export const LOOKAHEAD = 3;

/** Posiciones de la cola cuyo audio hay que pedir ya: la que suena y las siguientes que lo necesiten. */
export function toRequest<T>(queue: T[], index: number, needs: (item: T) => boolean): number[] {
  const out: number[] = [];
  for (let i = Math.max(0, index); i <= index + LOOKAHEAD && i < queue.length; i++) if (needs(queue[i])) out.push(i);
  return out;
}

/** `keep`: no hay nada que suene detrás; quitarla dejaría la cola vacía o cortada sin ganar nada. */
export type Skip = { from: number; count: number } | 'keep';

/**
 * El audio de la canción en `from` no se consiguió. `all`: tampoco se conseguirá el de ninguna otra por ahora (YouTube
 * frena la conexión o no hay red): se quitan de golpe todas las seguidas que lo necesitan.
 */
export function toSkip<T>(queue: T[], from: number, needs: (item: T) => boolean, all: boolean): Skip {
  let end = from + 1;
  if (all) while (end < queue.length && needs(queue[end])) end++;
  return end >= queue.length ? 'keep' : { from, count: end - from };
}
