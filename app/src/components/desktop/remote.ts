import { showToast } from '@/components/Toast';
import { invoke } from '@/platform/web/tauri';
import { normalize, pickByArtist, pickRemote, remoteKind, splitByArtist } from '@/player/remotePick';
import { next, pause, play, playerReady, playSongs, previous, togglePlay } from '@/player/store';
import type { MusicSource, Song } from '@/sources';

/**
 * Órdenes de otros programas (p. ej. el asistente de voz): `impala-desktop.exe --impala-cmd play --query "…"`.
 * Rust las guarda en una cola (desktop/src-tauri/src/remote.rs) y avisa con window.__impalaRemote; aquí se
 * recogen y se cumplen de una en una. Ver docs/ordenes-externas.md.
 */
export type RemoteCommand = { cmd: string; query?: string | null; type?: string | null };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Al arrancar la app con una orden, el reproductor tarda un poco en conectar con la fuente. */
async function untilReady(timeoutMs = 20_000) {
  const end = Date.now() + timeoutMs;
  while (!playerReady() && Date.now() < end) await wait(200);
  return playerReady();
}

async function artistSongs(source: MusicSource, id: string): Promise<Song[]> {
  const artist = await source.getArtist(id);
  const albums = await Promise.all((artist.album ?? []).slice(0, 30).map((a) => source.getAlbum(a.id).catch(() => null)));
  return albums.flatMap((a) => a?.song ?? []);
}

async function playQuery(source: MusicSource, query: string, type?: string | null) {
  const only = remoteKind(type);
  const [found, playlists] = await Promise.all([
    source.search(query, { songCount: 50, albumCount: 20, artistCount: 20 }),
    source.getPlaylists().catch(() => []),
  ]);
  let pick = pickRemote(query, { ...found, playlists }, only);
  // "X de Y": la canción o el álbum X del artista Y, si el texto entero no era ya un nombre exacto.
  if (pick?.kind === 'artista' || pick?.kind === 'cancion' || !pick) {
    const exact = pick && normalize(pick.kind === 'cancion' ? pick.item.title : pick.item.name) === normalize(query);
    for (const [title, artist] of exact ? [] : splitByArtist(query)) {
      const byArtist = pickByArtist(title, artist, { ...(await source.search(title, { songCount: 50, albumCount: 20 })), playlists: [] }, only);
      if (byArtist) {
        pick = byArtist;
        break;
      }
    }
  }
  if (!pick) {
    showToast(`No encontré «${query}»`, 'search');
    return;
  }
  switch (pick.kind) {
    case 'playlist': {
      const songs = (await source.getPlaylist(pick.item.id)).entry ?? [];
      await playSongs(songs, 0);
      showToast(`Playlist ${pick.item.name}`, 'musical-notes');
      break;
    }
    case 'artista': {
      // Todo el artista, mezclado.
      await playSongs(await artistSongs(source, pick.item.id), 0, { shuffle: true });
      showToast(pick.item.name, 'person');
      break;
    }
    case 'album': {
      await playSongs((await source.getAlbum(pick.item.id)).song ?? [], 0);
      showToast(`Álbum ${pick.item.name}`, 'disc');
      break;
    }
    case 'cancion': {
      // La elegida y detrás las demás que encontró la búsqueda.
      const songs = pick.songs.includes(pick.item) ? pick.songs : [pick.item, ...pick.songs];
      await playSongs(songs, songs.indexOf(pick.item));
      showToast(pick.item.title, 'musical-note');
      break;
    }
  }
}

async function runOne(source: MusicSource, c: RemoteCommand) {
  switch (c.cmd) {
    case 'play':
      if (!(await untilReady())) return;
      if (c.query) await playQuery(source, c.query, c.type);
      else await play();
      return;
    case 'resume':
      return play();
    case 'pause':
    case 'stop':
      return pause();
    case 'toggle':
      return togglePlay();
    case 'next':
      return next();
    case 'prev':
    case 'previous':
      return previous();
    default:
      showToast(`Orden desconocida: ${c.cmd}`, 'alert-circle');
  }
}

let running = false;

/** Recoge las órdenes que esperan en Rust y las cumple en orden (sin pisarse si llegan varias seguidas). */
export async function drainRemoteCommands(source: MusicSource) {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const batch = await invoke<RemoteCommand[]>('remote_take').catch(() => []);
      if (batch.length === 0) break;
      for (const c of batch) {
        try {
          await runOne(source, c);
        } catch (e) {
          showToast(`No se pudo: ${e instanceof Error ? e.message : String(e)}`, 'alert-circle');
        }
      }
    }
  } finally {
    running = false;
  }
}
