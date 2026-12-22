import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { localData } from '@/sources/localData';
import { localSource, refreshLocalLibrary } from '@/sources/local';
import type { Song } from '@/sources';
import ImpalaLibrary from '../../modules/impala-library';
import ImpalaPlayer from '../../modules/impala-player';
import { audioStream, resetVisitor } from './innertube';
import { troubleOf } from './downloadTrouble';
import { findInLibrary } from './youtubeMatch';
import type { YoutubeJob } from './youtube';

/**
 * Descargas de YouTube al propio teléfono (modo local, sin servidor): la cola vive aquí, en memoria, y cada
 * canción la descarga el módulo nativo (audio m4a de YouTube → MP4 con etiquetas y carátula → Music/Impala).
 * Sigue al salir de la pantalla, pero no sobrevive a que se cierre la app (no hay servicio en primer plano).
 */

/** Lo que se sabe de la canción antes de descargarla; con `album` (descarga de un álbum) va tal cual a los tags. */
export type LocalDownloadItem = {
  videoId: string;
  title: string;
  artist: string | null;
  album?: string | null;
  albumArtist?: string | null;
  trackNumber?: number | null;
  year?: number | null;
  durationSec?: number | null;
  /** Carátula preferida (la del álbum o la miniatura de YouTube Music). */
  cover?: string | null;
};

/** Una pausa corta entre canciones de una tanda: YouTube bloquea antes a quien descarga muy seguido. */
const PACE_MS: [number, number] = [1500, 3500];
const MAX_FINISHED = 60;

// --- Que la cola nunca se quede parada ---------------------------------------------------------------
// Antes, si un paso de una descarga no terminaba nunca (una conexión colgada, la biblioteca tardando), la cola entera
// esperaba para siempre y había que cerrar la app. Ahora cada paso tiene un límite, la descarga nativa se vigila por
// su progreso y, si YouTube frena o no hay conexión, la cola se pausa y sigue sola en vez de fallar canción tras canción.

/** Sin progreso de la descarga nativa durante este tiempo: se corta y se reintenta. */
const STALL_MS = 90_000;
/** Buscar si ya está en el teléfono y releer la biblioteca: si tardan más, se sigue sin esperar. */
const STEP_TIMEOUT_MS = 30_000;
/** Pausas cuando YouTube frena (403/429, «confirma que no eres un bot»): 1, 3, 10 y 30 min; después, error. */
const COOLDOWN_MS = [1, 3, 10, 30].map((min) => min * 60_000);
/** Sin conexión: se revisa cada tanto y se sigue en cuanto vuelve (como mucho 6 h por canción). */
const OFFLINE_CHECK_MS = 10_000;
const MAX_OFFLINE_MS = 6 * 60 * 60_000;
/** Con conexión pero fallando la red de YouTube (conexión colgada, DNS…): reintentos antes de dar la canción por fallida. */
const NETWORK_RETRIES = 4;
/** Si la cola dice estar trabajando pero no hizo nada en este tiempo, se considera atascada y se arranca de nuevo. */
const WORKER_STALE_MS = 5 * 60_000;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e)),
    );
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const online = () => {
  try {
    return ImpalaPlayer.getNetworkInfo().connected;
  } catch {
    return true;
  }
};

let jobs: YoutubeJob[] = [];
const items = new Map<string, LocalDownloadItem>();
const queue: string[] = [];
const cancelled = new Set<string>();
const songIds = new Map<string, string>();
const waiters = new Map<string, { resolve: (songId: string) => void; reject: (e: Error) => void }[]>();
const listeners = new Set<() => void>();
let working = false;
/** Cada arranque de la cola tiene su número: una cola atascada que despierte tarde ya no toca nada. */
let worker = 0;
/** Cuándo la cola hizo algo por última vez (para detectar que se atascó). */
let lastActivity = 0;
const lastProgress = new Map<string, number>();
/**
 * Cuándo se puede volver a pedir una URL a YouTube. La pausa de seguridad separa esas peticiones, no las descargas:
 * mientras una canción se baja y se guarda, la pausa de la siguiente ya va corriendo.
 */
let nextPlayerAt = 0;
/** La que se está descargando ahora (sigue siendo la primera de la cola mientras tanto). */
let activeId: string | null = null;
let progressSub: { remove(): void } | null = null;

