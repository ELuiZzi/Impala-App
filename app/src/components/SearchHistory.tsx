import { router } from 'expo-router';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { useYoutubeDownloads, type YoutubeJob } from '@/api/youtube';
import { matchSong } from '@/api/youtubeMatch';
import { Artwork } from '@/components/Artwork';
import { ListMarquee } from '@/components/Marquee';
import { SongRow } from '@/components/rows';
import { openSongActions } from '@/components/sheets/songActions';
import { artistName } from '@/components/theme';
import { showToast } from '@/components/Toast';
import { ArtistTile, ResultRow } from '@/components/YoutubeResults';
import { playSongs } from '@/player/store';
import { clearSearchHistory, rememberArtist, rememberSong, useSearchHistory, type HistoryArtist } from '@/search/history';
import { useSource, type MusicSource, type Song } from '@/sources';

/**
 * Con el buscador vacío: los artistas que se abrieron y las canciones que se reprodujeron desde él, lo más reciente
 * primero. Tocar una canción la reproduce (la de YouTube como en los resultados: vista previa con descarga); tocar
 * un artista abre su página. Devuelve null sin historial (el buscador muestra entonces su ayuda).
 */
export function SearchHistory() {
  const source = useSource();
  const { songs, artists } = useSearchHistory();
  const { jobs, start, cancel } = useYoutubeDownloads();
  if (songs.length + artists.length === 0) return null;

  const jobByVideo = new Map<string, YoutubeJob>();
  for (const job of jobs) if (!jobByVideo.has(job.videoId)) jobByVideo.set(job.videoId, job);

  const confirmClear = () =>
    Alert.alert('Borrar el historial', 'Se quitan de aquí las canciones y los artistas recientes. Tu biblioteca no cambia.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Borrar', style: 'destructive', onPress: clearSearchHistory },
    ]);

  return (
    <View>
      <View className="flex-row items-center justify-between px-5 mb-2">
        <Text className="text-foreground text-[22px] font-bold">Recientes</Text>
        <Pressable onPress={confirmClear} hitSlop={10} className="active:opacity-50" accessibilityLabel="Borrar el historial">
          <Text className="text-accent text-base">Borrar</Text>
        </Pressable>
      </View>
      {artists.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 16, paddingHorizontal: 20 }} className="mb-4">
          {artists.map((a) => (a.youtube ? <ArtistTile key={a.key} artist={a.youtube} remember /> : <LibraryArtistTile key={a.key} entry={a} />))}
        </ScrollView>
      )}
      {songs.map((s) =>
        s.youtube ? (
          <ResultRow
            key={s.key}
            result={s.youtube}
            job={jobByVideo.get(s.youtube.id)}
            remember
            onDownload={() => start(s.youtube)}
            onCancel={(id) => cancel([id])}
          />
        ) : (
          <SongRow key={s.key} song={s.library} onPress={() => void playLibrarySong(source, s.library)} onMore={() => openSongActions(source, s.library)} />
        ),
      )}
    </View>
  );
}

/** Un artista de la biblioteca: misma forma que los de YouTube (foto redonda), abre su página de la biblioteca. */
function LibraryArtistTile({ entry }: { entry: HistoryArtist & { library: NonNullable<HistoryArtist['library']> } }) {
  const artist = entry.library;
  return (
    <Pressable
      onPress={() => (rememberArtist({ library: artist }), router.push({ pathname: '/biblioteca/artista/[id]', params: { id: artist.id } }))}
      className="w-28 items-center active:opacity-60"
      accessibilityLabel={`Abrir el artista ${artist.name}`}
    >
      <Artwork coverArt={artist.coverArt} size={112} icon="person" className="w-28 h-28 rounded-full" />
      <ListMarquee rowHeight={150} className="text-foreground text-sm font-medium text-center" containerClassName="mt-1.5">
        {artistName(artist.name)}
      </ListMarquee>
    </Pressable>
  );
}

/**
 * La canción guardada puede haber cambiado de id (en el teléfono, al volver a leer la biblioteca): si ya no está con
 * ese id se busca por título, artista y duración.
 */
async function playLibrarySong(source: MusicSource, saved: Song) {
  rememberSong({ library: saved });
  const song =
    (await source.getSong(saved.id).catch(() => null)) ??
    matchSong((await source.search(saved.title, { songCount: 30, albumCount: 0, artistCount: 0 }).catch(() => null))?.songs ?? [], {
      title: saved.title,
      artist: saved.artist ?? null,
      durationSec: saved.duration ?? null,
    });
  if (!song) return showToast('Esta canción ya no está en tu biblioteca', 'alert-circle-outline');
  await playSongs([song], 0);
}
