package expo.modules.impalalibrary

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.OutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.channels.Channels

/**
 * Re-empaquetador propio: convierte el MP4 fragmentado (DASH) que entrega YouTube en un MP4 normal, sin
 * MediaExtractor/MediaMuxer ni recorrer las muestras una a una por la API de Android.
 *
 * El audio no se toca: solo se leen las cajas `moof`/`trun` (cuánto mide y dura cada muestra), se escriben las
 * tablas de un MP4 normal (`stts`, `stsc`, `stsz`, `stco`) y los datos de cada fragmento se copian tal cual, de
 * una vez, detrás de la caja `moov`. Las etiquetas y la carátula (`udta`) van dentro de esa misma `moov`, así
 * que remux y etiquetado son una sola pasada. El resultado lleva `moov` al principio (se abre al instante).
 *
 * Solo acepta lo que sabe manejar (una pista, sin desfases de composición); ante cualquier otra cosa lanza
 * [Unsupported] y quien llama usa el camino de siempre (MediaMuxer).
 */
object Mp4Defrag {
  class Unsupported(message: String) : Exception(message)

  private class Box(val type: String, val offset: Long, val size: Long, val header: Int)

  /** Un tramo seguido de muestras dentro del archivo original (un `trun`): pasa a ser un "chunk" del MP4 normal. */
  private class Run(val offset: Long, val sizes: IntArray, val durations: IntArray)

  /** true si el archivo es fragmentado (tiene `moof`) y por tanto hace falta re-empaquetarlo. */
  fun isFragmented(src: File): Boolean = RandomAccessFile(src, "r").use { f -> topLevel(f).any { it.type == "moof" } }