const isActive = (j: YoutubeJob) => j.status === 'queued' || j.status === 'downloading' || j.status === 'processing';

function update(id: string, patch: Partial<YoutubeJob>) {
  jobs = jobs.map((j) => (j.id === id ? { ...j, ...patch } : j));
  listeners.forEach((l) => l());
  if (patch.status && !isActive({ ...jobs.find((j) => j.id === id)!, ...patch })) settle(id, patch);
}

function settle(id: string, patch: Partial<YoutubeJob>) {
  const list = waiters.get(id) ?? [];
  waiters.delete(id);
  const songId = songIds.get(id);
  for (const w of list) {
    if (patch.status === 'done' && songId) w.resolve(songId);
    else w.reject(new Error(patch.status === 'cancelled' ? 'Descarga cancelada' : (patch.error ?? 'No se pudo descargar')));
  }
}

function listen() {
  if (!progressSub) AppState.addEventListener('change', (state) => state === 'active' && resumeLocalDownloads());
  progressSub ??= ImpalaLibrary.addListener('onDownload', (e) => {
    const job = jobs.find((j) => j.id === e.jobId);
    if (!job || !isActive(job) || cancelled.has(job.id)) return;
    lastProgress.set(job.id, Date.now());
    if (e.stage === 'processing') update(job.id, { status: 'processing', progress: 0.99 });
    else update(job.id, { status: 'downloading', progress: Math.min(0.98, e.progress) });
  });
}

const newId = () => `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Encola canciones; las que ya se están descargando no se repiten. Devuelve los trabajos (nuevos o existentes). */
export function enqueueLocal(list: LocalDownloadItem[]): YoutubeJob[] {
  listen();
  const result: YoutubeJob[] = [];
  const added: YoutubeJob[] = [];
  for (const item of list) {
    const existing = jobs.find((j) => j.videoId === item.videoId && isActive(j));
    if (existing) {
      result.push(existing);
      continue;
    }
    const job: YoutubeJob = { id: newId(), videoId: item.videoId, title: item.title, artist: item.artist, status: 'queued', progress: 0 };
    items.set(job.id, item);
    queue.push(job.id);
    added.push(job);
    result.push(job);
  }
  // Las más recientes primero (como la lista del servidor); se olvidan las terminadas más antiguas.
  const finished = jobs.filter((j) => !isActive(j));
  for (const old of finished.slice(MAX_FINISHED)) {
    items.delete(old.id);
    songIds.delete(old.id);
  }
  jobs = [...added.reverse(), ...jobs.filter((j) => isActive(j) || finished.indexOf(j) < MAX_FINISHED)];
  listeners.forEach((l) => l());
  void drain();
  return result;
}

export function cancelLocal(ids: string[]) {
  for (const id of ids) {
    const job = jobs.find((j) => j.id === id);
    if (!job || !isActive(job)) continue;
    cancelled.add(id);
    const at = queue.indexOf(id);
    // La que se está descargando sigue en la cola (la primera) hasta terminar: a esa la corta el módulo nativo.
    if (id === activeId) {
      ImpalaLibrary.cancelDownload(id);
    } else if (at >= 0) {
      queue.splice(at, 1);
      update(id, { status: 'cancelled' });
    } else {
      ImpalaLibrary.cancelDownload(id);
    }
  }
}

/** Espera a que termine la descarga y devuelve el id de la canción ya en la biblioteca local. */
export function waitForLocalJob(id: string): Promise<string> {
  const job = jobs.find((j) => j.id === id);
  if (job?.status === 'done' && songIds.has(id)) return Promise.resolve(songIds.get(id)!);
  if (job && !isActive(job)) return Promise.reject(new Error(job.error ?? 'No se pudo descargar'));
  return new Promise((resolve, reject) => waiters.set(id, [...(waiters.get(id) ?? []), { resolve, reject }]));
}

/** La canción de una descarga terminada. */
export const localJobSongId = (jobId: string) => songIds.get(jobId) ?? null;

/** Avisa de cada cambio en la cola (progreso incluido); devuelve la función para dejar de escuchar. */
export function subscribeLocalJobs(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const localJobs = (): YoutubeJob[] => jobs;

export function useLocalYoutubeJobs(): YoutubeJob[] {
  return useSyncExternalStore(subscribeLocalJobs, localJobs);
}

/** "AC/DC - Back In Black?" → "AC_DC - Back In Black" (válido en FAT/exFAT de las tarjetas SD). */
const fileName = (artist: string, title: string) =>
  `${artist} - ${title}`
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]/g, '_')
    .replace(/[<>:"|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.\-–—•]+|[\s.\-–—•]+$/g, '')
    .slice(0, 150) || 'YouTube';

/** Carátula grande: las de YouTube Music llevan "=w120-h120"; para los videos, la miniatura de mayor tamaño. */
function coverUrls(item: LocalDownloadItem): string[] {
  const urls: string[] = [];
  const music = item.cover && !item.cover.includes('i.ytimg.com');
  if (music) urls.push(/=w\d+-h\d+/.test(item.cover!) ? item.cover!.replace(/=w\d+-h\d+/, '=w1200-h1200') : item.cover!);
  urls.push(`https://i.ytimg.com/vi/${item.videoId}/maxresdefault.jpg`);
  if (item.cover && !music) urls.push(item.cover);
  urls.push(`https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`);
  return [...new Set(urls)];
}

