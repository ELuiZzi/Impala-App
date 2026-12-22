import { QueryObserver } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { queryClient } from '@/api/queryClient';
import { cancelYoutubeJob, downloadedSong, downloadsQuery, isActive, localItem, requestDownloads, type YoutubeJob } from '@/api/youtube';
import { cancelLocal, enqueueLocal, localJobs, localJobSongId, subscribeLocalJobs } from '@/api/youtubeLocal';
import { findInLibrary } from '@/api/youtubeMatch';
import { showToast } from '@/components/Toast';
import { downloadSongs } from '@/offline/store';
import { youtubeResultOf, youtubeVideoId } from '@/player/youtubeSong';
import { maybeServerSession, type MusicSource, type Song } from '@/sources';
import { isSaved, replaceSaved } from './replace';

/**
 * Descargar canciones guardadas sin descargar. Vigila las descargas de YouTube de la fuente, se pidan desde donde se
 * pidan (también las que el servidor terminó con la app cerrada): al acabar la de una canción guardada, la copia
 * descargada ocupa su lugar (replace.ts).
 */

/** Tras descargarse, lo que se espera a que Navidrome la indexe. */
const INDEX_TRIES = 40;
const INDEX_WAIT_MS = 2000;
const LOOKUPS_AT_ONCE = 4;
const SERVER_BATCH = 100;

let source: MusicSource | null = null;
let stop: (() => void) | null = null;
let refresh: () => Promise<unknown> = async () => {};
let jobs: YoutubeJob[] = [];
/** Pedidas, mientras se mira si ya las tienes (aún sin descarga). */
let asking = new Set<string>();
/** Trabajos ya tratados: la lista los sigue trayendo un tiempo. */
const settled = new Set<string>();
/** Lo que se pidió desde aquí y aún no terminó, para el aviso del final. */
let batch = { left: new Set<string>(), done: [] as string[], failed: [] as string[], error: '' };
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

const idOf = (job: YoutubeJob) => `yt:${job.videoId}`;
const activeJob = (id: string) => jobs.find((j) => idOf(j) === id && isActive(j));

/** También mientras el servidor la indexa, ya descargada pero aún sin cambiar. */
export const isDownloadingSaved = (id: string) => batch.left.has(id) || !!activeJob(id);
/** Si YouTube pidió una pausa, hasta cuándo esperan estas canciones. */
export const savedWaitingUntil = (ids: string[]) => ids.reduce((until, id) => Math.max(until, activeJob(id)?.waitingUntil ?? 0), 0);

export function useSavedDownloads<T>(selector: () => T): T {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  }, selector);
}

/** Una vez por fuente, al conectar el reproductor. */
export function startSavedDownloads(s: MusicSource) {
  if (source === s) return;
  stop?.();
  source = s;
  jobs = [];
  asking = new Set();
  batch = { left: new Set(), done: [], failed: [], error: '' };
  const session = maybeServerSession(s);
  if (session && s.capabilities.youtube) {
    const observer = new QueryObserver(queryClient, downloadsQuery(s, session));
    stop = observer.subscribe((r) => r.data && onJobs(s, r.data));
    refresh = () => observer.refetch();
  } else if (s.kind === 'local') {
    stop = subscribeLocalJobs(() => onJobs(s, localJobs()));
    refresh = async () => {};
  } else {
    stop = null;
  }
  changed();
}

function onJobs(s: MusicSource, list: YoutubeJob[]) {
  if (source !== s) return;
  jobs = list;
  for (const job of list) {
    if (isActive(job) || settled.has(job.id)) continue;
    const id = idOf(job);
    if (job.status !== 'done') {
      settled.add(job.id);
      if (!activeJob(id)) finish(id, job.status === 'cancelled' ? null : (job.error ?? 'No se pudo descargar'));
    } else if (isSaved(s, id) || batch.left.has(id)) {
      settled.add(job.id);
      void take(s, job);
    }
  }
  changed();
}

/** La descarga terminó: la canción de la biblioteca ocupa el lugar de la guardada. */
async function take(s: MusicSource, job: YoutubeJob) {
  const id = idOf(job);
  try {
    const song = await songOf(s, job);
    if (song) await own(s, id, song);
    else if (!activeJob(id)) finish(id, 'La biblioteca aún no la muestra');
  } catch (e) {
    finish(id, e instanceof Error ? e.message : 'No se pudo cambiar por la descargada');
  }
}

