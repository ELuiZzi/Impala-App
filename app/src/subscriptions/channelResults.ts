/**
 * Lectura de resultados de búsqueda para «Nueva suscripción»: canales de YouTube y podcasts de Apple.
 * Sin imports de valores: se prueba directamente con node --test.
 */

/** Un canal de YouTube encontrado por nombre. */
export type ChannelResult = {
  channelId: string;
  title: string;
  /** «@FaridDieckOficial», si YouTube lo da. */
  handle: string | null;
  /** «13,8 M de suscriptores», tal cual lo escribe YouTube. */
  subscribers: string | null;
  image: string | null;
  verified: boolean;
};

/** Un podcast encontrado por nombre (directorio de Apple Podcasts). */
export type PodcastResult = { feedUrl: string; title: string; author: string | null; image: string | null };

export const MAX_CHANNELS = 12;
export const MAX_PODCASTS = 6;

const text = (t: any): string => ((t?.runs ?? []).map((r: any) => r.text).join('') || t?.simpleText || '').trim();

const biggest = (thumbs: any[] | undefined): string | null => {
  const list = (thumbs ?? []).filter((t) => typeof t?.url === 'string');
  if (!list.length) return null;
  const url: string = [...list].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0].url;
  return url.startsWith('//') ? `https:${url}` : url;
};

/** «Artista - Topic» / «- Tema»: canal automático de YouTube Music, sin videos que seguir. */
const isTopic = (title: string) => / - (Topic|Tema|Thema|Sujet|Argomento|Tópico)$/i.test(title);

/**
 * Los canales de una respuesta de `search` (filtro «Canales»). YouTube pone el @usuario en
 * subscriberCountText y los suscriptores en videoCountText; los canales sin @usuario, al revés.
 */
export function parseChannels(response: any, max = MAX_CHANNELS): ChannelResult[] {
  const sections = response?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents ?? [];
  const out: ChannelResult[] = [];
  for (const section of sections) {
    for (const item of section?.itemSectionRenderer?.contents ?? []) {
      const c = item?.channelRenderer;
      const channelId: string | undefined = c?.channelId;
      const title = text(c?.title);
      if (!channelId?.startsWith('UC') || !title || isTopic(title)) continue;
      if (out.some((o) => o.channelId === channelId)) continue;
      const first = text(c.subscriberCountText);
      const second = text(c.videoCountText);
      const handle = first.startsWith('@') ? first : null;
      const subscribers = (handle ? second : first) || null;
      out.push({ channelId, title, handle, subscribers, image: biggest(c.thumbnail?.thumbnails), verified: !!c.ownerBadges?.length });
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** Los podcasts de una respuesta de la búsqueda de iTunes (solo los que tienen feed). */
export function parsePodcasts(response: any, max = MAX_PODCASTS): PodcastResult[] {
  const out: PodcastResult[] = [];
  for (const r of response?.results ?? []) {
    const feedUrl: unknown = r?.feedUrl;
    const title = typeof r?.collectionName === 'string' ? r.collectionName.trim() : '';
    if (typeof feedUrl !== 'string' || !/^https?:\/\//.test(feedUrl) || !title) continue;
    if (out.some((o) => o.feedUrl === feedUrl)) continue;
    out.push({ feedUrl, title, author: r.artistName?.trim() || null, image: r.artworkUrl600 || r.artworkUrl100 || null });
    if (out.length >= max) break;
  }
  return out;
}

/** ¿Lo escrito es un enlace, un @usuario o un id de canal (en vez de un nombre que buscar)? */
export function looksLikeLink(input: string): boolean {
  const v = input.trim();
  return /^@[\w.-]{3,}$/.test(v) || /^UC[\w-]{22}$/.test(v) || /^[a-z][\w+.-]*:\/\//i.test(v) || /^[\w-]+(\.[\w-]+)+(\/|$)/.test(v);
}
