# Impala 1.7.3

## Novedades

- **Un solo buscador**: ya no hay pestañas «Tu biblioteca / YouTube». Los resultados de YouTube son la base y lo que
  ya tienes lleva la palomita verde (tocarlo pone tu copia). Tus canciones que no están en YouTube salen arriba si su
  título es lo que buscaste, o al final en «Más en tu biblioteca». Sin conexión, tu biblioteca.
- **Recientes**: con el buscador vacío aparecen las canciones que escuchaste desde él y los artistas cuya página
  abriste. Tócalas para volver a ponerlas. Se guarda solo en tu equipo y se puede borrar.
- **YouTube directo al reproductor grande**: tocar una canción de YouTube ya no abre una vista previa, sino el
  reproductor grande con todo: letra, favorita, añadir a una playlist, velocidad y tono, potenciador, temporizador y
  volumen gradual (marcarla como favorita o añadirla a una playlist la descarga primero).
- **No se queda en bucle**: detrás de la canción que elegiste suenan 3 más del mismo artista y después una mezcla de
  canciones parecidas (la radio de YouTube Music) con más del artista. En un álbum de YouTube suena el álbum en orden.
- **Letra para las canciones de YouTube**, también antes de descargarlas.
- **Nueva fuente en la letra**: League Spartan, en el teléfono y en el PC.
- **Descargas más rápidas**: en el teléfono, cada canción se guarda en una fracción de segundo (antes tardaba varios
  segundos en prepararse). En el servidor, la descarga pasó de 6–10 s a ~1 s por canción.

## Correcciones

- **Versiones con otro artista**: una canción y su versión con otro artista (por ejemplo «expectations» de Olivia
  Rodrigo y la de Olivia Rodrigo con Chappell Roan) se tomaban por la misma: la segunda no se descargaba y sonaba la
  original. Ahora se distinguen, igual que los remix, las versiones en vivo o las sped up.
- **Las descargas ya no se quedan paradas** tras muchas canciones: si YouTube pide esperar se pausan solas y
  siguen, si se va la conexión esperan a que vuelva, y nada se queda colgado sin tener que cerrar la app.
- Descubrir tiene lista la siguiente canción antes de llegar a ella, y al abrir una canción de YouTube en grande el
  sped up / slowed entra suave en vez de saltar de golpe.

## Instalar

**Teléfono**: si ya tienes Impala 1.7.2 (o anterior), la app te avisará de esta versión y la instala encima
conservándolo todo. También puedes descargar `Impala-1.7.3.apk` (Android 7 o superior, arm64) y abrirlo.

**PC**: si tienes la 1.7.2, Impala se actualizará solo. Si tienes la 1.7.1 o anterior, descarga
`Impala_1.7.3_x64-setup.exe` y ábrelo una vez: se instala encima y conserva tu música, tus playlists y tu sesión.

Código y documentación: https://github.com/ELuiZzi/Impala-App
