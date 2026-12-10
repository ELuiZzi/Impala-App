# Impala 1.7.2

## Correcciones y mejoras

- **Álbumes completos**: al descargar una canción de un álbum de YouTube, el álbum de tu biblioteca solo mostraba las
  canciones descargadas. Ahora, debajo de las tuyas, sale «Más de este álbum en YouTube» con las que te faltan, para
  escucharlas antes y descargarlas.
- **Canciones de YouTube en el reproductor grande**: mientras suena la vista previa de un resultado de YouTube, toca la
  canción en la barra para abrirla en el reproductor grande (sigue donde iba). También desde el menú «…» de cada
  resultado, con «Reproducir». Desde ahí puedes descargarla.
- **PC: menos uso de la tarjeta gráfica**: con Impala minimizado o escondido en la bandeja ya no se sigue dibujando la
  pantalla, y el fondo animado de Descubrir se pausa cuando la ventana no está al frente.
- **PC: órdenes desde otros programas**: otro programa (por ejemplo, un asistente de voz) puede pedirle a Impala que
  busque y reproduzca, pause o pase de canción. Instrucciones en `docs/ordenes-externas.md`.
- **Al día para 2027**: Impala usa las últimas versiones de sus librerías (Expo SDK 58 en el teléfono, Tauri 2.13 en
  el PC), con mejoras de seguridad y rendimiento, y la búsqueda de YouTube se actualizó para seguir funcionando.

## Instalar

**Teléfono**: si ya tienes Impala 1.7.1 (o anterior), la app te avisará de esta versión y la instala encima
conservándolo todo. También puedes descargar `Impala-1.7.2.apk` (Android 7 o superior, arm64) y abrirlo.

**PC — esta vez hay que instalarla a mano**: Impala para PC 1.7.1 o anterior **no** se actualizará solo a esta
versión (cambió la llave con la que se firman las actualizaciones). Descarga `Impala_1.7.2_x64-setup.exe` y ábrelo:
se instala encima y conserva tu música, tus playlists y tu sesión. Desde la 1.7.2, las siguientes versiones vuelven a
llegar solas.

Código y documentación: https://github.com/ELuiZzi/Impala-App
