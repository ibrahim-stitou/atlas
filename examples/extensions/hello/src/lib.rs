//! Extension Atlas d'exemple, en Rust : une commande qui salue, une qui met la sélection en
//! majuscules, une analyse qui signale les marqueurs (`TODO` par défaut, paramètre `hello.marker`),
//! et deux commandes qui montrent les limites de l'hôte (durée et mémoire). Compilation : `cargo build --release --target wasm32-wasip2`.

wit_bindgen::generate!({ world: "extension", path: "../../../crates/atlas-ext-host/wit" });

use atlas::api::types::Level;
use atlas::api::window::show_message;
use atlas::api::{editor, settings};

struct Hello;

impl Guest for Hello {
    fn activate() -> Result<(), String> {
        Ok(())
    }

    fn run_command(command: String, _args: String) -> Result<String, String> {
        match command.as_str() {
            "hello.greet" => {
                show_message(Level::Info, "Bonjour depuis une extension WebAssembly !");
                Ok("\"ok\"".into())
            }
            // Droits `workspace:read` et `workspace:write`.
            "hello.upper" => {
                let text = editor::selection()?.ok_or("aucune sélection")?;
                editor::replace_selection(&text.to_uppercase())?;
                Ok(format!("{}", text.chars().count()))
            }
            // Boucle sans fin : l'hôte l'interrompt après 5 s, Atlas reste fluide.
            "hello.loop" => {
                let mut n: u64 = 0;
                loop {
                    n = std::hint::black_box(n.wrapping_add(1));
                }
            }
            // Mémoire sans fin : l'hôte refuse au-delà de 64 Mo.
            "hello.memory" => {
                let mut keep: Vec<Vec<u8>> = Vec::new();
                loop {
                    keep.push(vec![1; 1 << 20]);
                    std::hint::black_box(&keep);
                }
            }
            other => Err(format!("commande inconnue : {other}")),
        }
    }

    fn diagnose(_path: String, text: String) -> Vec<Diagnostic> {
        // Valeur JSON du paramètre : "\"FIXME\"".
        let marker = settings::get("hello.marker")
            .and_then(|v| v.trim().strip_prefix('"')?.strip_suffix('"').map(String::from))
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| "TODO".into());
        let mut found = Vec::new();
        for (line, content) in text.lines().enumerate() {
            if let Some(byte) = content.find(&marker) {
                let column = content[..byte].encode_utf16().count() as u32;
                found.push(Diagnostic {
                    line: line as u32,
                    column,
                    end_line: line as u32,
                    end_column: column + marker.encode_utf16().count() as u32,
                    severity: Level::Info,
                    message: format!("{marker} : reste à faire"),
                });
            }
        }
        found
    }
}

export!(Hello);
