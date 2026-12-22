package expo.modules.impalaplayer

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.TransferListener
import androidx.media3.datasource.cache.CacheDataSink
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import java.io.File
import java.io.InterruptedIOException

/**
 * Caché en disco de lo que se descarga del servidor, compartida por el reproductor principal y el
 * fader del crossfade.
 *
 * Sin ella, en el relevo del crossfade el principal tenía que volver a pedir por red la canción que el
 * fader ya estaba sonando y buscar en ella (en FLAC, varias peticiones): tardaba cientos de ms y cada
 * resincronización volvía a desfasarse, así que al cruzar los volúmenes se oía un salto atrás. Con la
 * caché, el principal lee del disco el tramo que el fader ya bajó, igual de rápido que un archivo local.
 *
 * Solo envuelve http(s): los archivos locales (file://, content://) los sigue leyendo DefaultDataSource
 * directamente. Y solo guarda los archivos originales (`format=raw`): un flujo transcodificado (ahorro de
 * datos) anuncia una longitud estimada que no coincide con la real, y guardarla puede hacer fallar con EOF la
 * búsqueda del final del Ogg. Se vacía al crear el servicio, para que nunca sirva una versión vieja.
 */
@OptIn(UnstableApi::class)
internal object StreamCache {
  /** Cabe un episodio largo pre-descargado entero (1-2 h son 60-120 MB) además de la música. */
  private const val MAX_BYTES = 600L * 1024 * 1024
  /** Fragmentos pequeños: lo que el fader descargó queda legible para el principal casi al momento. */
  private const val FRAGMENT_BYTES = 512L * 1024

  private var cache: SimpleCache? = null

  /** La caché vigente (la crea si hace falta): EpisodePrefetch escribe en ella lo que el reproductor leerá. */
  @Synchronized
  fun cache(context: Context): SimpleCache = cache ?: create(context.applicationContext).also { cache = it }

  @Synchronized
  fun dataSourceFactory(context: Context, upstream: DataSource.Factory): DataSource.Factory {
    val c = cache(context)
    val cached = CacheDataSource.Factory()
      .setCache(c)
      .setUpstreamDataSourceFactory(upstream)
      .setCacheWriteDataSinkFactory(CacheDataSink.Factory().setCache(c).setFragmentSize(FRAGMENT_BYTES))
      .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
    // Episodios: el reproductor solo lee de la caché; quien escribe es EpisodePrefetch. Si el reproductor también
    // escribiera, al abrir el archivo se quedaría reservado todo lo que falta por bajar y la pre-descarga no podría
    // guardar nada. Cuando lee de la red, cada 100 KB mira si la pre-descarga ya tiene lo siguiente y pasa al disco.
    val readOnly = CacheDataSource.Factory()
      .setCache(c)
      .setUpstreamDataSourceFactory(upstream)
      .setCacheWriteDataSinkFactory(null)
      .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
    return DataSource.Factory { RawOnly(cached.createDataSource(), readOnly.createDataSource(), upstream.createDataSource()) }
  }

  /** Abre con la caché los originales del servidor (y los episodios, solo leyendo) y sin ella todo lo demás. */
  private class RawOnly(private val cached: DataSource, private val episode: DataSource, private val plain: DataSource) : DataSource {
    private var current: DataSource? = null

    override fun addTransferListener(transferListener: TransferListener) {
      cached.addTransferListener(transferListener)
      episode.addTransferListener(transferListener)
      plain.addTransferListener(transferListener)
    }

    override fun open(dataSpec: DataSpec): Long {
      if (dataSpec.uri.scheme == PENDING_SCHEME) waitUntilCancelled()
      val source = when {
        dataSpec.uri.fragment == EPISODE_FRAGMENT -> episode
        cacheable(dataSpec.uri) -> cached
        else -> plain
      }
      current = source
      return source.open(dataSpec)
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int =
      checkNotNull(current).read(buffer, offset, length)

    override fun getUri(): Uri? = current?.uri

    override fun getResponseHeaders(): Map<String, List<String>> = current?.responseHeaders ?: emptyMap()

    override fun close() {
      try {
        current?.close()
      } finally {
        current = null
      }
    }
  }

  /**
   * Originales del servidor (`format=raw`) y el audio de YouTube (googlevideo.com, archivos de tamaño fijo): la
   * vista previa lo baja y, al abrirla en el reproductor grande, el principal empieza desde lo ya descargado.
   */
  private fun cacheable(uri: Uri): Boolean =
    uri.getQueryParameter("format") == "raw" || uri.host?.endsWith(".googlevideo.com") == true

  /**
   * Canción guardada sin descargar cuyo audio la app aún está pidiendo: se queda cargando hasta que la app ponga el
   * enlace de verdad (reloadTrack) o la quite de la cola; ambas cosas cancelan la carga, que interrumpe este hilo.
   * Fallar aquí no serviría: ExoPlayer adelanta la carga de la siguiente y su error cortaría el final de la que suena.
   */
  const val PENDING_SCHEME = "impala-yt"

  private fun waitUntilCancelled(): Nothing {
    try {
      while (true) Thread.sleep(60_000)
    } catch (e: InterruptedException) {
      throw InterruptedIOException()
    }
  }

  /**
   * Marca que la app pone a los enlaces de los episodios (no se envía al servidor): el reproductor los lee de la
   * caché que llena EpisodePrefetch.
   */
  const val EPISODE_FRAGMENT = "impala-episode"

  /**
   * Para la vista previa: cada fuente pide la caché vigente (el servicio la libera al cerrarse y la vuelve a crear),
   * así nunca escribe en una ya liberada.
   */
  fun lazyDataSourceFactory(context: Context, upstream: DataSource.Factory): DataSource.Factory {
    val app = context.applicationContext
    return DataSource.Factory { dataSourceFactory(app, upstream).createDataSource() }
  }

  @Synchronized
  fun release() {
    cache?.release()
    cache = null
  }

  private fun create(context: Context): SimpleCache {
    val dir = File(context.cacheDir, "stream-cache")
    val db = StandaloneDatabaseProvider(context)
    runCatching { SimpleCache.delete(dir, db) }
    return SimpleCache(dir, LeastRecentlyUsedCacheEvictor(MAX_BYTES), db)
  }
}
