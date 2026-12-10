import { router } from 'expo-router';
import { ensureInLibrary, youtubePreviewSource } from '@/api/youtube';
import type { YoutubeResult } from '@/api/ytmusic';
import { DEVICE } from '@/components/device';
import { showToast } from '@/components/Toast';
import { playableUrl } from '@/platform/remoteAudio';
import { maybeServerSession, type MusicSource, type Song } from '@/sources';
import { playSongs } from './store';

/**
 * Una canción de YouTube en el reproductor principal (pantalla completa, notificación, cola), sin tenerla en la
 * biblioteca: suena como pista «externa» (`yt:<videoId>`, sin escuchas ni scrobbles, igual que los episodios). El audio
 * se pide desde el equipo (como la vista previa) y, si no se puede, al servidor. `positionMs`: para seguir donde iba la
 * vista previa.
 */
export async function playYoutubeSong(source: MusicSource, result: Pick<YoutubeResult, 'id' | 'title' | 'artist' | 'album' | 'thumbnail' | 'durationSec'>, positionMs = 0, open = true) {
  const audio = youtubePreviewSource(maybeServerSession(source), result.id);
  let url: string | null = null;
  try {
    url = await audio.direct(false);
  } catch (err) {
    audio.onDirectFailed?.(err);
    url = audio.server;
  }
  if (!url) {
    showToast('No se pudo reproducir la canción de YouTube', 'alert-circle-outline');
    return;
  }
  await playSongs(
    [
      {
        id: `yt:${result.id}`,
        title: result.title,
        artist: result.artist ?? undefined,
        album: result.album ?? undefined,
        coverArt: result.thumbnail ?? undefined,
        duration: result.durationSec ?? undefined,
        streamUrl: playableUrl(url),
      },
    ],
    0,
    { startPositionMs: positionMs },
  );
  if (open) router.push('/reproduciendo');
}

/** El videoId de una pista `yt:…` (o null). */
export const youtubeVideoId = (id: string | null | undefined) => (id?.startsWith('yt:') ? id.slice(3) : null);

/** Botón «descargar» del reproductor con una canción de YouTube: a la biblioteca (al teléfono o al servidor). */
export function downloadYoutubeSong(source: MusicSource, song: Pick<Song, 'title' | 'artist' | 'album' | 'coverArt' | 'duration'>, videoId: string) {
  const where = source.kind === 'local' ? `el ${DEVICE}` : 'el servidor';
  showToast(`Descargando «${song.title}» en ${where}`, 'cloud-download-outline');
  const result: YoutubeResult = {
    kind: 'song',
    id: videoId,
    title: song.title,
    artist: song.artist ?? null,
    album: song.album ?? null,
    explicit: false,
    channel: null,
    durationSec: song.duration ?? null,
    views: null,
    thumbnail: song.coverArt ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  };
  ensureInLibrary(source, result)
    .then(() => showToast(`«${song.title}» está en tu biblioteca`))
    .catch((err) => showToast(err instanceof Error ? err.message : 'No se pudo descargar', 'alert-circle-outline'));
}
