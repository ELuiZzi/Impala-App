import ImpalaPlayer from '../../modules/impala-player';
import { YOUTUBE_BLOCKED_TEXT, youtubeBlocked } from '@/api/youtube';
import { showToast } from '@/components/Toast';
import { playableUrl } from '@/platform/remoteAudio';
import { maybeServerSession, type MusicSource } from '@/sources';
import { toRequest, toSkip } from './onlinePlan';
import {
  dropFromQueue,
  isSavedQueue,
  needsAudio,
  playerState,
  type QueueEntry,
  setOnlineErrorHandler,
  setSongAudio,
  stopWithError,
  subscribePlayer,
  waitForAudio,
} from './store';
import { availableYoutubeUrl, youtubeVideoId } from './youtubeSong';

/**
 * Canciones guardadas sin descargar dentro de cualquier cola, mezcladas con las demás. Entran sin audio (el reproductor
 * se queda cargando en ellas) y aquí se pide un poco antes de que les toque. La que no se consigue se quita de la cola
 * con un aviso, así la música no se corta. Sin temporizadores: en segundo plano Android los pausa.
 */

/** Un enlace que falla se vuelve a pedir una vez; si falla otra vez antes de este tiempo, se salta. */
const RETRY_MS = 10 * 60_000;

let source: MusicSource | null = null;
let unsubscribe: (() => void) | null = null;
const inflight = new Set<string>();
const retried = new Map<string, number>();
let seen: { queue: QueueEntry[] | null; index: number; play: boolean } = { queue: null, index: -1, play: false };

/** Una vez por fuente, al conectar el reproductor. */
export function startOnlineQueue(s: MusicSource) {
  source = s;
  setOnlineErrorHandler(onError);
  unsubscribe ??= subscribePlayer(onChange);
}

function onChange() {
  const { queue, index, playWhenReady: play } = playerState();
  if (queue === seen.queue && index === seen.index && play === seen.play) return;
  seen = { queue, index, play };
  // En pausa no se pide nada: el enlace podría caducar antes de usarse.
  if (!source || !play || isSavedQueue()) return;
  for (const i of toRequest(queue, index, needsAudio)) void request(source, queue[i]);
}

async function request(s: MusicSource, song: QueueEntry, retry = false) {
  if (isCurrent(song.id)) waitForAudio();
  if (inflight.has(song.id)) return;
  inflight.add(song.id);
  const url = await availableYoutubeUrl(s, youtubeVideoId(song.id)!, retry).catch(() => null);
  inflight.delete(song.id);
  if (source !== s) return;
  if (url) await setSongAudio(song.id, playableUrl(url));
  else await unavailable(s, song.id);
}

const isCurrent = (id: string) => {
  const { queue, index } = playerState();
  return queue[index]?.id === id;
};

async function unavailable(s: MusicSource, id: string) {
  const { queue, index } = playerState();
  const from = isCurrent(id) ? index : queue.findIndex((e, i) => i > index && e.id === id);
  if (from < 0) return; // ya se quitó o quedó atrás
  const online = ImpalaPlayer.getNetworkInfo().connected;
  const blocked = youtubeBlocked() && !maybeServerSession(s);
  const skip = toSkip(queue, from, needsAudio, !online || blocked);
  if (skip === 'keep') {
    // La última: si es la que suena, se queda ahí con el motivo (reproducir vuelve a intentarlo).
    if (from === index) await stopWithError(!online ? 'Sin conexión: esta canción no está descargada' : youtubeBlocked() ? YOUTUBE_BLOCKED_TEXT : 'YouTube no entregó el audio. Prueba más tarde.');
    return;
  }
  const why = online ? 'YouTube no entrega su audio ahora' : 'no hay conexión';
  showToast(skip.count === 1 ? `Se salta «${queue[from].title}»: ${why}` : `Se saltan ${skip.count} canciones sin descargar: ${why}`, 'play-skip-forward-outline');
  await dropFromQueue(skip.from, skip.count);
}

/** Falló una canción de YouTube que ya tenía enlace (caducó o YouTube lo rechaza). */
function onError(song: QueueEntry) {
  const s = source;
  if (!s) return;
  if (Date.now() - (retried.get(song.id) ?? 0) < RETRY_MS) return void unavailable(s, song.id);
  retried.set(song.id, Date.now());
  void request(s, song, true);
}
