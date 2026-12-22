import { router } from 'expo-router';
import { invalidatePlaylists, queryClient } from '@/api/queryClient';
import { closeSheet, showSheet } from '@/components/sheets/store';
import { copySort } from '@/components/SongFilter';
import { songCount } from '@/components/theme';
import { showToast } from '@/components/Toast';
import { sourceKey, type MusicSource, type Playlist, type Song } from '@/sources';
import { copyName } from './copyName';
import { getCoverStyle, setCoverStyle } from './coverStyles';

/** Pide el nombre y crea otra playlist con las mismas canciones (también las guardadas sin descargar), orden y portada. */
export function duplicatePlaylist(source: MusicSource, p: Playlist) {
  const lists = queryClient.getQueryData<Playlist[]>(sourceKey(source, 'playlists')) ?? [p];
  showSheet({
    kind: 'prompt',
    title: 'Duplicar playlist',
    initialValue: copyName(p.name, lists.map((l) => l.name)),
    confirmLabel: 'Duplicar',
    onSubmit: async (name) => {
      // Se vuelve a leer: la lista en pantalla puede llevar un rato abierta.
      const songs = (await source.getPlaylist(p.id)).entry ?? [];
      await create(source, name, songs, (id) => {
        setCoverStyle(id, getCoverStyle(p.id));
        copySort(`playlist:${p.id}`, `playlist:${id}`);
      });
    },
  });
}

/** Pide el nombre y crea una playlist con estas canciones, en este orden. */
export function playlistFromSongs(source: MusicSource, songs: Song[], suggestedName: string) {
  showSheet({
    kind: 'prompt',
    title: `Nueva playlist con ${songCount(songs.length)}`,
    placeholder: 'Nombre',
    initialValue: suggestedName,
    confirmLabel: 'Crear',
    onSubmit: (name) => create(source, name, songs),
  });
}

async function create(source: MusicSource, name: string, songs: Song[], prepare?: (id: string) => void) {
  const created = await source.createPlaylist(name, songs.map((s) => s.id));
  prepare?.(created.id);
  await invalidatePlaylists(source);
  closeSheet();
  showToast(`Playlist «${name}» creada`);
  router.push({ pathname: '/biblioteca/playlist/[id]', params: { id: created.id } });
}
