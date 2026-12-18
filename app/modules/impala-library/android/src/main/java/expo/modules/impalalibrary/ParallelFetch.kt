package expo.modules.impalalibrary

import java.io.File
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Descarga de un archivo por tramos, varios a la vez (como los gestores de descargas). Un podcast de 1 h son
 * 60-100 MB y muchos servidores dan cada conexión a poca velocidad; con 4 conexiones a la vez llega varias veces
 * más rápido. Para YouTube los tramos se piden con el parámetro `range=` (sin él, YouTube frena la descarga a
 * velocidad de reproducción); para lo demás, con la cabecera Range.
 *
 * Si el servidor no acepta tramos, se descarga de una sola vez.
 */
internal class ParallelFetch(
  private val userAgent: String?,
  private val isCancelled: () -> Boolean,
  private val onBytes: (done: Long, total: Long?) -> Unit,
) {
  enum class Mode { HEADER, PARAM }

  /** Conexiones abiertas: al cancelar se cierran todas para no esperar al siguiente bloque. */
  private val open = ConcurrentHashMap.newKeySet<HttpURLConnection>()

  fun abort() {
    open.forEach { runCatching { it.disconnect() } }
  }

  private fun check() {
    if (isCancelled()) throw DownloadCancelled()
  }

  private fun connect(url: String, range: String? = null): HttpURLConnection =
    (URL(url).openConnection() as HttpURLConnection).apply {
      connectTimeout = TIMEOUT_MS
      readTimeout = TIMEOUT_MS
      instanceFollowRedirects = false
      if (!userAgent.isNullOrBlank()) setRequestProperty("User-Agent", userAgent)
      if (range != null) setRequestProperty("Range", range)
      setRequestProperty("Accept-Encoding", "identity")
    }

  /**
   * Abre la URL siguiendo redirecciones (los podcasts pasan por medidores de audiencia, a veces de http a https,
   * que HttpURLConnection no sigue solo). Devuelve la conexión ya respondida y la URL final.
   */
  private fun openFollowing(start: String, range: String?): Pair<HttpURLConnection, String> {
    var url = start
    repeat(MAX_REDIRECTS) {
      val conn = connect(url, range)
      open += conn
      val code = conn.responseCode
      if (code in 300..399) {
        val location = conn.getHeaderField("Location")
        open -= conn
        conn.disconnect()
        if (location.isNullOrBlank()) throw Exception("Redirección sin destino")
        url = URL(URL(url), location).toString()
        return@repeat
      }
      return conn to url
    }
    throw Exception("Demasiadas redirecciones")
  }

  /**
   * Descarga `url` en `file`. Con `total` conocido (YouTube) no hace falta preguntar el tamaño. Devuelve los
   * bytes escritos.
   */
  fun fetch(url: String, file: File, mode: Mode, knownTotal: Long?, threads: Int = THREADS, chunk: Long = CHUNK): Long {
    check()
    var finalUrl = url
    var total = knownTotal?.takeIf { it > 0 }
    if (mode == Mode.HEADER) {
      // Un byte para saber el tamaño, si acepta tramos y adónde redirige.
      val (conn, resolved) = openFollowing(url, "bytes=0-0")
      val code = conn.responseCode
      // No acepta tramos: ya viene el archivo entero por esta conexión.
      if (code == 200) return single(conn, file, conn.contentLengthLong.takeIf { it > 0 })
      total = conn.getHeaderField("Content-Range")?.substringAfter('/')?.trim()?.toLongOrNull()
      open -= conn
      conn.disconnect()
      if (code != 206) throw Exception("El servidor respondió HTTP $code")
      finalUrl = resolved
      if (total == null) {
        val (whole, _) = openFollowing(finalUrl, null)
        return single(whole, file, whole.contentLengthLong.takeIf { it > 0 })
      }
    }
    val size = total ?: throw Exception("Tamaño del audio desconocido")

    RandomAccessFile(file, "rw").use { raf ->
      raf.setLength(size)
      val channel = raf.channel
      val chunks = ((size + chunk - 1) / chunk).toInt()
      val next = AtomicInteger(0)
      val done = AtomicLong(0)
      val failure = AtomicReference<Exception?>(null)
      val pool = Executors.newFixedThreadPool(threads.coerceIn(1, chunks.coerceAtLeast(1))) { r -> Thread(r, "impala-fetch").apply { isDaemon = true } }
      try {
        val workers: List<Future<*>> = List(threads.coerceIn(1, chunks.coerceAtLeast(1))) {
          pool.submit {
            val buf = ByteArray(64 * 1024)
            while (failure.get() == null) {
              val i = next.getAndIncrement()
              if (i >= chunks) break
              val from = i * chunk
              val to = minOf(from + chunk, size) - 1
              var attempt = 0
              while (true) {
                var written = 0L
                try {
                  check()
                  val conn = when (mode) {
                    Mode.PARAM -> connect("$finalUrl${if ('?' in finalUrl) '&' else '?'}range=$from-$to").also { open += it }
                    Mode.HEADER -> openFollowing(finalUrl, "bytes=$from-$to").first
                  }
                  try {
                    val code = conn.responseCode
                    if (code !in 200..299) throw Exception("El servidor respondió HTTP $code")
                    if (mode == Mode.HEADER && code != 206) throw Exception("El servidor dejó de aceptar tramos")
                    conn.inputStream.use { input ->
                      while (from + written <= to) {
                        val n = input.read(buf, 0, minOf(buf.size.toLong(), to - from - written + 1).toInt())
                        if (n < 0) break
                        channel.write(ByteBuffer.wrap(buf, 0, n), from + written)
                        written += n
                        onBytes(done.addAndGet(n.toLong()), size)
                      }
                    }
                  } finally {
                    open -= conn
                    conn.disconnect()
                  }
                  if (from + written <= to) throw Exception("La conexión se cortó")
                  break
                } catch (e: Exception) {
                  done.addAndGet(-written)
                  if (e is DownloadCancelled || isCancelled() || ++attempt >= RETRIES) {
                    failure.compareAndSet(null, if (isCancelled()) DownloadCancelled() else e)
                    break
                  }
                  Thread.sleep(500L * attempt)
                }
              }
            }
          }
        }
        workers.forEach { runCatching { it.get() } }
      } finally {
        pool.shutdownNow()
      }
      failure.get()?.let { throw it }
      return size
    }
  }

  /** Sin tramos: lo que llegue por esta conexión, de seguido. */
  private fun single(conn: HttpURLConnection, file: File, total: Long?): Long {
    try {
      if (conn.responseCode !in 200..299) throw Exception("El servidor respondió HTTP ${conn.responseCode}")
      var done = 0L
      file.outputStream().use { out ->
        conn.inputStream.use { input ->
          val buf = ByteArray(64 * 1024)
          while (true) {
            check()
            val n = input.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
            done += n
            onBytes(done, total)
          }
        }
      }
      if (total != null && done < total) throw Exception("La conexión se cortó")
      return done
    } finally {
      open -= conn
      conn.disconnect()
    }
  }

  companion object {
    const val THREADS = 4
    /** 4 MB: tramos grandes para no gastar en conexiones, pequeños para repartir bien y reintentar poco. */
    const val CHUNK = 4L * 1024 * 1024
    private const val TIMEOUT_MS = 20_000
    private const val RETRIES = 3
    private const val MAX_REDIRECTS = 10
  }
}
