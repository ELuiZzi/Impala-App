package expo.modules.impalaplayer

import android.content.Context
import android.net.ConnectivityManager
import android.net.Uri
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.TransferListener
import androidx.media3.datasource.cache.CacheDataSink
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.CacheWriter
import androidx.media3.datasource.cache.ContentMetadataMutations
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.max
import kotlin.math.min

/**
 * Mientras suena un episodio sin descargar, lo va bajando a StreamCache (la caché en disco que lee el reproductor)
 * con varias conexiones a la vez, empezando por donde se escucha. Si luego la conexión empeora, el reproductor
 * sigue leyendo del disco sin trabarse.
 *
 * Con Wi-Fi o una red sin límite de datos baja el episodio entero; con datos móviles, solo lo que viene
 * ([METERED_AHEAD_BYTES], ~20 min): no se gastan datos en lo que quizá no se escuche.
 *
 * Una sola pre-descarga a la vez: al poner otro episodio (o música) la anterior se detiene. Lo ya bajado se queda
 * en la caché (si se vuelve al episodio en la misma sesión, no se baja otra vez).
 */
@OptIn(UnstableApi::class)
internal object EpisodePrefetch {
  private const val TAG = "ImpalaPrefetch"
  private const val THREADS = 3
  /** Tramos de 2 MB (~2 min a 128 kbps): los primeros llegan en seguida y se reparten bien entre conexiones. */
  private const val SEGMENT_BYTES = 2L * 1024 * 1024
  private const val METERED_AHEAD_BYTES = 20L * 1024 * 1024

  private class Job(val url: String) {
    @Volatile var cancelled = false
    val writers = java.util.concurrent.ConcurrentHashMap.newKeySet<CacheWriter>()
  }

  private var job: Job? = null
  /** Hilos según haga falta: una pre-descarga cancelada que aún cierra conexiones no frena a la nueva. */
  private val pool = Executors.newCachedThreadPool { r -> Thread(r, "impala-prefetch").apply { isDaemon = true } }

  /** Empieza a bajar `url` desde `startFraction` (0-1, la posición del episodio). Si ya se bajaba, se reordena. */
  @Synchronized
  fun start(context: Context, url: String, startFraction: Double, userAgent: String) {
    stop()
    val current = Job(url).also { job = it }
    val app = context.applicationContext
    pool.execute { runCatching { run(app, current, startFraction.coerceIn(0.0, 1.0), userAgent) }.onFailure { Log.w(TAG, "pre-descarga detenida: ${it.message}") } }
  }

  @Synchronized
  fun stop() {
    job?.let { j ->
      j.cancelled = true
      j.writers.forEach { it.cancel() }
    }
    job = null
  }

  private fun unmetered(context: Context): Boolean {
    val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    return cm.activeNetwork != null && !cm.isActiveNetworkMetered
  }

  private fun http(userAgent: String) = DefaultHttpDataSource.Factory()
    .setUserAgent(userAgent)
    .setConnectTimeoutMs(15_000)
    .setReadTimeoutMs(30_000)
    .setAllowCrossProtocolRedirects(true)

  private fun isYoutube(uri: Uri) = uri.host?.endsWith(".googlevideo.com") == true

  /** Tamaño del archivo: el de la URL de YouTube (clen) o el que dice el servidor al pedirle un byte. */
  private fun lengthOf(uri: Uri, userAgent: String): Long? {
    if (isYoutube(uri)) return uri.getQueryParameter("clen")?.toLongOrNull()
    val source = http(userAgent).createDataSource()
    return try {
      val opened = source.open(DataSpec.Builder().setUri(uri).setPosition(0).setLength(1).build())
      source.responseHeaders.entries
        .firstOrNull { it.key.equals("Content-Range", ignoreCase = true) }
        ?.value?.firstOrNull()?.substringAfter('/')?.trim()?.toLongOrNull()
        ?: opened.takeIf { it > 1 }
    } finally {
      runCatching { source.close() }
    }
  }

