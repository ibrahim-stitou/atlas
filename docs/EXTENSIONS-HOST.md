# Extensions avec code : étude du moteur (phase 2)

Étude du 19 décembre 2026, préalable à la phase 2 du backlog (section 20.3). Elle compare les moteurs
possibles sur des mesures réelles, puis propose une architecture et un découpage. Les choix ont été
arrêtés le même jour (voir [Décisions](#décisions)) ; le lot 1 est développé.

## Ce qu'on attend du moteur

1. **Léger** : l'installateur Windows d'Atlas fait 3 Mo (v0.4.0). Une extension ne doit rien coûter tant
   qu'elle ne sert pas.
2. **Isolé** : une extension ne bloque pas l'interface, ne fait pas planter l'IDE, et n'accède qu'à ce
   qu'on lui a accordé (fichiers, réseau, processus).
3. **Ouvert aux auteurs** : Rust d'abord, TypeScript ensuite, d'autres langages si possible.
4. **Stable** : une API versionnée, pour qu'une extension écrite aujourd'hui marche encore demain.

## Mesures

### Taille et démarrage (moteur WebAssembly dans le cœur Rust)

Programme minimal compilé avec le profil release d'Atlas (`opt-level = "s"`, LTO, `strip`), qui charge
un module WebAssembly et appelle une fonction, avec le comptage d'instructions (« fuel ») activé.
Windows x64, Wasmtime 51.0.2, wasmi 2.0.6.

| Moteur | Exécutable ajouté | Compressé (≈ installateur) | Démarrage + appel | Compilation release |
|---|---|---|---|---|
| Aucun (référence) | 0,11 Mo | 0,06 Mo | — | 3 s |
| **Wasmtime + Cranelift** (compilateur optimisant) | +5,3 Mo | +2,1 Mo | 5,8 ms | 5 min 35 |
| Wasmtime + Winch (compilateur rapide) | +5,0 Mo | +2,0 Mo | 5,2 ms | 6 min 33 |
| **wasmi** (interpréteur) | +0,75 Mo | +0,3 Mo | 0,7 ms | 1 min 40 |

Winch ne fait presque rien gagner sur Cranelift : il n'est pas retenu.

### Web Worker de la WebView (aucun moteur ajouté)

Testé dans Atlas, avec la CSP de production reproduite dans une iframe :

| Test | Résultat |
|---|---|
| CSP actuelle | Création du Worker **refusée** (`worker-src` retombe sur `default-src 'self'`) |
| CSP + `worker-src blob:` | Worker créé ; WebAssembly **refusé** ; réseau et `eval` refusés |
| CSP + `worker-src blob:` + `'wasm-unsafe-eval'` | WebAssembly **autorisé** ; réseau et `eval` toujours refusés |
| Appel des commandes d'Atlas depuis le Worker | **Refusé** : la clé IPC de Tauri n'existe que dans la page (`missing Tauri-Invoke-Key header`) |
| Boucle infinie dans le Worker | Interface fluide (20 pauses de 10 ms : 214 ms), arrêt du Worker immédiat |
| Mémoire épuisée par du JavaScript dans le Worker | **Toute la page d'Atlas se ferme** |
| Mémoire WebAssembly plafonnée par l'hôte (256 Mo) | Plafond respecté (`RangeError` à 255 Mo), page intacte |
| Origine | Celle d'Atlas (Worker `blob:`) : accès possible au stockage de la page (IndexedDB) ; un Worker `data:` a une origine opaque |

## Comparaison

| | Wasmtime | wasmi | Web Worker |
|---|---|---|---|
| Taille ajoutée | +2,1 Mo (installateur de 3 à ~5 Mo) | +0,3 Mo | 0 |
| Isolation mémoire | Plafond par extension (`ResourceLimiter`) | Plafond par extension | **Aucune pour le JavaScript** : un abus ferme l'IDE |
| Isolation CPU | Compteur d'instructions ou échéance, appel interrompu | Compteur d'instructions | Arrêt du Worker (bon) |
| Plantage d'une extension | Erreur rendue à l'hôte, IDE intact | Idem | Idem, sauf mémoire |
| API typée et multi-langage (WIT, composants) | **Oui**, liaisons générées (Rust, JS, Go, Python…) | Non : interface binaire à inventer et à maintenir | Non : API JavaScript à nous |
| TypeScript | Compilé en composant (ComponentizeJS ou Javy : taille à mesurer) | Idem, sans composants | **Natif**, le plus simple pour les auteurs |
| Vitesse | Compilé en code machine | Interprété, plusieurs fois plus lent | V8 (rapide) |
| Coût pour le développement d'Atlas | Compilation release +5,5 min (CI) | +1,5 min | Aucun |

Le Web Worker séduit par sa taille nulle, mais il échoue sur l'isolation : une extension qui gaspille
la mémoire ferme Atlas, sans parade pour le JavaScript. Il ne convient pas à du code venu d'inconnus.
wasmi est léger mais oblige à inventer et maintenir notre propre interface binaire, pour chaque langage :
c'est le coût que le modèle de composants de Wasmtime évite.

## Architecture retenue

**Wasmtime, dans un processus séparé téléchargé à la demande.**

- `atlas-ext-host` : petit exécutable Rust (Wasmtime + Cranelift + l'API Atlas), publié avec chaque
  version dans `atlas-releases`, vérifié par somme SHA-256 et signature, téléchargé **la première fois
  qu'on installe une extension avec code**, comme jdtls pour Java. L'installateur d'Atlas reste à 3 Mo, et
  qui n'utilise que des thèmes ou des grammaires ne paie rien.
- **Processus séparé** : même un défaut de Wasmtime ne fait pas tomber l'IDE ; Atlas relance l'hôte, et
  désactive une extension qui plante trois fois de suite.
- Dialogue Atlas ↔ hôte en JSON-RPC sur l'entrée et la sortie standard, comme les serveurs de langage
  qu'Atlas pilote déjà.
- Une instance par extension, chacune avec ses limites : 64 Mo de mémoire par défaut, échéance de 50 ms
  pour un appel qui bloque l'interface (actions de code, complétion), 5 s en arrière-plan.

```
Interface (SolidJS) ──IPC Tauri──► cœur Rust ──JSON-RPC──► atlas-ext-host ──WIT──► extension.wasm
                                     │                         (Wasmtime, limites, droits)
                                     └─ applique les droits : fichiers, réseau, processus
```

### API (WIT, version `atlas:api@0.1.0`)

Ce que l'hôte offre à l'extension (imports), par paquets, chacun soumis à un droit :

| Paquet | Contenu | Droit |
|---|---|---|
| `commands` | Déclarer et exécuter des commandes de la palette | — |
| `window` | Notifications, choix rapide (palette), saisie, barre d'état | — |
| `editor` | Document actif (texte, langage, sélection), modifications, décorations | — |
| `workspace` | Lire, écrire, chercher des fichiers du projet | `workspace:read`, `workspace:write` |
| `diagnostics` | Publier des problèmes | — |
| `net` | Requêtes HTTP vers des domaines déclarés | `net:<domaine>` |
| `process` | Lancer un programme déclaré | `process:<programme>` |
| `secrets` | Stocker un jeton dans le coffre du système | `secrets` |
| `settings` | Lire ses paramètres (`contributes.configuration`, déjà fait en phase 1) | — |

Ce que l'extension fournit (exports) : `activate`, `deactivate`, `run-command`, et des fournisseurs
facultatifs (actions de code, complétion, survol, mise en forme) qu'Atlas appelle comme il appelle un
serveur de langage.

### Activation et droits

- Le manifeste `.atlasx` gagne `main` (le `.wasm`), `activationEvents` (`onLanguage:php`,
  `onCommand:…`, `workspaceContains:composer.json`, `onStartupFinished`) et `permissions`.
- Une extension n'est chargée qu'au premier événement qui la concerne, et déchargée après 10 minutes
  d'inactivité.
- Les droits sont montrés à l'installation, révocables dans la vue Extensions, et chaque accès est noté
  dans un journal consultable.

### Langages des auteurs

1. **Rust** : `wit-bindgen`, cible `wasm32-wasip2`, le plus petit et le plus rapide. Premier langage pris
   en charge, avec le modèle `create-atlas-extension` (phase 5).
2. **TypeScript** : ComponentizeJS (moteur JavaScript embarqué dans chaque extension) ou Javy (moteur
   partagé). À mesurer au lot 3 avant de choisir.
3. Go (TinyGo) et Python (componentize-py) suivent sans travail d'Atlas, grâce aux composants.

## Découpage

| Lot | Contenu | Livrable vérifiable |
|---|---|---|
| 1 | `atlas-ext-host` minimal : charge un composant, limites mémoire et CPU, JSON-RPC ; API `commands` + `window` ; extension Rust d'exemple « Bonjour » | Une commande de la palette exécutée par une extension WebAssembly ; une extension en boucle infinie interrompue sans gel |
| 2 | Téléchargement à la demande, vérifié ; relance après plantage ; manifeste `main`, `activationEvents`, `permissions` ; écran des droits | Installer l'extension d'exemple sur un Atlas neuf télécharge l'hôte une seule fois |
| 3 | API `editor`, `workspace`, `diagnostics`, `settings` ; TypeScript (mesure ComponentizeJS ou Javy) | Une extension de vérification (ex. règles d'un framework) qui souligne des problèmes |
| 4 | `net`, `process`, `secrets`, journal des accès ; profileur (temps d'activation, mémoire, appels lents) | Une extension qui interroge une API distante autorisée et une autre refusée |

## Décisions

1. **Moteur** : Wasmtime (Cranelift) dans le processus séparé `atlas-ext-host`. Atlas ne grossit pas pour
   qui n'utilise pas d'extension avec code ; l'hôte sera téléchargé à la demande (lot 2).
2. **Langage des auteurs** : Rust seul au lot 1 ; TypeScript au lot 3, quand l'API se sera stabilisée.
3. **Compatibilité VS Code** (hôte Node) : écartée pour l'instant. Les contributions déclaratives des
   paquets `.vsix` restent importées ; leur code est signalé comme non pris en charge.

## Lot 1 : état

- `crates/atlas-ext-host` : exécutable qui lit des requêtes JSON sur l'entrée standard (une par ligne :
  `load`, `runCommand`, `unload`, `ping`) et y répond sur la sortie standard, où il écrit aussi les
  notifications des extensions (`showMessage`). API : [`wit/atlas.wit`](../crates/atlas-ext-host/wit/atlas.wit)
  (`window.show-message` ; exports `activate`, `run-command`).
- Limites par extension : 64 Mo de mémoire, 5 s par appel (interruption par époques Wasmtime, pas de
  10 ms). Au-delà, ou si elle plante, l'extension est déchargée ; elle est rechargée au prochain appel.
  WASI sans fichiers, réseau ni variables d'environnement.
- Atlas (`src-tauri/src/ext_host.rs`) lance l'hôte au premier appel, le relance s'il s'arrête et le
  juge bloqué après 15 s sans réponse. Le chemin du composant est recalculé et vérifié côté Rust : il ne
  peut pas sortir du dossier de l'extension.
- Manifeste : `main` (composant `.wasm`) et `contributes.commands` ; les commandes apparaissent dans la
  palette des extensions actives.
- Exemple : [`examples/extensions/hello`](../examples/extensions/hello) (une commande qui salue, une
  boucle sans fin, une mémoire sans fin).
- Pas encore livré avec Atlas : l'hôte se compile (`cargo build -p atlas-ext-host --release`) et se place à
  côté de l'exécutable d'Atlas, ou se désigne par la variable `ATLAS_EXT_HOST`. Le téléchargement à la
  demande est l'objet du lot 2.