async function songOf(s: MusicSource, job: YoutubeJob): Promise<Song | null> {
  const session = maybeServerSession(s);
  if (!session) {
    const songId = localJobSongId(job.id);
    return songId ? s.getSong(songId) : null;
  }
  for (let i = 0; i < INDEX_TRIES && source === s; i++) {
    const song = await downloadedSong(session, job.id).catch(() => null);
    if (song) return song;
    await new Promise((r) => setTimeout(r, INDEX_WAIT_MS));
  }
  return null;
}

async function own(s: MusicSource, id: string, song: Song) {
  await replaceSaved(s, id, song);
  // Con servidor, «Descargar» también la deja en el teléfono, como con cualquier otra canción.
  if (batch.left.has(id) && s.capabilities.offlineDownloads) downloadSongs(s, [song]);
  finish(id);
}

/** `error`: undefined si se descargó, null si se canceló. */
function finish(id: string, error?: string | null) {
  if (!batch.left.delete(id)) return;
  if (error === undefined) batch.done.push(id);
  else if (error) {
    batch.failed.push(id);
    batch.error = error;
  }
  changed();
  if (batch.left.size > 0) return;
  const { done, failed } = batch;
  if (failed.length > 0) {
    const some = done.length > 0 ? `${count(done.length, 'descargada')}, ` : '';
    showToast(`${some}${failed.length === 1 ? '1 no se pudo descargar' : `${failed.length} no se pudieron descargar`}: ${batch.error}`, 'alert-circle-outline');
  } else if (done.length > 0) {
    showToast(count(done.length, 'descargada'));
  }
  batch = { left: new Set(), done: [], failed: [], error: '' };
}

const count = (n: number, what: string) => (n === 1 ? `1 canción ${what}` : `${n} canciones ${what}s`);

/** Descarga las guardadas de la lista. Las que ya tienes se cambian por tu copia sin descargar nada. */
export async function downloadSaved(s: MusicSource, songs: Song[]) {
  const fresh = [...new Map(songs.map((song) => [song.id, song])).values()].filter((song) => youtubeVideoId(song.id) && !isDownloadingSaved(song.id));
  if (fresh.length === 0 || source !== s) return;
  fresh.forEach((song) => {
    asking.add(song.id);
    batch.left.add(song.id);
  });
  changed();
  const missing: Song[] = [];
  const pending = [...fresh];
  const lookup = async () => {
    for (let song = pending.shift(); song; song = pending.shift()) {
      const result = youtubeResultOf(song, youtubeVideoId(song.id)!);
      const mine = await findInLibrary(s, result).catch(() => null);
      if (!mine) missing.push(song);
      else await own(s, song.id, mine).catch((e) => finish(song.id, e instanceof Error ? e.message : 'No se pudo cambiar por la tuya'));
    }
  };
  await Promise.all(Array.from({ length: LOOKUPS_AT_ONCE }, lookup));
  // Canceladas mientras se buscaban.
  const wanted = missing.filter((song) => asking.has(song.id));
  wanted.sort((a, b) => fresh.indexOf(a) - fresh.indexOf(b));
  const results = wanted.map((song) => youtubeResultOf(song, youtubeVideoId(song.id)!));
  try {
    const session = maybeServerSession(s);
    if (source !== s || results.length === 0) return;
    if (!session) return void enqueueLocal(results.map(localItem));
    for (let i = 0; i < results.length; i += SERVER_BATCH) await requestDownloads(session, results.slice(i, i + SERVER_BATCH));
    await refresh();
  } catch (e) {
    const message = e instanceof Error ? e.message : 'No se pudo descargar';
    wanted.forEach((song) => !activeJob(song.id) && finish(song.id, message));
  } finally {
    fresh.forEach((song) => asking.delete(song.id));
    changed();
  }
}

export async function cancelSaved(s: MusicSource, ids: string[]) {
  const active = ids.flatMap((id) => activeJob(id) ?? []);
  ids.forEach((id) => {
    if (asking.delete(id) || !activeJob(id)) finish(id, null);
  });
  changed();
  const session = maybeServerSession(s);
  if (!session) return cancelLocal(active.map((j) => j.id));
  await Promise.all(active.map((j) => cancelYoutubeJob(session, j.id).catch(() => {})));
  await refresh();
}
