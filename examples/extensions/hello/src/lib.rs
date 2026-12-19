//! Extension Atlas d'exemple, en Rust : une commande qui salue, et deux qui montrent les limites
//! de l'hôte (durée et mémoire). Compilation : `cargo build --release --target wasm32-wasip2`.

wit_bindgen::generate!({ world: "extension", path: "../../../crates/atlas-ext-host/wit" });

use atlas::api::window::{Level, show_message};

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
}

export!(Hello);
