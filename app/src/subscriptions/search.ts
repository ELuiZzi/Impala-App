import { youtube } from '@/api/innertube';
import { type ChannelResult, parseChannels, parsePodcasts, type PodcastResult } from './channelResults';

/** Filtro «Canales» de la búsqueda de YouTube. */
const CHANNELS_ONLY = 'EgIQAg==';

/** Canales de YouTube con ese nombre, en el orden de YouTube (los oficiales suelen ir primero). */
export async function searchChannels(query: string, signal?: AbortSignal): Promise<ChannelResult[]> {
  return parseChannels(await youtube('search', { query, params: CHANNELS_ONLY }, signal, 'es'));
}

/** País de la tienda de Apple: el del teléfono (los podcasts en español salen mejor en MX que en US). */
function country(): string {
  try {
    const region = new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale).maximize().region;
    if (region && /^[A-Z]{2}$/.test(region)) return region;
  } catch {}
  return 'MX';
}

/** Podcasts con ese nombre, del directorio público de Apple Podcasts (trae el enlace RSS de cada uno). */
export async function searchPodcasts(query: string, signal?: AbortSignal): Promise<PodcastResult[]> {
  const url = `https://itunes.apple.com/search?media=podcast&entity=podcast&limit=15&country=${country()}&term=${encodeURIComponent(query)}`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Apple Podcasts respondió ${res.status}`);
  return parsePodcasts(await res.json());
}
