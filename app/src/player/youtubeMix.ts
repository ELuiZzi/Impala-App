import type { YoutubeResult } from '../api/ytmusic';

/** "Beyoncé — HALO! (Live)" → "beyonce halo" (como fold de youtubeMatch; aquí sin dependencias, para las pruebas). */
const fold = (text: string | null | undefined) =>
  (text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s*[([][^)\]]*[)\]]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Lo que suena después de una canción de YouTube elegida en el buscador, para que no se quede repitiendo: primero
 * ARTIST_FIRST canciones del mismo artista y luego una mezcla de la radio de YouTube Music (canciones parecidas, del
 * mismo género) con más del artista: RADIO_RUN de la radio por cada una del artista.
 */
export const ARTIST_FIRST = 3;
const RADIO_RUN = 2;
export const MIX_MAX = 40;

/** El artista principal: YouTube Music junta los invitados con comas o «&» («Daft Punk, Pharrell Williams»). */
export const mainArtist = (artist: string | null | undefined) => fold((artist ?? '').split(/,|&| feat\.? | ft\.? /i)[0]);

const sameArtist = (a: string | null | undefined, main: string) => !!main && fold(a).includes(main);

export function buildMix(seed: Pick<YoutubeResult, 'id' | 'title' | 'artist'>, artistSongs: YoutubeResult[], radio: YoutubeResult[]): YoutubeResult[] {
  const main = mainArtist(seed.artist);
  // Sin repetir: ni la semilla ni la misma canción dos veces (otra versión, el video además del audio…).
  const seen = new Set<string>([seed.id, `t:${fold(seed.title)}|${main}`]);
  const fresh = (r: YoutubeResult) => {
    const keys = [r.id, `t:${fold(r.title)}|${mainArtist(r.artist)}`];
    if (keys.some((k) => seen.has(k))) return false;
    keys.forEach((k) => seen.add(k));
    return true;
  };
  // Las del artista: las de su página (las más escuchadas) y las que trae la radio de él.
  const fromArtist = [...artistSongs, ...radio.filter((r) => sameArtist(r.artist, main))].filter(fresh);
  const others = radio.filter((r) => !sameArtist(r.artist, main)).filter(fresh);

  const out = fromArtist.splice(0, ARTIST_FIRST);
  while ((fromArtist.length > 0 || others.length > 0) && out.length < MIX_MAX) {
    out.push(...others.splice(0, RADIO_RUN));
    out.push(...fromArtist.splice(0, 1));
  }
  return out.slice(0, MIX_MAX);
}
