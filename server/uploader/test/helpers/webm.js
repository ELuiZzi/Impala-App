/** WebM mínimo con una pista Opus, para las pruebas del re-empaquetador (opus.js). */

function vint(n) {
  // Tamaño EBML de 8 bytes: sirve para cualquier longitud de prueba.
  const b = Buffer.alloc(8);
  b[0] = 0x01;
  b.writeUIntBE(n, 2, 6);
  return b;
}

function el(id, payload) {
  const idBytes = Buffer.from(id.toString(16).padStart(id > 0xffffff ? 8 : id > 0xffff ? 6 : id > 0xff ? 4 : 2, '0'), 'hex');
  return Buffer.concat([idBytes, vint(payload.length), payload]);
}

export function opusHead(preSkip = 312) {
  const h = Buffer.alloc(19);
  h.write('OpusHead', 0, 'latin1');
  h[8] = 1;
  h[9] = 2;
  h.writeUInt16LE(preSkip, 10);
  h.writeUInt32LE(48000, 12);
  return h;
}

/** packets: Buffers con un byte TOC válido. */
export function buildWebm(packets, { codec = 'A_OPUS', lacing = false } = {}) {
  const track = el(0xae, Buffer.concat([el(0xd7, Buffer.from([1])), el(0x86, Buffer.from(codec, 'latin1')), el(0x63a2, opusHead())]));
  const blocks = packets.map((p, i) => el(0xa3, Buffer.concat([Buffer.from([0x81, 0, i & 0xff, lacing ? 0x82 : 0x80]), p])));
  const cluster = el(0x1f43b675, Buffer.concat([el(0xe7, Buffer.from([0])), ...blocks]));
  const header = el(0x1a45dfa3, el(0x4282, Buffer.from('webm', 'latin1')));
  return Buffer.concat([header, el(0x18538067, Buffer.concat([el(0x1654ae6b, track), cluster]))]);
}

/** Lee un Ogg: páginas (con su CRC comprobado) y paquetes reconstruidos. */
export function readOgg(buf, crcOf) {
  const pages = [];
  const packets = [];
  let partial = [];
  for (let pos = 0; pos < buf.length; ) {
    if (buf.toString('latin1', pos, pos + 4) !== 'OggS') throw new Error(`sin OggS en ${pos}`);
    const segs = buf[pos + 26];
    const lacing = [...buf.subarray(pos + 27, pos + 27 + segs)];
    const bodyLen = lacing.reduce((a, b) => a + b, 0);
    const end = pos + 27 + segs + bodyLen;
    const page = Buffer.from(buf.subarray(pos, end));
    const stored = page.readUInt32LE(22);
    page.writeUInt32LE(0, 22);
    pages.push({ flags: buf[pos + 5], granule: buf.readBigInt64LE(pos + 6), seq: buf.readUInt32LE(pos + 18), crcOk: crcOf(page) === stored });
    let p = pos + 27 + segs;
    for (const l of lacing) {
      partial.push(buf.subarray(p, p + l));
      p += l;
      if (l < 255) {
        packets.push(Buffer.concat(partial));
        partial = [];
      }
    }
    pos = end;
  }
  return { pages, packets };
}
