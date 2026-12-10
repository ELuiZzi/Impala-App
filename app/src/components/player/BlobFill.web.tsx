/**
 * En el PC la imagen teñida de BlobFill.tsx se hacía con un filtro SVG, y un filtro sobre algo que gira y se mueve se
 * vuelve a calcular en cada fotograma (con la ventana grande, mucha gráfica). Un degradado CSS con el mismo perfil que
 * assets/blob.png (opacidad del centro al borde) se mueve sin coste: la gráfica solo desplaza la capa.
 */
const STOPS: [number, number][] = [
  [0, 1],
  [30, 0.83],
  [50, 0.57],
  [70, 0.28],
  [90, 0.05],
  [100, 0],
];

export function BlobFill({ color }: { color: string }) {
  const n = Number.parseInt(color.slice(1, 7), 16);
  const rgb = `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  const background = `radial-gradient(closest-side, ${STOPS.map(([at, a]) => `rgba(${rgb}, ${a}) ${at}%`).join(', ')})`;
  return <div style={{ flex: 1, width: '100%', height: '100%', background }} />;
}
