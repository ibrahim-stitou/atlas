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

Elle utilise aussi toute l'API 0.1.1 (monde `extension-full`) :
- `hello.ask` pose des questions : liste de choix, saisie, confirmation, puis texte dans la barre d'état ;
- `hello.decorate` surligne les marqueurs du fichier affiché (décorations) ;
- `hello.find` compte les fichiers Markdown du projet (`workspace.find-files`) ;
- `hello.terminal` lance `git status` dans un terminal d'Atlas (droit `terminal`) ;
- `hello.task` propose les tâches du projet (scripts npm, cargo, `tasks.json`…) et lance la tâche choisie ;
- `hello.panel` ouvre un panneau HTML qui échange des messages avec l'extension ;
- fonctions de langage pour Markdown et texte (`contributes.languageFeatures`) : complétion des
  marqueurs, survol, action « Retirer », mise en forme (espaces de fin de ligne) ;
- mention `@marqueurs` du panneau Claude (`contributes.contextProviders`) : joint au message les lignes
  qui portent le marqueur ; `@marqueurs:docs` ne garde que les fichiers dont le chemin contient « docs » ;
- vérification « Marqueurs laissés » (`contributes.agentChecks`) : sur le lot « Modifié par Claude » du
  panneau, signale chaque ligne qui porte le marqueur dans les fichiers que Claude a modifiés ;
- vue « Marqueurs » (`contributes.views`) : fichiers qui portent le marqueur, puis leurs lignes ; un clic
  ouvre la ligne (`hello.openMarker`).

```sh
rustup target add wasm32-wasip2
cargo build --release --target wasm32-wasip2
cp target/wasm32-wasip2/release/hello.wasm .
zip hello.atlasx atlas-extension.json hello.wasm
```

Installer ensuite `hello.atlasx` depuis la vue Extensions (« Installer depuis un fichier »), puis lancer
« Bonjour : saluer » dans la palette (`Ctrl+Maj+P`).
