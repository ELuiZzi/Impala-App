/**
 * Re-empaquetador propio: el audio Opus de YouTube (contenedor WebM) a un archivo .opus (Ogg), con las etiquetas
 * y la carátula dentro, sin yt-dlp ni ffmpeg. El audio no se toca: se copian los paquetes Opus tal cual y solo
 * se calculan las posiciones (granule) de cada página Ogg a partir de la cabecera de cada paquete.
 *
 * Solo acepta lo que sabe manejar (una pista Opus, bloques sin "lacing"); ante cualquier otra cosa lanza
 * OpusUnsupported y quien llama usa yt-dlp.
 */

export class OpusUnsupported extends Error {}

// --- WebM (EBML) -------------------------------------------------------------------------------------

const ID = {
  SEGMENT: 0x18538067,
  CLUSTER: 0x1f43b675,
  TRACKS: 0x1654ae6b,
  TRACK_ENTRY: 0xae,
  TRACK_NUMBER: 0xd7,
  CODEC_ID: 0x86,
  CODEC_PRIVATE: 0x63a2,
  SIMPLE_BLOCK: 0xa3,
  BLOCK_GROUP: 0xa0,
  BLOCK: 0xa1,
};
/** Contenedores en los que hay que entrar; todo lo demás se salta. */
const MASTER = new Set([ID.SEGMENT, ID.CLUSTER, ID.TRACKS, ID.TRACK_ENTRY, ID.BLOCK_GROUP]);

function readVint(buf, pos, keepMarker) {
  const first = buf[pos];
  if (first === undefined) throw new OpusUnsupported('WebM cortado');
  let len = 1;
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 8) throw new OpusUnsupported('WebM dañado');
  if (pos + len > buf.length) throw new OpusUnsupported('WebM cortado');
  let value = keepMarker ? first : first & (0xff >> len);
  let allOnes = value === (0xff >> len);
  for (let i = 1; i < len; i++) {
    value = value * 256 + buf[pos + i];
    if (buf[pos + i] !== 0xff) allOnes = false;
  }
  return { value, len, unknown: !keepMarker && allOnes };
}

/** Recorre los elementos y llama a onElement(id, start, end) para los que no son contenedores. */
function walk(buf, start, end, onElement) {
  let pos = start;
  while (pos < end) {
    const id = readVint(buf, pos, true);
    const size = readVint(buf, pos + id.len, false);
    const dataStart = pos + id.len + size.len;
    const dataEnd = size.unknown ? end : dataStart + size.value;
    if (dataEnd > buf.length) throw new OpusUnsupported('WebM cortado');
    if (MASTER.has(id.value)) walk(buf, dataStart, dataEnd, onElement);
    else onElement(id.value, dataStart, dataEnd);
    pos = dataEnd;
  }
}

const uint = (buf, start, end) => {
  let v = 0;
  for (let i = start; i < end; i++) v = v * 256 + buf[i];
  return v;
};

/** La cabecera OpusHead y los paquetes Opus, en orden, de un WebM con una pista Opus. */
export function parseWebmOpus(buf) {
  const tracks = [];
  let current = null;
  const blocks = [];
  walk(buf, 0, buf.length, (id, s, e) => {
    if (id === ID.TRACK_NUMBER) (current = current ?? {}).number = uint(buf, s, e);
    else if (id === ID.CODEC_ID) (current = current ?? {}).codec = buf.toString('latin1', s, e);
    else if (id === ID.CODEC_PRIVATE) (current = current ?? {}).priv = buf.subarray(s, e);
    if (current && current.number !== undefined && current.codec !== undefined && current.priv !== undefined) {
      tracks.push(current);
      current = null;
    }
    if (id === ID.SIMPLE_BLOCK || id === ID.BLOCK) blocks.push([s, e]);
  });
  const opus = tracks.filter((t) => t.codec === 'A_OPUS');
  if (opus.length !== 1 || tracks.length !== 1) throw new OpusUnsupported('se esperaba una sola pista Opus');
  const head = opus[0].priv;
  if (head.length < 19 || head.toString('latin1', 0, 8) !== 'OpusHead') throw new OpusUnsupported('sin OpusHead');
  const packets = [];
  for (const [s, e] of blocks) {
    const track = readVint(buf, s, false);
    if (track.value !== opus[0].number) continue;
    const flags = buf[s + track.len + 2];
    if (flags & 0x06) throw new OpusUnsupported('bloques con lacing');
    const data = buf.subarray(s + track.len + 3, e);
    if (data.length > 0) packets.push(data);
  }
  if (packets.length === 0) throw new OpusUnsupported('sin audio');
  return { head, packets };
}

// --- Opus -------------------------------------------------------------------------------------------

/** Muestras a 48 kHz de un paquete Opus, según su byte TOC (RFC 6716 §3.1). */
export function packetSamples(packet) {
  const toc = packet[0];
  const config = toc >> 3;
  let frame;
  if (config < 12) frame = [480, 960, 1920, 2880][config & 3];
  else if (config < 16) frame = [480, 960][config & 1];
  else frame = [120, 240, 480, 960][config & 3];
  const code = toc & 3;
  const frames = code === 0 ? 1 : code === 3 ? (packet[1] ?? 0) & 0x3f : 2;
  return frame * frames;
}

// --- Ogg --------------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

function crc(buf) {
  let c = 0;
  for (let i = 0; i < buf.length; i++) c = ((c << 8) ^ CRC_TABLE[((c >>> 24) ^ buf[i]) & 0xff]) >>> 0;
  return c >>> 0;
}

/** Escribe paquetes en páginas Ogg (máx. 255 segmentos por página). */
class OggWriter {
  constructor(serial) {
    this.serial = serial;
    this.seq = 0;
    this.pages = [];
  }