  private fun run(context: Context, job: Job, startFraction: Double, userAgent: String) {
    val uri = Uri.parse(job.url)
    val total = lengthOf(uri, userAgent)
    if (total == null) {
      Log.w(TAG, "sin tamaño, no se pre-descarga")
      return
    }
    if (job.cancelled) return
    val cache = StreamCache.cache(context)
    // El tamaño total, para que el reproductor sepa dónde acaba sin preguntar a la red (sin conexión, al final).
    runCatching {
      cache.applyContentMetadataMutations(job.url, ContentMetadataMutations().also { ContentMetadataMutations.setContentLength(it, total) })
    }
    val upstream: DataSource.Factory = if (isYoutube(uri)) RangeParamDataSource.Factory(http(userAgent)) else http(userAgent)

    // Tramos desde donde se escucha hasta el final y luego lo de antes (por si se retrocede).
    val first = ((total * startFraction).toLong() / SEGMENT_BYTES) * SEGMENT_BYTES
    val starts = (generateSequence(first) { it + SEGMENT_BYTES }.takeWhile { it < total } +
      generateSequence(0L) { it + SEGMENT_BYTES }.takeWhile { it < first }).toList()
    val next = AtomicInteger(0)
    val done = java.util.concurrent.CountDownLatch(THREADS)
    val t0 = System.currentTimeMillis()
    repeat(THREADS) {
      pool.execute {
        try {
          val source = CacheDataSource.Factory()
            .setCache(cache)
            .setUpstreamDataSourceFactory(upstream)
            .setCacheWriteDataSinkFactory(CacheDataSink.Factory().setCache(cache).setFragmentSize(512L * 1024))
            .createDataSource()
          while (!job.cancelled) {
            val i = next.getAndIncrement()
            if (i >= starts.size) break
            val from = starts[i]
            // Con datos móviles, solo lo que viene después de la posición.
            if (!unmetered(context) && (from < first || from - first >= METERED_AHEAD_BYTES)) continue
            val spec = DataSpec.Builder().setUri(uri).setPosition(from).setLength(min(SEGMENT_BYTES, total - from)).build()
            val writer = CacheWriter(source, spec, null, null)
            job.writers += writer
            var attempt = 0
            while (!job.cancelled) {
              try {
                writer.cache()
                break
              } catch (e: Exception) {
                if (job.cancelled || ++attempt >= 3) throw e
                Thread.sleep(1000L * attempt)
              }
            }
            job.writers -= writer
          }
        } catch (e: Exception) {
          if (!job.cancelled) Log.w(TAG, "un tramo falló: ${e.message}")
        } finally {
          done.countDown()
        }
      }
    }
    done.await()
    if (!job.cancelled) Log.i(TAG, "pre-descarga lista: ${total / 1024} KB en ${max(1, System.currentTimeMillis() - t0)} ms")
  }

  /**
   * Para el audio de YouTube: el tramo se pide con el parámetro `range=` en vez de la cabecera Range (con la
   * cabecera, YouTube lo manda a velocidad de reproducción). Va por debajo de la caché: la clave sigue siendo la URL
   * original, la misma que lee el reproductor.
   */
  private class RangeParamDataSource(private val upstream: DataSource) : DataSource {
    class Factory(private val upstream: DataSource.Factory) : DataSource.Factory {
      override fun createDataSource(): DataSource = RangeParamDataSource(upstream.createDataSource())
    }

    override fun addTransferListener(transferListener: TransferListener) = upstream.addTransferListener(transferListener)

    override fun open(dataSpec: DataSpec): Long {
      if (dataSpec.length == C.LENGTH_UNSET.toLong()) return upstream.open(dataSpec)
      val end = dataSpec.position + dataSpec.length - 1
      val url = dataSpec.uri.toString().substringBefore('#')
      val ranged = Uri.parse("$url${if ('?' in url) '&' else '?'}range=${dataSpec.position}-$end")
      return upstream.open(dataSpec.buildUpon().setUri(ranged).setPosition(0).setKey(null).build())
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int = upstream.read(buffer, offset, length)

    override fun getUri(): Uri? = upstream.uri

    override fun getResponseHeaders(): Map<String, List<String>> = upstream.responseHeaders

    override fun close() = upstream.close()
  }
}