/** Arranca la cola si no está trabajando, o si lo está pero lleva demasiado sin hacer nada (atascada). */
function drain() {
  if (working && Date.now() - lastActivity < WORKER_STALE_MS) return;
  void run(++worker);
}

/** También al volver a la app: si la cola se quedó atascada mientras estaba en segundo plano, sigue. */
export function resumeLocalDownloads() {
  if (queue.length > 0) drain();
}

async function run(me: number) {
  working = true;
  lastActivity = Date.now();
  const alive = () => me === worker;
  let cooldowns = 0;
  /** Reintentos por fallos de conexión de la canción actual (con conexión, como mucho NETWORK_RETRIES). */
  let netRetries = 0;
  try {
    while (alive() && queue.length > 0) {
      const id = queue[0];
      const item = items.get(id);
      if (!item || cancelled.has(id)) {
        queue.shift();
        continue;
      }
      lastActivity = Date.now();
      try {
        activeId = id;
        await download(id, item);
        activeId = null;
        cooldowns = 0;
        netRetries = 0;
        queue.shift();
      } catch (err) {
        // Ya no se descarga: durante la pausa, cancelarla la quita de la cola como a cualquier otra.
        activeId = null;
        if (!alive()) return;
        const code = (err as { code?: string })?.code;
        if (cancelled.has(id) || code === 'ERR_CANCELLED') {
          queue.shift();
          update(id, { status: 'cancelled' });
        } else if (troubleOf(err) === 'youtube' && cooldowns < COOLDOWN_MS.length) {
          // YouTube frenó: se espera (la canción sigue la primera de la cola) y se reintenta.
          await pause(COOLDOWN_MS[cooldowns++], me);
          continue;
        } else if (!online() || (troubleOf(err) === 'network' && netRetries < NETWORK_RETRIES)) {
          if (online()) netRetries++;
          if (!(await waitForConnection(id, me))) {
            queue.shift();
            netRetries = 0;
            update(id, { status: 'error', error: 'Sin conexión durante demasiado tiempo' });
          }
          continue;
        } else {
          // Esta canción no se pudo (o YouTube siguió frenando tras todas las pausas): la siguiente empieza de cero.
          netRetries = 0;
          cooldowns = 0;
          queue.shift();
          update(id, { status: 'error', error: err instanceof Error ? err.message : 'No se pudo descargar' });
        }
      } finally {
        if (activeId === id) activeId = null;
        if (queue[0] !== id) cancelled.delete(id);
        lastProgress.delete(id);
      }
    }
  } finally {
    if (alive()) working = false;
  }
}

/** Pausa la cola `ms`: las que esperan muestran hasta cuándo («En pausa: YouTube pidió esperar»). */
async function pause(ms: number, me: number) {
  const until = Date.now() + ms;
  for (const id of queue) if (!cancelled.has(id)) update(id, { status: 'queued', progress: 0, waitingUntil: until });
  while (me === worker && Date.now() < until && queue.length > 0) {
    lastActivity = Date.now();
    await sleep(Math.min(5_000, until - Date.now()));
  }
  for (const id of queue) update(id, { waitingUntil: null });
}

