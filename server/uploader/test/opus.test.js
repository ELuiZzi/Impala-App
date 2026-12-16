// Re-empaquetador propio WebM (Opus) → Ogg Opus: `npm test`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OpusUnsupported, packetSamples, webmToOggOpus } from '../src/opus.js';
import { buildWebm, readOgg } from './helpers/webm.js';

/** CRC de Ogg (polinomio 0x04C11DB7, sin reflejar), escrito aparte para comprobar el del módulo. */
function oggCrc(buf) {
  let c = 0;
  for (const byte of buf) {
    c ^= byte << 24;
    for (let i = 0; i < 8; i++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
    c >>>= 0;
  }
  return c >>> 0;
}

// TOC 0xF8: CELT 20 ms, 1 trama (960 muestras). 0xFB + 3: tres tramas de 20 ms (2880).
const packet = (i, len = 40) => Buffer.concat([Buffer.from([0xf8]), Buffer.alloc(len - 1, i & 0xff)]);

test('packetSamples: duración según el byte TOC', () => {
  assert.equal(packetSamples(Buffer.from([0xf8])), 960);
  assert.equal(packetSamples(Buffer.from([0xfb, 3])), 2880);
  assert.equal(packetSamples(Buffer.from([0x08])), 960); // SILK 20 ms
  assert.equal(packetSamples(Buffer.from([0x71])), 480 * 2); // híbrido 10 ms, 2 tramas
});

test('WebM → Ogg: mismos paquetes, páginas válidas, granules y etiquetas', () => {
  const packets = [...Array.from({ length: 600 }, (_, i) => packet(i, 30 + (i % 300))), Buffer.from([0xfb, 3, 1, 2, 3])];
  const cover = { data: Buffer.alloc(70_000, 7), mime: 'image/jpeg' }; // OpusTags ocupa varias páginas
  const { data, durationSec } = webmToOggOpus(buildWebm(packets), {
    tags: { title: 'Canción ñ', artist: 'Artista', album: 'Álbum', albumArtist: 'Artista', track: 3, date: '2001' },
    cover,
    serial: 1234,
  });
  const { pages, packets: out } = readOgg(data, oggCrc);
  assert.ok(pages.every((p) => p.crcOk), 'CRC de cada página');
  assert.deepEqual(pages.map((p) => p.seq), pages.map((_, i) => i));
  assert.equal(pages[0].flags, 0x02, 'la primera página abre el flujo');
  assert.equal(pages.at(-1).flags & 0x04, 0x04, 'la última lo cierra');
  assert.equal(out[0].toString('latin1', 0, 8), 'OpusHead');
  const tags = out[1].toString('utf8');
  assert.ok(tags.startsWith('OpusTags'));
  for (const t of ['TITLE=Canción ñ', 'ARTIST=Artista', 'ALBUM=Álbum', 'ALBUMARTIST=Artista', 'TRACKNUMBER=3', 'DATE=2001', 'METADATA_BLOCK_PICTURE=']) {
    assert.ok(tags.includes(t), t);
  }
  assert.ok(pages.slice(1).some((p) => p.flags & 0x01), 'las etiquetas grandes continúan en otra página');
  assert.deepEqual(out.slice(2), packets, 'el audio no cambia');
  const total = 600 * 960 + 2880;
  assert.equal(pages.at(-1).granule, BigInt(total));
  assert.equal(durationSec, (total - 312) / 48000);
});

test('rechaza lo que no sabe manejar (y quien llama usa yt-dlp)', () => {
  assert.throws(() => webmToOggOpus(buildWebm([packet(1)], { codec: 'A_VORBIS' })), OpusUnsupported);
  assert.throws(() => webmToOggOpus(buildWebm([packet(1)], { lacing: true })), OpusUnsupported);
  assert.throws(() => webmToOggOpus(Buffer.from('no es un webm')), OpusUnsupported);
});
