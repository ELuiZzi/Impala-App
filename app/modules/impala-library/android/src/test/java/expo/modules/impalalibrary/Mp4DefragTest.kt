package expo.modules.impalalibrary

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Convierte los MP4 fragmentados de YouTube de la carpeta IMPALA_DEFRAG_DIR (si está definida) en MP4 normales
 * `*.out.m4a`, para revisarlos con ffprobe/ffmpeg. Sin la variable, no hace nada.
 */
class Mp4DefragTest {
  @Test
  fun convierteArchivosDeYoutube() {
    val dir = System.getenv("IMPALA_DEFRAG_DIR")?.let(::File) ?: return
    val inputs = dir.listFiles { f -> f.name.endsWith(".mp4") }.orEmpty()
    assertTrue("sin archivos de prueba", inputs.isNotEmpty())
    val tags = Mp4Tags("Título ñ", "Artista", "Álbum", "Artista", 3, 2001, ByteArray(2000) { it.toByte() })
    for (src in inputs) {
      assertTrue(Mp4Defrag.isFragmented(src))
      val dst = File(dir, src.nameWithoutExtension + ".out.m4a")
      val t0 = System.nanoTime()
      val ms = Mp4Defrag.write(src, dst, Mp4Tagger.udtaFor(tags))
      println("${src.name}: ${ms} ms de audio, ${(System.nanoTime() - t0) / 1_000_000} ms en convertir, ${dst.length()} bytes")
    }
  }
}
