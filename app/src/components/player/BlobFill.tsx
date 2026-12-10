import { Image } from 'expo-image';

/** Mancha blanca con degradado radial hasta transparente; se tiñe del color de cada capa. */
const BLOB = require('../../../assets/blob.png');

/** El relleno de una mancha del fondo animado: la imagen teñida (en el PC, BlobFill.web.tsx). */
export function BlobFill({ color }: { color: string }) {
  return <Image source={BLOB} tintColor={color} contentFit="fill" style={{ flex: 1 }} />;
}