  /**
   * Escribe en `out` el MP4 normal equivalente a `src`, con `udta` (caja completa, o null) dentro de `moov`.
   * Devuelve la duración en milisegundos.
   */
  fun write(src: File, out: OutputStream, udta: ByteArray?): Long = RandomAccessFile(src, "r").use { f ->
    val boxes = topLevel(f)
    val moovBox = boxes.singleOrNull { it.type == "moov" } ?: throw Unsupported("sin moov")
    if (boxes.none { it.type == "moof" }) throw Unsupported("no es fragmentado")
    val moov = read(f, moovBox)
    if (children(moov, 8).count { it.type == "trak" } != 1) throw Unsupported("más de una pista")
    val trex = find(moov, "mvex", "trex")
    val defDuration = trex?.let { u32(moov, it + 12).toInt() } ?: 0
    val defSize = trex?.let { u32(moov, it + 16).toInt() } ?: 0

    // 1. Muestras de cada fragmento.
    val runs = ArrayList<Run>()
    for ((i, box) in boxes.withIndex()) {
      if (box.type != "moof") continue
      val moof = read(f, box)
      val nextMdat = boxes.getOrNull(i + 1)?.takeIf { it.type == "mdat" }
      for (traf in children(moof, 8).filter { it.type == "traf" }) {
        var baseOffset = box.offset
        var tDuration = defDuration
        var tSize = defSize
        var dataCursor = nextMdat?.let { it.offset + it.header } ?: -1L
        for (c in children(moof, traf.offset.toInt() + traf.header, (traf.offset + traf.size).toInt())) {
          val p = c.offset.toInt() + c.header
          val flags = u32(moof, p).toInt() and 0xffffff
          when (c.type) {
            "tfhd" -> {
              var q = p + 8 // versión/flags + track_ID
              if (flags and 0x01 != 0) { baseOffset = u64(moof, q); q += 8 }
              if (flags and 0x02 != 0) q += 4
              if (flags and 0x08 != 0) { tDuration = u32(moof, q).toInt(); q += 4 }
              if (flags and 0x10 != 0) { tSize = u32(moof, q).toInt(); q += 4 }
            }
            "trun" -> {
              val count = u32(moof, p + 4).toInt()
              if (count < 0 || count > 10_000_000) throw Unsupported("trun inválido")
              var q = p + 8
              var dataOffset: Long? = null
              if (flags and 0x01 != 0) { dataOffset = baseOffset + s32(moof, q); q += 4 }
              if (flags and 0x04 != 0) q += 4
              val sizes = IntArray(count)
              val durations = IntArray(count)
              for (s in 0 until count) {
                durations[s] = if (flags and 0x100 != 0) u32(moof, q).toInt().also { q += 4 } else tDuration
                sizes[s] = if (flags and 0x200 != 0) u32(moof, q).toInt().also { q += 4 } else tSize
                if (flags and 0x400 != 0) q += 4
                if (flags and 0x800 != 0) {
                  if (s32(moof, q) != 0) throw Unsupported("desfase de composición")
                  q += 4
                }
              }
              val start = dataOffset ?: dataCursor.takeIf { it >= 0 } ?: throw Unsupported("trun sin datos")
              val total = sizes.sumOf { it.toLong() }
              if (sizes.any { it <= 0 } || durations.any { it < 0 } || start < 0 || start + total > f.length()) throw Unsupported("trun fuera del archivo")
              if (count > 0) runs += Run(start, sizes, durations)
              dataCursor = start + total
            }
          }
        }
      }
    }
    val samples = runs.sumOf { it.sizes.size }
    if (samples == 0) throw Unsupported("sin muestras")

    // 2. Duraciones.
    val mdhd = find(moov, "trak", "mdia", "mdhd") ?: throw Unsupported("sin mdhd")
    val mediaScale = timescaleOf(moov, mdhd)
    val mvhd = find(moov, "mvhd") ?: throw Unsupported("sin mvhd")
    val movieScale = timescaleOf(moov, mvhd)
    val mediaDuration = runs.sumOf { r -> r.durations.sumOf { it.toLong() } }
    val movieDuration = mediaDuration * movieScale / mediaScale

    // 3. moov nueva (dos pasadas: la primera solo para saber su tamaño, del que dependen los desplazamientos).
    val ftyp = box("ftyp", ascii("M4A ") + ByteArray(4) + ascii("M4A ") + ascii("mp42") + ascii("isom"))
    val dataBytes = runs.sumOf { r -> r.sizes.sumOf { it.toLong() } }
    val wideMdat = dataBytes + 8 > 0xffffffffL
    val mdatHeader = if (wideMdat) 16 else 8
    var newMoov = buildMoov(moov, runs, 0, movieDuration, mediaDuration, udta)
    val dataStart = ftyp.size.toLong() + newMoov.size + mdatHeader
    if (dataStart + dataBytes > 0xffffffffL) throw Unsupported("archivo demasiado grande")
    newMoov = buildMoov(moov, runs, dataStart, movieDuration, mediaDuration, udta)

    // 4. Escribir: ftyp, moov, mdat (los datos de cada tramo, copiados del original sin pasar por memoria).
    out.write(ftyp)
    out.write(newMoov)
    if (wideMdat) {
      out.write(u32Bytes(1) + ascii("mdat") + ByteBuffer.allocate(8).putLong(dataBytes + 16).array())
    } else {
      out.write(u32Bytes(dataBytes + 8) + ascii("mdat"))
    }
    out.flush()
    val ch = f.channel
    val target = Channels.newChannel(out)
    for (r in runs) {
      var pos = r.offset
      val end = r.offset + r.sizes.sumOf { it.toLong() }
      while (pos < end) pos += ch.transferTo(pos, end - pos, target).also { if (it <= 0) throw Exception("No se pudo copiar el audio") }
    }
    out.flush()
    mediaDuration * 1000 / mediaScale
  }

  /** Igual que [write], a un archivo. */
  fun write(src: File, dst: File, udta: ByteArray?): Long = dst.outputStream().buffered(256 * 1024).use { write(src, it, udta) }

  // --- moov ------------------------------------------------------------------------------------------

  private val CONTAINERS = setOf("moov", "trak", "mdia", "minf", "stbl", "edts")

