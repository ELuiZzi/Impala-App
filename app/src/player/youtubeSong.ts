import { router } from 'expo-router';
import ImpalaPlayer from '../../modules/impala-player';
import { ensureInLibrary, youtubePreviewSource } from '@/api/youtube';
import type { YoutubeResult } from '@/api/ytmusic';
import { DEVICE } from '@/components/device';
import { showToast } from '@/components/Toast';
import { setFavorite } from '@/library/favorites';
import { playableUrl } from '@/platform/remoteAudio';
import { maybeServerSession, type MusicSource, type Song } from '@/sources';
import { previewUrlOf } from './preview';
import { playSongs } from './store';

/**
 * Una canción de YouTube en el reproductor principal (pantalla completa, notificación, cola), sin tenerla en la
 * biblioteca: suena como pista «externa» (`yt:<videoId>`, sin escuchas ni scrobbles, igual que los episodios). El audio
 * se pide desde el equipo (como la vista previa) y, si no se puede, al servidor. `positionMs`: para seguir donde iba la
 * vista previa.
 */
export async function playYoutubeSong(source: MusicSource, result: YoutubeTrack, positionMs = 0, open = true) {
  // Si ya sonaba en la vista previa, el mismo audio: sin volver a pedirlo y con lo descargado en caché.
  const previewed = previewUrlOf(result.id);
  // La vista previa suena a velocidad normal: si hay sped up / slowed, entra poco a poco en vez de saltar de golpe.
  if (previewed) await ImpalaPlayer.easeInTuning(`yt:${result.id}`).catch(() => {});
  const url = previewed ?? (await resolveYoutubeUrl(source, result.id));
  if (!url) {
    showToast('No se pudo reproducir la canción de YouTube', 'alert-circle-outline');
    return false;
  }
  await playSongs([youtubeSongOf(result, url)], 0, { startPositionMs: positionMs });
  if (open) router.push('/reproduciendo');
  return true;
}

type YoutubeTrack = Pick<YoutubeResult, 'id' | 'title' | 'artist' | 'album' | 'thumbnail' | 'durationSec'>;

/** El audio de un video: pedido desde el equipo y, si no se puede, el que reenvía el servidor (null sin ninguno). */
export async function resolveYoutubeUrl(source: MusicSource, videoId: string): Promise<string | null> {
  const audio = youtubePreviewSource(maybeServerSession(source), videoId);
  try {
    return await audio.direct(false);
  } catch (err) {
    audio.onDirectFailed?.(err);
    return audio.server;
  }
}

/** La pista `yt:<videoId>` para el reproductor. */
export const youtubeSongOf = (result: YoutubeTrack, url: string): Song => ({
  id: `yt:${result.id}`,
  title: result.title,
  artist: result.artist ?? undefined,
  album: result.album ?? undefined,
  coverArt: result.thumbnail ?? undefined,
  duration: result.durationSec ?? undefined,
  streamUrl: playableUrl(url),
});

/** Lo que el reproductor sabe de una pista `yt:` como resultado de YouTube (para descargarla, añadirla a una playlist…). */
export function youtubeResultOf(song: Pick<Song, 'title' | 'artist' | 'album' | 'coverArt' | 'duration'>, videoId: string): YoutubeResult {
  return {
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
}

/** El videoId de una pista `yt:…` (o null). */
export const youtubeVideoId = (id: string | null | undefined) => (id?.startsWith('yt:') ? id.slice(3) : null);

/** Botón «descargar» del reproductor con una canción de YouTube: a la biblioteca (al teléfono o al servidor). */
export function downloadYoutubeSong(source: MusicSource, song: Pick<Song, 'title' | 'artist' | 'album' | 'coverArt' | 'duration'>, videoId: string) {
  const where = source.kind === 'local' ? `el ${DEVICE}` : 'el servidor';
  showToast(`Descargando «${song.title}» en ${where}`, 'cloud-download-outline');
  const result = youtubeResultOf(song, videoId);
  ensureInLibrary(source, result)
    .then(() => showToast(`«${song.title}» está en tu biblioteca`))
    .catch((err) => showToast(err instanceof Error ? err.message : 'No se pudo descargar', 'alert-circle-outline'));
}

/** Estrella del reproductor con una canción de YouTube: se descarga a la biblioteca y se marca como favorita. */
export function favoriteYoutubeSong(source: MusicSource, song: Pick<Song, 'title' | 'artist' | 'album' | 'coverArt' | 'duration'>, videoId: string) {
  const where = source.kind === 'local' ? `el ${DEVICE}` : 'el servidor';
  showToast(`Descargando «${song.title}» en ${where}; se marcará como favorita al terminar`, 'cloud-download-outline');
  ensureInLibrary(source, youtubeResultOf(song, videoId))
    .then((saved) => setFavorite(source, saved, true))
    .then(() => showToast(`«${song.title}» está en tus favoritas`))
    .catch((err) => showToast(err instanceof Error ? err.message : 'No se pudo marcar como favorita', 'alert-circle-outline'));
}