  /** Un paquete que empieza página nueva y la cierra (cabeceras: OpusHead, OpusTags). */
  header(packet, bos) {
    this.writePackets([packet], 0n, bos ? 0x02 : 0);
  }

  /** Paquetes de audio agrupados en páginas de ~ `target` bytes; granules = posición al final de cada paquete. */
  audio(packets, granules, target = 16 * 1024) {
    let group = [];
    let size = 0;
    let segs = 0;
    const flush = (last) => {
      if (group.length === 0) return;
      this.writePackets(group.map((i) => packets[i]), granules[group[group.length - 1]], last ? 0x04 : 0);
      group = [];
      size = 0;
      segs = 0;
    };
    packets.forEach((p, i) => {
      const need = Math.floor(p.length / 255) + 1;
      if (group.length > 0 && (segs + need > 255 || size + p.length > target)) flush(false);
      group.push(i);
      size += p.length;
      segs += need;
    });
    flush(true);
  }

  /** Paquetes completos; si no caben en una página se parten (páginas de continuación con granule -1). */
  writePackets(list, granule, flags) {
    const lacing = [];
    for (const p of list) {
      for (let n = p.length; ; n -= 255) {
        lacing.push(Math.min(n, 255));
        if (n < 255) break;
      }
    }
    const body = Buffer.concat(list);
    let segStart = 0;
    let bodyPos = 0;
    let continued = false;
    while (segStart < lacing.length) {
      const segs = lacing.slice(segStart, segStart + 255);
      const len = segs.reduce((a, b) => a + b, 0);
      const finalPage = segStart + segs.length >= lacing.length;
      const pageFlags = (continued ? 0x01 : 0) | (flags & 0x02 && segStart === 0 ? 0x02 : 0) | (finalPage ? flags & 0x04 : 0);
      this.page(segs, body.subarray(bodyPos, bodyPos + len), finalPage ? granule : -1n, pageFlags);
      // La página siguiente continúa un paquete si esta terminó en un segmento de 255.
      continued = segs[segs.length - 1] === 255;
      segStart += segs.length;
      bodyPos += len;
    }
  }

  page(segs, body, granule, flags) {
    const header = Buffer.alloc(27 + segs.length);
    header.write('OggS', 0, 'latin1');
    header[4] = 0;
    header[5] = flags;
    header.writeBigInt64LE(BigInt(granule), 6);
    header.writeUInt32LE(this.serial, 14);
    header.writeUInt32LE(this.seq++, 18);
    header[26] = segs.length;
    segs.forEach((s, i) => (header[27 + i] = s));
    const page = Buffer.concat([header, body]);
    page.writeUInt32LE(crc(page), 22);
    this.pages.push(page);
  }

  result() {
    return Buffer.concat(this.pages);
  }
}

// --- Etiquetas --------------------------------------------------------------------------------------

/** Bloque PICTURE de FLAC (lo que se guarda en base64 en METADATA_BLOCK_PICTURE), portada delantera. */
function pictureBlock(cover) {
  const mime = Buffer.from(cover.mime ?? 'image/jpeg', 'latin1');
  const parts = [];
  const u32 = (v) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(v >>> 0);
    parts.push(b);
  };
  u32(3);
  u32(mime.length);
  parts.push(mime);
  u32(0); // descripción vacía
  u32(cover.width ?? 0);
  u32(cover.height ?? 0);
  u32(24);
  u32(0);
  u32(cover.data.length);
  parts.push(cover.data);
  return Buffer.concat(parts);
}

/** tags: { title, artist, album, albumArtist, track, date, comment }; cover: { data, mime, width, height } | null. */
export function opusTags(tags, cover) {
  const comments = [];
  const add = (key, value) => {
    if (value !== null && value !== undefined && String(value).trim()) comments.push(`${key}=${String(value).trim()}`);
  };
  add('TITLE', tags.title);
  add('ARTIST', tags.artist);
  add('ALBUM', tags.album);
  add('ALBUMARTIST', tags.albumArtist);
  add('TRACKNUMBER', tags.track);
  add('DATE', tags.date);
  add('COMMENT', tags.comment);
  if (cover?.data?.length) comments.push(`METADATA_BLOCK_PICTURE=${pictureBlock(cover).toString('base64')}`);
  const vendor = Buffer.from('Impala', 'utf8');
  const parts = [Buffer.from('OpusTags', 'latin1')];
  const u32 = (v) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v);
    parts.push(b);
  };
  u32(vendor.length);
  parts.push(vendor);
  u32(comments.length);
  for (const c of comments) {
    const b = Buffer.from(c, 'utf8');
    u32(b.length);
    parts.push(b);
  }
  return Buffer.concat(parts);
}

// --- Todo junto -------------------------------------------------------------------------------------

/**
 * WebM (Opus) → Ogg Opus con etiquetas y carátula. Devuelve { data, durationSec }.
 * `serial`: número de serie del flujo Ogg (fijo en las pruebas; al azar por defecto).
 */
export function webmToOggOpus(webm, { tags = {}, cover = null, serial = (Math.random() * 0xffffffff) >>> 0 } = {}) {
  const { head, packets } = parseWebmOpus(webm);
  const granules = new Array(packets.length);
  let pos = 0n;
  for (let i = 0; i < packets.length; i++) {
    const n = packetSamples(packets[i]);
    if (n <= 0) throw new OpusUnsupported('paquete Opus inválido');
    pos += BigInt(n);
    granules[i] = pos;
  }
  const ogg = new OggWriter(serial);
  ogg.header(head, true);
  ogg.header(opusTags(tags, cover), false);
  ogg.audio(packets, granules);
  const preSkip = head.readUInt16LE(10);
  return { data: ogg.result(), durationSec: Number(pos - BigInt(preSkip)) / 48000 };
}