  private fun buildMoov(moov: ByteArray, runs: List<Run>, dataStart: Long, movieDuration: Long, mediaDuration: Long, udta: ByteArray?): ByteArray {
    fun rebuild(type: String, start: Int, end: Int): ByteArray {
      val body = ByteArrayOutputStream()
      for (c in children(moov, start, end)) {
        val s = c.offset.toInt()
        val e = (c.offset + c.size).toInt()
        when {
          type == "moov" && (c.type == "mvex" || c.type == "udta") -> {}
          type == "stbl" && c.type != "stsd" -> {}
          c.type in CONTAINERS -> body.write(rebuild(c.type, s + c.header, e))
          c.type == "mvhd" -> body.write(withDuration(moov, s, e, movieDuration, durationAt = 12))
          c.type == "tkhd" -> body.write(withDuration(moov, s, e, movieDuration, durationAt = 16))
          c.type == "mdhd" -> body.write(withDuration(moov, s, e, mediaDuration, durationAt = 12))
          c.type == "elst" -> body.write(fixedElst(moov, s, e, movieDuration))
          else -> body.write(moov, s, e - s)
        }
      }
      if (type == "stbl") sampleTables(runs, dataStart).forEach { body.write(it) }
      if (type == "moov" && udta != null) body.write(udta)
      return box(type, body.toByteArray())
    }
    return rebuild("moov", 8, moov.size)
  }

  /**
   * Copia de una caja mvhd/tkhd/mdhd con la duración nueva. `durationAt` es la posición del campo en la versión
   * 0 (tras versión/flags); en la versión 1 los campos de fecha son de 8 bytes.
   */
  private fun withDuration(b: ByteArray, start: Int, end: Int, duration: Long, durationAt: Int): ByteArray {
    val copy = b.copyOfRange(start, end)
    val version = copy[8].toInt()
    if (version == 1) {
      ByteBuffer.wrap(copy, 8 + 4 + 8 + durationAt, 8).putLong(duration)
    } else {
      if (duration > 0xffffffffL) throw Unsupported("duración demasiado larga")
      writeU32(copy, 8 + 4 + durationAt, duration)
    }
    return copy
  }

  /** Lista de edición: los tramos con duración 0 ("todo") pasan a durar lo que la pista, como en un MP4 normal. */
  private fun fixedElst(b: ByteArray, start: Int, end: Int, movieDuration: Long): ByteArray {
    val copy = b.copyOfRange(start, end)
    val version = copy[8].toInt()
    val count = u32(copy, 12).toInt()
    val entry = if (version == 1) 20 else 12
    for (i in 0 until count) {
      val at = 16 + i * entry
      if (at + entry > copy.size) break
      if (version == 1) {
        if (ByteBuffer.wrap(copy, at, 8).long == 0L) ByteBuffer.wrap(copy, at, 8).putLong(movieDuration)
      } else if (u32(copy, at) == 0L) {
        writeU32(copy, at, minOf(movieDuration, 0xffffffffL))
      }
    }
    return copy
  }

  /** stts (duraciones), stsc (muestras por tramo), stsz (tamaños) y stco (dónde empieza cada tramo). */
  private fun sampleTables(runs: List<Run>, dataStart: Long): List<ByteArray> {
    val stts = ByteArrayOutputStream()
    var sttsEntries = 0
    var runDuration = -1
    var runCount = 0
    fun flushStts() {
      if (runCount > 0) { stts.write(u32Bytes(runCount.toLong()) + u32Bytes(runDuration.toLong())); sttsEntries++ }
    }
    val sizes = ArrayList<Int>()
    for (r in runs) {
      for (i in r.sizes.indices) {
        val d = r.durations[i]
        if (d == runDuration) runCount++ else { flushStts(); runDuration = d; runCount = 1 }
        sizes += r.sizes[i]
      }
    }
    flushStts()

    val stsc = ByteArrayOutputStream()
    var stscEntries = 0
    var last = -1
    for ((i, r) in runs.withIndex()) {
      if (r.sizes.size != last) {
        stsc.write(u32Bytes(i + 1L) + u32Bytes(r.sizes.size.toLong()) + u32Bytes(1))
        stscEntries++
        last = r.sizes.size
      }
    }

    val same = sizes.all { it == sizes[0] }
    val stsz = ByteArrayOutputStream()
    stsz.write(ByteArray(4))
    stsz.write(u32Bytes(if (same) sizes[0].toLong() else 0))
    stsz.write(u32Bytes(sizes.size.toLong()))
    if (!same) sizes.forEach { stsz.write(u32Bytes(it.toLong())) }

    val stco = ByteArrayOutputStream()
    stco.write(ByteArray(4))
    stco.write(u32Bytes(runs.size.toLong()))
    var pos = dataStart
    for (r in runs) {
      stco.write(u32Bytes(pos))
      pos += r.sizes.sumOf { it.toLong() }
    }

    return listOf(
      box("stts", ByteArray(4) + u32Bytes(sttsEntries.toLong()) + stts.toByteArray()),
      box("stsc", ByteArray(4) + u32Bytes(stscEntries.toLong()) + stsc.toByteArray()),
      box("stsz", stsz.toByteArray()),
      box("stco", stco.toByteArray()),
    )
  }

