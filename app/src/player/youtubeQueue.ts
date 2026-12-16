import { findArtistId, getArtistPage, type YoutubeResult } from '@/api/ytmusic';
import { radio } from '@/discover/youtube';
import type { MusicSource } from '@/sources';
import { addToQueue, playerState, subscribePlayer } from './store';
import { buildMix, mainArtist } from './youtubeMix';
import { playYoutubeSong, resolveYoutubeUrl, youtubeSongOf } from './youtubeSong';

/**
 * Canciones de YouTube en el reproductor grande, seguidas de más: la mezcla de la canción (youtubeMix) o la lista de la
 * que salió (un álbum). El reproductor necesita el audio de cada pista al ponerla en la cola y el de YouTube se pide
 * una a una (1-2 s cada una): se tienen siempre AHEAD listas por delante y se añaden más a medida que suenan.
 * Si se pone otra cosa a sonar, la lista se abandona.
 */
const AHEAD = 3;

type Run = { token: number; source: MusicSource; pending: YoutubeResult[]; ids: Set<string>; filling: boolean };
let run: Run | null = null;
let tokens = 0;
let unsubscribe: (() => void) | null = null;

/**
 * Pone `first` en el reproductor grande y detrás `upcoming` (una lista ya conocida o una que se calcula mientras
 * suena la primera). false si el audio de la primera no se pudo conseguir.
 */
export async function playYoutubeQueue(source: MusicSource, first: YoutubeResult, upcoming: YoutubeResult[] | (() => Promise<YoutubeResult[]>), positionMs = 0) {
  const token = ++tokens;
  run = null;
  if (!(await playYoutubeSong(source, first, positionMs))) return false;
  if (token !== tokens) return true; // mientras tanto se eligió otra
  run = { token, source, pending: [], ids: new Set([`yt:${first.id}`]), filling: false };
  unsubscribe ??= subscribePlayer(() => void fill());
  const list = typeof upcoming === 'function' ? await upcoming().catch(() => []) : upcoming;
  if (run?.token !== token) return true;
  run.pending = list.filter((r) => r.id !== first.id);
  void fill();
  return true;
}

/** La mezcla de una canción (sus canciones y su radio) detrás de ella. */
export const playYoutubeMix = (source: MusicSource, seed: YoutubeResult) => playYoutubeQueue(source, seed, () => mixFor(seed));

async function mixFor(seed: YoutubeResult): Promise<YoutubeResult[]> {
  const name = (seed.artist ?? '').split(/,|&/)[0].trim();
  const [radioTracks, artistSongs] = await Promise.all([
    radio(seed.id).catch(() => []),
    name
      ? findArtistId(name)
          .then((id) => (id ? getArtistPage(id) : null))
          .then((page) => page?.artist.songs ?? [])
          .catch(() => [])
      : Promise.resolve([]),
  ]);
  const fromRadio: YoutubeResult[] = radioTracks.map((t) => ({
    kind: 'song',
    id: t.videoId,
    title: t.title,
    artist: t.artist,
    album: t.album,
    explicit: t.explicit,
    channel: null,
    durationSec: t.durationSec,
    views: null,
    thumbnail: t.thumbnail ?? `https://i.ytimg.com/vi/${t.videoId}/hqdefault.jpg`,
  }));
  // Solo las del artista de verdad: la página puede traer colaboraciones donde aparece de invitado.
  const main = mainArtist(seed.artist);
  return buildMix(seed, artistSongs.filter((s) => mainArtist(s.artist).includes(main) || !main), fromRadio);
}

/** Añade a la cola las siguientes hasta tener AHEAD por delante de la que suena. */
async function fill() {
  const r = run;
  if (!r || r.filling) return;
  const { queue, index } = playerState();
  const current = queue[index];
  // Otra cosa suena (se eligió otra canción, un álbum…): esta lista se acabó.
  if (!current || !r.ids.has(current.id)) {
    if (queue.length > 0) run = null;
    return;
  }
  const ahead = queue.length - 1 - index;
  if (ahead >= AHEAD || r.pending.length === 0) return;
  r.filling = true;
  try {
    while (run === r && r.pending.length > 0 && playerState().queue.length - 1 - playerState().index < AHEAD) {
      const next = r.pending.shift()!;
      const url = await resolveYoutubeUrl(r.source, next.id).catch(() => null);
      if (run !== r) return;
      if (!url) continue; // no se pudo: se salta
      r.ids.add(`yt:${next.id}`);
      await addToQueue([youtubeSongOf(next, url)]);
    }
  } finally {
    r.filling = false;
  }
}
