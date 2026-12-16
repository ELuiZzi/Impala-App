import { useQuery } from '@tanstack/react-query';
import { fromLrclib } from '@/api/lrclib';
import { isYoutubeId } from '@/player/store';
import { sourceKey, useSource, type LyricLine, type Lyrics, type Song } from '@/sources';

export type { LyricLine, Lyrics } from '@/sources';

/**
 * La letra de una canción. Las de YouTube que aún no están en la biblioteca (`yt:…`, vista previa abierta en grande)
 * no existen ni en el servidor ni en el teléfono: se buscan directamente en LRCLIB por título, artista y duración.
 */
export function useLyrics(song: Pick<Song, 'id' | 'title' | 'artist' | 'album' | 'duration'> | undefined, enabled: boolean) {
  const source = useSource();
  const youtube = isYoutubeId(song?.id);
  return useQuery({
    queryKey: youtube ? ['lyrics', 'youtube', song?.id] : sourceKey(source, 'lyrics', song?.id),
    queryFn: async (): Promise<Lyrics> => {
      if (youtube) return (await fromLrclib(song!)) ?? NO_LYRICS;
      return source.lyrics(song!.id);
    },
    enabled: enabled && !!song?.id && (youtube || source.capabilities.lyrics),
    staleTime: Infinity,
    retry: 1,
  });
}

const NO_LYRICS: Lyrics = { source: null, synced: false, lines: [] };

/** Índice de la línea que suena en `positionMs` (−1 antes de la primera). */
export function currentLine(lines: LyricLine[], positionMs: number): number {
  'worklet'; // también se llama desde el hilo de UI (letra sincronizada a 60 fps)
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((lines[mid].timeMs ?? 0) <= positionMs) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}
