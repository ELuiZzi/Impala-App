/**
 * Familia de la letra en el PC. El plugin de expo-font solo incrusta la fuente en Android: aquí se registra con
 * @font-face a partir de los .ttf empaquetados (mismos grosores que en el teléfono), una sola vez al cargar el módulo.
 */
export const LYRICS_FONT_FAMILY = 'League Spartan';

const FACES: [weight: number, file: string][] = [
  [500, require('@expo-google-fonts/league-spartan/500Medium/LeagueSpartan_500Medium.ttf')],
  [700, require('@expo-google-fonts/league-spartan/700Bold/LeagueSpartan_700Bold.ttf')],
];

/** En la web, require() de una fuente da la URL del archivo (o un objeto con `uri`/`default`, según el empaquetador). */
const urlOf = (mod: unknown): string =>
  typeof mod === 'string' ? mod : ((mod as { uri?: string; default?: string })?.uri ?? (mod as { default?: string })?.default ?? '');

if (typeof document !== 'undefined' && !document.getElementById('impala-lyrics-font')) {
  const style = document.createElement('style');
  style.id = 'impala-lyrics-font';
  style.textContent = FACES.map(
    ([weight, file]) =>
      `@font-face{font-family:'${LYRICS_FONT_FAMILY}';src:url('${urlOf(file)}') format('truetype');font-weight:${weight};font-style:normal;font-display:swap;}`,
  ).join('\n');
  document.head.appendChild(style);
}
