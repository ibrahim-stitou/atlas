# Bonjour : extension Atlas avec code, en Rust

Composant WebAssembly qui implémente l'API [`atlas:api`](../../../crates/atlas-ext-host/wit/atlas.wit).
- `hello.greet` affiche un message ;
- `hello.upper` met la sélection en majuscules (droits `workspace:read` et `workspace:write`) ;
- `hello.git` lance `git --version` à la racine du projet (droit `process:git`) ;
- `hello.zen` lit `https://api.github.com/zen` (droit `net:api.github.com`) ;
- `hello.secret` incrémente un compteur gardé dans le coffre du système (droit `secrets`) ;
- l'analyse signale les `TODO` des fichiers Markdown et texte (`contributes.diagnostics`) ; le mot
  cherché se change avec le paramètre `hello.marker` ;
- `hello.loop` et `hello.memory` montrent que l'hôte interrompt une extension qui boucle (5 s) ou qui
  dépasse sa mémoire (64 Mo), sans geler Atlas.

```sh
rustup target add wasm32-wasip2
cargo build --release --target wasm32-wasip2
cp target/wasm32-wasip2/release/hello.wasm .
zip hello.atlasx atlas-extension.json hello.wasm
```

Installer ensuite `hello.atlasx` depuis la vue Extensions (« Installer depuis un fichier »), puis lancer
« Bonjour : saluer » dans la palette (`Ctrl+Maj+P`).