/** Espera a que vuelva la conexión (true) o se rinde tras MAX_OFFLINE_MS (false). */
async function waitForConnection(id: string, me: number): Promise<boolean> {
  const since = Date.now();
  update(id, { status: 'queued', progress: 0, error: online() ? 'Reintentando…' : 'Esperando conexión…' });
  do {
    lastActivity = Date.now();
    await sleep(OFFLINE_CHECK_MS);
    if (me !== worker || cancelled.has(id)) return true;
  } while (!online() && Date.now() - since < MAX_OFFLINE_MS);
  update(id, { error: undefined });
  return online();
}

async function download(id: string, item: LocalDownloadItem) {
  const title = item.title.trim() || 'Sin título';
  const artist = item.artist?.trim() || 'Artista desconocido';
  update(id, { status: 'downloading', progress: 0, title, artist });

  // Ya está en el teléfono (otra descarga, o copiada a mano): no se duplica.
  const existing: Song | null = await withTimeout(
    findInLibrary(localSource, { title, artist, durationSec: item.durationSec ?? null }),
    STEP_TIMEOUT_MS,
    'La biblioteca tardó demasiado',
  ).catch(() => null);
  if (existing) {
    songIds.set(id, existing.id);
    return update(id, { status: 'done', progress: 1, duplicate: true });
  }

  for (let attempt = 0; ; attempt++) {
    if (cancelled.has(id)) throw Object.assign(new Error('Descarga cancelada'), { code: 'ERR_CANCELLED' });
    const wait = nextPlayerAt - Date.now();
    if (wait > 0) await sleep(wait);
    if (cancelled.has(id)) throw Object.assign(new Error('Descarga cancelada'), { code: 'ERR_CANCELLED' });
    nextPlayerAt = Date.now() + PACE_MS[0] + Math.random() * (PACE_MS[1] - PACE_MS[0]);
    const stream = await audioStream(item.videoId);
    if (!stream.mimeType.startsWith('audio/mp4')) throw new Error('YouTube no ofreció audio m4a para este video');
    if (cancelled.has(id)) throw Object.assign(new Error('Descarga cancelada'), { code: 'ERR_CANCELLED' });
    try {
      lastProgress.set(id, Date.now());
      const saved = await watchStall(id, ImpalaLibrary.downloadYoutube({
        jobId: id,
        url: stream.url,
        userAgent: stream.userAgent,
        contentLength: stream.contentLength,
        baseName: fileName(artist, title),
        folder: localData().downloadFolder,
        volume: localData().downloadVolume,
        title,
        artist,
        album: item.album ?? null,
        albumArtist: item.album ? (item.albumArtist ?? artist) : null,
        track: item.trackNumber ?? null,
        year: item.year ?? null,
        coverUrls: coverUrls(item),
      }));
      songIds.set(id, saved.id);
      // La biblioteca se relee ya (el aviso del índice de Android también llega, agrupado); si tarda, no frena la cola.
      await withTimeout(refreshLocalLibrary(), STEP_TIMEOUT_MS, 'La biblioteca tardó demasiado').catch(() => {});
      // La letra se busca ya, con conexión (queda guardada en el teléfono para cuando se escuche).
      void localSource.lyrics(saved.id).catch(() => {});
      return update(id, { status: 'done', progress: 1, file: saved.fileName });
    } catch (err) {
      // La URL no valió (403: PO token o identidad): una vez más con otra identidad.
      if (attempt === 0 && !cancelled.has(id) && /HTTP 403/.test(err instanceof Error ? err.message : '')) {
        resetVisitor();
        continue;
      }
      throw err;
    }
  }
}

/**
 * La descarga nativa avisa de su progreso; si deja de hacerlo STALL_MS (conexión colgada a medias), se corta y la cola
 * lo trata como un problema de conexión (reintenta en vez de quedarse esperando para siempre).
 */
function watchStall<T>(id: string, promise: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setInterval(() => {
      lastActivity = Date.now();
      if (Date.now() - (lastProgress.get(id) ?? Date.now()) < STALL_MS) return;
      clearInterval(timer);
      ImpalaLibrary.cancelDownload(id);
      reject(new Error('La descarga se quedó sin progreso (conexión colgada)'));
    }, 5_000);
    promise.then(
      (v) => (clearInterval(timer), resolve(v)),
      (e) => (clearInterval(timer), reject(e)),
    );
  });
}
