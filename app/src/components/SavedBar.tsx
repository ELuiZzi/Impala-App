import Ionicons from '@expo/vector-icons/Ionicons';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { cancelSaved, downloadSaved, isDownloadingSaved, savedWaitingUntil, useSavedDownloads } from '@/online/downloads';
import { isYoutubeId } from '@/player/store';
import { useSource, type Song } from '@/sources';
import { useThemeColor } from './theme';

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Bajo los botones de una lista: cuántas de sus canciones están guardadas sin descargar, y descargarlas todas. */
export function SavedBar({ songs }: { songs: Song[] }) {
  const source = useSource();
  const accent = useThemeColor('accent');
  const muted = useThemeColor('muted');
  const ids = [...new Set(songs.map((s) => s.id).filter(isYoutubeId))];
  const active = useSavedDownloads(() => ids.filter(isDownloadingSaved).length);
  const until = useSavedDownloads(() => savedWaitingUntil(ids));
  if (ids.length === 0) return null;

  const text =
    active === 0 ? `${ids.length} sin descargar`
    : until > 0 ? `YouTube pidió esperar: sigue a las ${clock(until)}`
    : active === 1 ? 'Descargando 1 canción…'
    : `Descargando ${active} canciones…`;
  return (
    <View className="flex-row items-center px-5 pb-4">
      {active > 0 && until === 0 ? <ActivityIndicator size="small" color={accent} /> : <Ionicons name="cloud-outline" size={18} color={muted} />}
      <Text className="flex-1 text-muted text-sm ml-2" numberOfLines={1}>{text}</Text>
      <Pressable
        onPress={() => void (active > 0 ? cancelSaved(source, ids) : downloadSaved(source, songs))}
        hitSlop={12}
        className="ml-3 active:opacity-50"
      >
        <Text className="text-accent text-sm font-semibold">{active > 0 ? 'Cancelar' : ids.length === 1 ? 'Descargar' : 'Descargar todas'}</Text>
      </Pressable>
    </View>
  );
}
