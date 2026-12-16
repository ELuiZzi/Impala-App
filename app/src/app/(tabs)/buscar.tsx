import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSearch } from '@/api/queries';
import { isYoutubeLink } from '@/api/youtube';
import { LargeTitle } from '@/components/LargeTitle';
import { APP_MENU, OverflowMenu } from '@/components/OverflowMenu';
import { AlbumTile, ArtistRow, SongRow } from '@/components/rows';
import { YoutubeResults } from '@/components/YoutubeResults';
import { EmptyState, ErrorState, Loading } from '@/components/states';
import { useThemeColor } from '@/components/theme';
import { useSource } from '@/sources';
import { openSongActions } from '@/components/sheets/songActions';
import { playSongs } from '@/player/store';
import { rememberArtist, rememberSong, useSearchHistory } from '@/search/history';
import { SearchHistory } from '@/components/SearchHistory';

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

export default function BuscarScreen() {
  const music = useSource();
  const muted = useThemeColor('muted');
  const [text, setText] = useState('');
  // Un solo buscador: con YouTube, sus resultados son la base y lo que ya tienes lleva la palomita verde; sin YouTube
  // (servidor sin descargas), solo la biblioteca.
  const youtube = music.capabilities.youtube;
  // En YouTube se busca al escribir con una pausa algo mayor (cada búsqueda son cuatro peticiones; las que quedan a
  // medias se cancelan). Pulsar buscar no espera la pausa.
  const [submitted, setYoutubeQuery] = useState('');
  const typed = useDebounced(youtube && text.trim().length >= 2 ? text.trim() : '', 400);
  const youtubeQuery = !youtube || !text.trim() ? '' : submitted === text.trim() ? submitted : typed || submitted;
  // La biblioteca se busca igual (sirve para las palomitas); un enlace pegado no se busca en ella.
  const query = useDebounced(isYoutubeLink(text) ? '' : text.trim(), 300);
  const search = useSearch(query);

  return (
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: 32 }}>
      <LargeTitle title="Buscar" right={<OverflowMenu items={APP_MENU} />} />
      <View className="mx-5 mt-2 mb-4 flex-row items-center bg-card rounded-xl px-3">
        <Ionicons name="search" size={18} color={muted} />
        <TextInput
          className="flex-1 text-foreground text-base py-2.5 ml-2"
          value={text}
          onChangeText={(value) => {
            setText(value);
            // Un enlace de YouTube pegado se busca en YouTube al instante, sin pulsar buscar.
            if (youtube && isYoutubeLink(value)) setYoutubeQuery(value.trim());
          }}
          placeholder={youtube ? 'Artistas, canciones o enlace de YouTube' : 'Artistas, álbumes, canciones'}
          placeholderTextColor={muted}
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={() => youtube && setYoutubeQuery(text.trim())}
          clearButtonMode="while-editing"
        />
        {text.length > 0 && (
          <Pressable onPress={() => setText('')} hitSlop={10}>
            <Ionicons name="close-circle" size={18} color={muted} />
          </Pressable>
        )}
      </View>

      {youtube && <YoutubeResults query={youtubeQuery} library={search.data?.songs ?? []} />}
      {!youtube && <LibraryResults query={query} search={search} />}
    </ScrollView>
  );
}

/** Sin YouTube: la búsqueda en la biblioteca, como antes (artistas, álbumes, canciones). */
function LibraryResults({ query, search }: { query: string; search: ReturnType<typeof useSearch> }) {
  const music = useSource();
  const r = search.data;
  const hasResults = !!r && r.artists.length + r.albums.length + r.songs.length > 0;
  const history = useSearchHistory();
  const hasHistory = history.songs.length + history.artists.length > 0;
  return (
    <View>
      {!query && (hasHistory ? <SearchHistory /> : <EmptyState icon="search" title="Busca en tu biblioteca" />)}
      {!!query && search.isPending && <Loading />}
      {!!query && search.isError && <ErrorState error={search.error} onRetry={search.refetch} />}
      {!!query && r && !hasResults && <EmptyState icon="sad-outline" title={`Sin resultados para “${query}”`} />}

      {!!query && r && r.artists.length > 0 && (
        <Section title="Artistas">
          {r.artists.map((a) => (
            <ArtistRow key={a.id} artist={a} onPress={() => (rememberArtist({ library: a }), router.push({ pathname: '/biblioteca/artista/[id]', params: { id: a.id } }))} />
          ))}
        </Section>
      )}

      {!!query && r && r.albums.length > 0 && (
        <Section title="Álbumes">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingHorizontal: 20 }}>
            {r.albums.map((a) => (
              <View key={a.id} className="w-36">
                <AlbumTile album={a} onPress={() => router.push({ pathname: '/biblioteca/album/[id]', params: { id: a.id } })} />
              </View>
            ))}
          </ScrollView>
        </Section>
      )}

      {!!query && r && r.songs.length > 0 && (
        <Section title="Canciones">
          {r.songs.map((s, i) => <SongRow key={s.id} song={s} onPress={() => (rememberSong({ library: s }), playSongs(r.songs, i))} onMore={() => openSongActions(music, s)} />)}
        </Section>
      )}
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View className="mt-4">
      <Text className="text-foreground text-[22px] font-bold px-5 mb-2">{title}</Text>
      {children}
    </View>
  );
}
