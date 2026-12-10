# Órdenes desde otros programas (PC)

Otro programa (por ejemplo, el asistente de voz) puede controlar Impala para PC ejecutando el mismo
`impala-desktop.exe` con argumentos:

```powershell
$impala = "$env:LOCALAPPDATA\Impala\impala-desktop.exe"
& $impala --impala-cmd play --query "tame impala"      # busca y reproduce
& $impala --impala-cmd play --query "currents" --type album
& $impala --impala-cmd pause
& $impala --impala-cmd resume
& $impala --impala-cmd toggle                          # reproducir / pausar
& $impala --impala-cmd next
& $impala --impala-cmd prev
```

| Orden    | Qué hace |
|----------|----------|
| `play`   | Con `--query`: busca en la biblioteca activa (la música del PC o el servidor propio) y reproduce. Sin `--query`: reanuda. |
| `resume` | Reanuda. |
| `pause`  | Pausa (`stop` hace lo mismo). |
| `toggle` | Reproducir / pausar. |
| `next`   | Siguiente canción. |
| `prev`   | Anterior (`previous` también vale; como el botón, si la canción lleva más de 3 s vuelve a su inicio). |

También vale `--impala-cmd=play --query="tame impala"`.

## Qué reproduce `play --query`

Sin acentos, mayúsculas ni signos, en este orden:

1. **Nombre exacto**: playlist → artista → álbum → canción.
2. **Nombre parecido** (uno contiene al otro, por palabras completas), en el mismo orden.
3. **"X de Y"**: la canción o el álbum X del artista Y ("borderline de tame impala").
4. Si nada de eso: las canciones que encontró la búsqueda.

- Artista: todas sus canciones, en aleatorio.
- Álbum y playlist: en orden.
- Canción: esa, y detrás las demás que encontró la búsqueda.

`--type artista|album|playlist|cancion` obliga a buscar solo ese tipo (también acepta `lista`, `disco`, `artist`,
`song`). Si no encuentra nada, Impala muestra «No encontré …».

## Cómo funciona

- Si Impala ya está abierto, Windows arranca una segunda copia que le pasa los argumentos a la abierta y se cierra
  enseguida (plugin `single-instance`). La ventana **no** sale al frente: la música cambia sin interrumpir lo que
  estés haciendo. Abrir Impala sin `--impala-cmd` sigue mostrando la ventana, como siempre.
- Si estaba cerrado, arranca normalmente y cumple la orden en cuanto el reproductor está listo.
- Las órdenes esperan en una cola en Rust hasta que la app web las recoge, así que no se pierden si llegan mientras
  carga.

Código: `desktop/src-tauri/src/remote.rs` (argumentos y cola), `app/src/components/desktop/remote.ts` (cumplirlas)
y `app/src/player/remotePick.ts` (qué reproducir; pruebas en `app/test/remotePick.test.mjs`).
