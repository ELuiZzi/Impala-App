import { File, Paths } from 'expo-file-system';
import { AppState } from 'react-native';
import type { MusicSource } from '@/sources';
import { resumeEpisodeTrack } from '@/subscriptions/playback';
import { decodeQueue, encodeQueue, needsNewWindow } from './savedQueue';
import {
  isEpisodeId,
  isSavedQueue,
  isYoutubeId,
  playerState,
  type PrepareSavedQueue,
  type QueueEntry,
  showSavedQueue,
  subscribePlayer,
} from './store';

/**
 * Recordar la cola al cerrar la app: al volver a abrirla (o si Android liberó el reproductor) aparece la misma
 * cola en pausa, en la canción y el segundo donde iba, y suena al pulsar reproducir. Dos archivos pequeños:
 * queue.json (la cola, compacta: se reescribe solo cuando cambia) y queue-pos.json (dónde iba, unos bytes).
 */

const QUEUE_FILE = new File(Paths.document, 'queue.json');
const POS_FILE = new File(Paths.document, 'queue-pos.json');
/** Mientras suena, la posición se guarda como mucho cada tanto (y siempre al pausar, cambiar de canción o salir). */
const POS_EVERY_MS = 15_000;

let source: MusicSource | null = null;
let sourceKey = '';
let unsubscribe: (() => void) | null = null;
let savedQueueRef: QueueEntry[] | null = null;
let savedStart = 0;
let queueTimer: ReturnType<typeof setTimeout> | null = null;
let lastPos = { index: -1, playing: false, at: 0 };

/** Empieza a guardar la cola de esta fuente. Una vez por fuente (al conectar el reproductor). */
export function startQueueSaving(s: MusicSource) {
  source = s;
  sourceKey = s.key.join(':');
  savedQueueRef = null;
  if (unsubscribe) return;
  const stopPlayer = subscribePlayer(onPlayerChange);
  const appState = AppState.addEventListener('change', (state) => {
    if (state !== 'active') {
      flushQueue();
      writePosition();
    }
  });
  unsubscribe = () => {
    stopPlayer();
    appState.remove();
  };
}

function onPlayerChange() {
  const s = playerState();
  // Una cola vacía no borra la guardada: también se vacía cuando Android libera el reproductor.
  if (!source || s.queue.length === 0) return;
  if (s.queue !== savedQueueRef || needsNewWindow(s.queue.length, savedStart, s.index)) scheduleQueue();
  const now = Date.now();
  if (s.index !== lastPos.index || s.playWhenReady !== lastPos.playing || now - lastPos.at >= POS_EVERY_MS) writePosition();
}

function scheduleQueue() {
  savedQueueRef = playerState().queue;
  if (queueTimer) return;
  // Al editar la cola llegan varios cambios seguidos: una sola escritura.
  queueTimer = setTimeout(flushQueue, 1000);
}

function flushQueue() {
  if (!queueTimer) return;
  clearTimeout(queueTimer);
  queueTimer = null;
  const s = playerState();
  if (!source || s.queue.length === 0) return;
  const file = encodeQueue(sourceKey, s.queue, s.index);
  savedStart = file.start;
  write(QUEUE_FILE, JSON.stringify(file));
}

function writePosition() {
  const s = playerState();
  if (!source || s.queue.length === 0) return;
  lastPos = { index: s.index, playing: s.playWhenReady, at: Date.now() };
  write(POS_FILE, JSON.stringify({ source: sourceKey, index: s.index, positionMs: Math.round(s.positionMs), shuffle: s.shuffle }));
}

function write(file: File, text: string) {
  try {
    file.writeSync(text);
  } catch (e) {
    console.warn('No se pudo guardar la cola', e);
  }
}

function read(file: File): unknown {
  try {
    return file.exists ? JSON.parse(file.textSync()) : null;
  } catch {
    return null;
  }
}

/** Si no hay nada en la cola, muestra la guardada (en pausa). Al abrir la app y al volver a ella. */
export function restoreSavedQueue() {
  const s = source;
  if (!s || playerState().queue.length > 0 || isSavedQueue()) return;
  const saved = decodeQueue(read(QUEUE_FILE), read(POS_FILE), sourceKey);
  if (!saved) return;
  if (showSavedQueue(saved.songs, saved.index, saved.positionMs, saved.shuffle, prepare)) {
    // Ya está guardada tal cual: no hace falta volver a escribirla.
    savedQueueRef = playerState().queue;
    savedStart = 0;
    lastPos = { index: saved.index, playing: false, at: Date.now() };
  }
}

/** Lo que hay que hacer con la cola guardada antes de que suene. */
const prepare: PrepareSavedQueue =
  async (queue, index, positionMs) => {
    const current = queue[index];
    // Un episodio: sabe reanudarse solo (y desde donde se quedó, que se guarda aparte).
    if (current && isEpisodeId(current.id) && (await resumeEpisodeTrack(current.id))) return null;
    const kept: QueueEntry[] = [];
    let newIndex = -1;
    for (let i = 0; i < queue.length; i++) {
      const entry = queue[i];
      let next: QueueEntry | null = entry;
      if (isYoutubeId(entry.id)) {
        next = { ...entry, streamUrl: undefined }; // su enlace caducó: onlineQueue.ts lo pide cuando le toca
      } else if (isEpisodeId(entry.id)) {
        next = null; // otros episodios: su enlace pudo caducar
      }
      if (!next) continue;
      if (newIndex < 0 && i >= index) newIndex = kept.length;
      kept.push(next);
    }
    return { queue: kept, index: newIndex < 0 ? Math.max(0, kept.length - 1) : newIndex };
  };
