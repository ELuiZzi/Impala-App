import { Text, View } from 'react-native';
import { useYoutubeAlbum, useYoutubeAlbumFor, useYoutubeDownloads, type YoutubeJob } from '@/api/youtube';
import { fold } from '@/api/youtubeMatch';
import { ResultRow } from '@/components/YoutubeResults';
import type { Song } from '@/sources';

/**
 * «Más de este álbum en YouTube»: las canciones del álbum que aún no están en la biblioteca, para escucharlas y
 * descargarlas. Antes, tras descargar una canción de un álbum de YouTube, el álbum de la biblioteca solo mostraba lo
 * descargado y no había forma de llegar al resto. Se descargan con los datos del álbum, así que se unen a este.
 * Sin red o si YouTube no tiene un álbum claro con el mismo título y artista, no se muestra nada.
 */
export function MissingAlbumTracks({ artist, album, songs }: { artist: string | null | undefined; album: string | null; songs: Song[] }) {
  const found = useYoutubeAlbumFor(artist, album, !!album);
  const yt = useYoutubeAlbum(found.data ?? null);
  const { jobs, startAlbum, cancel } = useYoutubeDownloads();
  const detail = yt.data;
  if (!detail) return null;

  const owned = new Set(songs.map((s) => fold(s.title)));
  const missing = detail.tracks.filter((t) => !owned.has(fold(t.title)));
  if (!missing.length) return null;

  // El trabajo más reciente de cada video (la lista llega de más nuevo a más viejo).
  const jobByVideo = new Map<string, YoutubeJob>();
  for (const job of jobs) if (!jobByVideo.has(job.videoId)) jobByVideo.set(job.videoId, job);

  return (
    <View className="pt-6">
      <Text className="text-foreground text-xl font-bold px-5">Más de este álbum en YouTube</Text>
      <Text className="text-muted text-sm px-5 mt-1 mb-2">Toca una canción para escucharla; la flecha la descarga.</Text>
      {missing.map((t) => (
        <ResultRow key={t.id} result={t} list={missing} job={jobByVideo.get(t.id)} onDownload={() => startAlbum(detail, [t])} onCancel={(id) => cancel([id])} />
      ))}
    </View>
  );
}
