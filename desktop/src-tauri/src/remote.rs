//! Órdenes desde otros programas (p. ej. un asistente de voz): se pasan como argumentos al ejecutable.
//!
//!   impala-desktop.exe --impala-cmd play --query "tame impala" [--type artista|album|playlist|cancion]
//!   impala-desktop.exe --impala-cmd pause | resume | toggle | next | prev
//!
//! Si Impala ya está abierto, el plugin single-instance le pasa los argumentos a esa instancia (y la nueva se
//! cierra); si no, arranca con ellos. Las órdenes esperan en una cola hasta que la app web las recoge con
//! `remote_take` (ver app/src/components/desktop/RemoteCommands.web.tsx): así no se pierden si llegan mientras la
//! ventana aún carga. Ver docs/ordenes-externas.md.

use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct RemoteCommand {
    cmd: String,
    query: Option<String>,
    #[serde(rename = "type")]
    kind: Option<String>,
}

#[derive(Default)]
pub struct Pending(pub Mutex<Vec<RemoteCommand>>);

/// Lee `--impala-cmd X [--query Q] [--type T]` (también `--opción=valor`). None si no hay orden.
pub fn parse(args: &[String]) -> Option<RemoteCommand> {
    let mut cmd = None;
    let mut query = None;
    let mut kind = None;
    let mut i = 0;
    while i < args.len() {
        let (flag, inline) = match args[i].split_once('=') {
            Some((f, v)) if f.starts_with("--") => (f, Some(v.to_string())),
            _ => (args[i].as_str(), None),
        };
        let slot = match flag {
            "--impala-cmd" => &mut cmd,
            "--query" => &mut query,
            "--type" => &mut kind,
            _ => {
                i += 1;
                continue;
            }
        };
        let value = match inline {
            Some(v) => Some(v),
            None => {
                i += 1;
                args.get(i).cloned()
            }
        };
        *slot = value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
        i += 1;
    }
    Some(RemoteCommand { cmd: cmd?.to_lowercase(), query, kind: kind.map(|k| k.to_lowercase()) })
}

/// Encola la orden y avisa a la ventana (si ya cargó, la recoge en el acto; si no, al montar).
pub fn deliver(app: &AppHandle, command: RemoteCommand) {
    if let Ok(mut pending) = app.state::<Pending>().0.lock() {
        pending.push(command);
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.eval("window.__impalaRemote && window.__impalaRemote()");
    }
}

/// Las órdenes que esperan, en orden de llegada (la cola queda vacía).
#[tauri::command]
pub fn remote_take(pending: State<Pending>) -> Vec<RemoteCommand> {
    pending.0.lock().map(|mut p| std::mem::take(&mut *p)).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        std::iter::once("impala-desktop.exe").chain(list.iter().copied()).map(String::from).collect()
    }

    #[test]
    fn sin_orden() {
        assert_eq!(parse(&args(&[])), None);
        assert_eq!(parse(&args(&["--query", "x"])), None);
    }

    #[test]
    fn play_con_busqueda_y_tipo() {
        let c = parse(&args(&["--impala-cmd", "PLAY", "--query", " tame impala ", "--type=Artista"])).unwrap();
        assert_eq!(c.cmd, "play");
        assert_eq!(c.query.as_deref(), Some("tame impala"));
        assert_eq!(c.kind.as_deref(), Some("artista"));
    }

    #[test]
    fn orden_sola() {
        let c = parse(&args(&["--impala-cmd=next"])).unwrap();
        assert_eq!((c.cmd.as_str(), c.query, c.kind), ("next", None, None));
    }
}