  // --- Lectura de cajas ------------------------------------------------------------------------------

  private fun topLevel(f: RandomAccessFile): List<Box> {
    val boxes = mutableListOf<Box>()
    val length = f.length()
    var pos = 0L
    while (pos + 8 <= length) {
      f.seek(pos)
      var size = f.readInt().toLong() and 0xffffffffL
      val type = String(ByteArray(4).also { f.readFully(it) }, Charsets.ISO_8859_1)
      var header = 8
      if (size == 1L) { size = f.readLong(); header = 16 }
      if (size == 0L) size = length - pos
      if (size < header || pos + size > length) throw Unsupported("MP4 dañado (caja $type)")
      boxes += Box(type, pos, size, header)
      pos += size
    }
    return boxes
  }

  private fun read(f: RandomAccessFile, box: Box): ByteArray {
    if (box.size > MAX_BOX) throw Unsupported("caja ${box.type} demasiado grande")
    return ByteArray(box.size.toInt()).also { f.seek(box.offset); f.readFully(it) }
  }

  /** Cajas hijas entre `start` y `end` (posiciones dentro de `b`). */
  private fun children(b: ByteArray, start: Int, end: Int = b.size): List<Box> {
    val list = mutableListOf<Box>()
    var pos = start
    while (pos + 8 <= end) {
      var size = u32(b, pos)
      var header = 8
      if (size == 1L) { size = u64(b, pos + 8); header = 16 }
      if (size == 0L) size = (end - pos).toLong()
      if (size < header || pos + size > end) throw Unsupported("MP4 dañado")
      list += Box(String(b, pos + 4, 4, Charsets.ISO_8859_1), pos.toLong(), size, header)
      pos += size.toInt()
    }
    return list
  }

  /** Posición (en `moov`) de la caja al final de la ruta, buscando desde los hijos de moov. */
  private fun find(moov: ByteArray, vararg path: String): Int? {
    var start = 8
    var end = moov.size
    var found: Box? = null
    for (name in path) {
      found = children(moov, start, end).firstOrNull { it.type == name } ?: return null
      start = found.offset.toInt() + found.header
      end = (found.offset + found.size).toInt()
    }
    return found?.offset?.toInt()?.plus(found.header)
  }

  /** Escala de tiempo de mvhd/mdhd (`at` apunta al contenido, tras la cabecera). */
  private fun timescaleOf(b: ByteArray, at: Int): Long {
    val v = u32(b, at + 4 + (if (b[at].toInt() == 1) 16 else 8))
    if (v <= 0) throw Unsupported("escala de tiempo inválida")
    return v
  }

  private fun box(type: String, payload: ByteArray): ByteArray {
    val out = ByteArray(8 + payload.size)
    writeU32(out, 0, out.size.toLong())
    ascii(type).copyInto(out, 4)
    payload.copyInto(out, 8)
    return out
  }

  private fun ascii(s: String) = s.toByteArray(Charsets.ISO_8859_1)
  private fun u32(b: ByteArray, at: Int): Long =
    ((b[at].toLong() and 0xff) shl 24) or ((b[at + 1].toLong() and 0xff) shl 16) or ((b[at + 2].toLong() and 0xff) shl 8) or (b[at + 3].toLong() and 0xff)
  private fun s32(b: ByteArray, at: Int): Int = u32(b, at).toInt()
  private fun u64(b: ByteArray, at: Int): Long = ByteBuffer.wrap(b, at, 8).long
  private fun u32Bytes(v: Long) = ByteArray(4).also { writeU32(it, 0, v) }
  private fun writeU32(b: ByteArray, at: Int, v: Long) {
    b[at] = (v shr 24).toByte(); b[at + 1] = (v shr 16).toByte(); b[at + 2] = (v shr 8).toByte(); b[at + 3] = v.toByte()
  }

  private const val MAX_BOX = 64L * 1024 * 1024
}
