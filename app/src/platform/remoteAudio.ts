import { isTauri } from '@/platform/web/tauri';

/**
 * En el PC el motor de audio usa Web Audio, que solo lee audio de otros sitios con CORS; YouTube y casi todos los
 * podcasts no lo dan (sonaba «formato no compatible»). Pasa por la app (files.rs, ruta /remote), que lo pide desde Rust.
 * En el teléfono (y en un navegador sin Tauri) la URL no cambia.
 */
export const playableUrl = (url: string) =>
  isTauri() && /^https?:\/\//.test(url) && !url.startsWith('http://impala.localhost') ? `http://impala.localhost/remote?u=${encodeURIComponent(url)}` : url;
