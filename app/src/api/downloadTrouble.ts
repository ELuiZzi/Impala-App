export type Trouble = 'youtube' | 'network' | null;

/** ¿Es un freno de YouTube, un problema de conexión o un error de esta canción (video no disponible…)? */
export function troubleOf(err: unknown): Trouble {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (/bot|sign in|confirm|HTTP 4(03|29)|LOGIN_REQUIRED|too many|unusual traffic/i.test(msg)) return 'youtube';
  if (/network|abort|time ?out|timed out|unknownhost|unable to resolve|socket|connect|ECONN|stalled|sin progreso|No se pudo conectar|unreachable|reset/i.test(msg)) {
    return 'network';
  }
  return null;
}
