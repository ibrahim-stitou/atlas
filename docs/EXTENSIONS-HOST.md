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
  version dans `atlas-releases`, vérifié par sa signature (clé des mises à jour), téléchargé **la première fois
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

### API (WIT, version `atlas:api@0.1.1`)

Ce que l'hôte offre à l'extension (imports), par paquets, chacun soumis à un droit :

| Paquet | Contenu | Droit |
|---|---|---|
| `commands` | Déclarer et exécuter des commandes de la palette (`contributes.commands`, `run-command`) | — |
| `window` | Notifications, question à choix, choix rapide (palette), saisie, texte dans la barre d'état | — |
| `editor` | Document actif (chemin, langage, texte), sélection, modifications, décorations, ouverture d'un fichier à une ligne | `workspace:read`, `workspace:write` |
| `workspace` | Lire, écrire, chercher des fichiers du projet (motifs `*`, `**`, `?`, `{a,b}`) | `workspace:read`, `workspace:write` |
| `diagnostics` | Problèmes d'un fichier (`contributes.diagnostics`, export `diagnose`) | `workspace:read` |
| `terminal` | Lancer une commande dans un terminal d'Atlas ; lister et lancer les tâches du projet | `terminal` |
| `views` | Arbres dans la barre latérale (`contributes.views`), panneaux web isolés | — |
| `net` | Requêtes HTTP vers des domaines déclarés | `net:<domaine>` |
| `process` | Lancer un programme déclaré | `process:<programme>` |
| `secrets` | Stocker un jeton dans le coffre du système | `secrets` |
| `settings` | Lire ses paramètres (`contributes.configuration`, déjà fait en phase 1) | — |

Ce que l'extension fournit (exports) : `activate`, `run-command`, `diagnose`, et deux interfaces
facultatives : `language-provider` (complétion, survol, actions de code, mise en forme, qu'Atlas appelle
comme il appelle un serveur de langage) et `view-provider` (éléments des arbres, messages des panneaux).
Il n'y a pas de `deactivate` : l'instance est simplement abandonnée au déchargement, sans code à
exécuter.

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
2. **TypeScript** : ComponentizeJS, retenu au lot 3b (voir ci-dessous). Javy produit des modules WASI
   préview 1, sans imports WIT : il faudrait une couche d'adaptation pour l'API `atlas:api`.
3. Go (TinyGo) et Python (componentize-py) suivent sans travail d'Atlas, grâce aux composants.

## Découpage

| Lot | Contenu | Livrable vérifiable |
|---|---|---|
| 1 | `atlas-ext-host` minimal : charge un composant, limites mémoire et CPU, JSON-RPC ; API `commands` + `window` ; extension Rust d'exemple « Bonjour » | Une commande de la palette exécutée par une extension WebAssembly ; une extension en boucle infinie interrompue sans gel |
| 2 | Téléchargement à la demande, vérifié ; relance après plantage ; manifeste `main`, `activationEvents`, `permissions` ; écran des droits | Installer l'extension d'exemple sur un Atlas neuf télécharge l'hôte une seule fois |
| 3 | API `editor`, `workspace`, `diagnostics`, `settings` ; TypeScript (mesure ComponentizeJS ou Javy) | Une extension de vérification (ex. règles d'un framework) qui souligne des problèmes |
| 4 | `net`, `process`, `secrets`, journal des accès | Une extension qui interroge une API distante autorisée et une autre refusée |
| 4b | Profileur (temps d'activation, mémoire, appels lents) | Les extensions lentes ou gourmandes sont repérées et leur désactivation proposée (fait) |
| 5 | API 0.1.1 : questions, barre d'état, document actif, modifications, décorations, terminal et tâches, fournisseurs de langage, arbres, panneaux web | L'exemple « Bonjour » complète, survole, corrige et met en forme le Markdown, montre un arbre et un panneau isolé (fait) |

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

## Lot 2 : état

- **Téléchargement à la demande** : au premier besoin, Atlas télécharge l'hôte publié avec sa version
  (`atlas-releases`, `v<version>/atlas-ext-host-<cible>` et sa signature `.sig`), vérifie la signature
  minisign avec la clé publique des mises à jour (`tauri.conf.json`), puis l'installe dans
  `<données>/ext-host/<version>/` ; les versions précédentes sont retirées. Un binaire mal signé est refusé.
  La release compile et signe l'hôte pour Windows x64, macOS (Apple Silicon et Intel) et Linux x64 ; il
  n'est pas dans les installeurs. En développement, l'hôte placé à côté de l'exécutable d'Atlas (ou désigné
  par `ATLAS_EXT_HOST`) est utilisé.
- **Plantages** : une extension arrêtée (durée, mémoire, plantage) 3 fois de suite est désactivée, avec
  une notification « Réactiver ». L'hôte lui-même est relancé à la demande suivante s'il s'arrête.
- **Activation** (`activationEvents`) : `onStartupFinished` (ou `*`), `onLanguage:<id>` (fichier ouvert),
  `workspaceContains:<nom>` (à la racine du projet ; `**/` est ignoré) ; les commandes chargent toujours
  l'extension. Inutilisée depuis 10 minutes, une extension est déchargée.
- **Droits** (`permissions`) : `workspace:read`, `workspace:write`, `net:<domaine>`, `process:<programme>`,
  `secrets`. Une extension avec code ne se charge qu'après accord, à l'installation ou à l'activation ;
  une mise à jour qui demande de nouveaux droits les redemande. Accordés dans le réglage
  `extensions.granted`. Les API qui s'en servent arrivent aux lots 3 et 4.

## Lot 3 : état (API)

- **`editor`** : `active-file`, `selection` (droit `workspace:read`), `replace-selection`
  (`workspace:write`). L'hôte pose la question à Atlas pendant l'appel (`{ id: "h<n>", method, params }`
  sur sa sortie, réponse sur son entrée, 5 s au plus).
- **`workspace`** : `read-file` (`workspace:read`), `write-file` (`workspace:write`), chemins relatifs
  au projet ; `..`, chemins absolus et liens vers l'extérieur sont refusés. Les onglets non modifiés
  d'un fichier écrit sont relus.
- **`settings.get`** : valeur JSON d'un paramètre que l'extension déclare (`contributes.configuration`),
  et seulement les siens.
- **Analyse** (`diagnose`, `contributes.diagnostics` : langages ou `*`) : appelée à l'ouverture et à
  l'enregistrement d'un fichier du projet, si `workspace:read` est accordé ; les problèmes rejoignent
  la vue Problèmes et le soulignement de l'éditeur, avec l'extension comme source.
- Les droits sont vérifiés par l'hôte à chaque appel (projet ouvert et droits accordés transmis par
  Atlas), et non par l'extension.
- TypeScript : lot 3b.

## Lot 3b : état (TypeScript)

- **ComponentizeJS** compile un module JavaScript (sortie de `tsc`) en composant à partir du même
  `atlas.wit` ; `jco guest-types` donne les types TypeScript de l'API. Exemple :
  [`examples/extensions/hello-ts`](../examples/extensions/hello-ts). Rien ne change dans Atlas ni
  dans l'hôte pour l'API : une extension TypeScript est un composant comme un autre.
- **Mesures** (Windows x64, hôte compilé en release, exemple identique en Rust et en TypeScript) :

  | | Rust | TypeScript |
  | --- | --- | --- |
  | Taille du composant | 72 Ko | 11,4 Mo |
  | Premier chargement (compilation) | 33 à 73 ms | 2,9 à 4,1 s |
  | Lancement suivant de l'hôte (cache disque) | 4 ms | 101 ms |
  | Rechargement après un arrêt (cache mémoire) | 1 ms | 11 à 22 ms |
  | Code compilé en cache | 268 Ko | 38,7 Mo |
  | Appel d'une commande | < 1 ms | 1 ms |
  | Analyse de 4 000 lignes | 18 ms | 140 ms |

- **Cache des composants compilés** : l'hôte garde le code machine de chaque composant en mémoire
  (rechargement immédiat après un arrêt) et sur disque, dans `<cache d'Atlas>/ext-host/`
  (`ATLAS_EXT_CACHE`), sous une clé qui couvre le contenu du composant, la version de l'hôte et la
  compatibilité du moteur. Un fichier de cache illisible est recompilé ; inutilisé depuis 30 jours, il
  est retiré. Le cache est relu comme du code de confiance (`Component::deserialize`) : il vit dans le
  dossier de l'utilisateur, au même niveau de confiance qu'Atlas.
- Les 64 Mo de mémoire suffisent au moteur JavaScript embarqué ; la boucle sans fin est interrompue
  à 5 s comme en Rust.

## Lot 4 : état (réseau, programmes, secrets)

- **`net.fetch`** (droit `net:<domaine>`, sous-domaines compris : `net:github.com` couvre
  `api.github.com`, pas `evilgithub.com`) : HTTPS seulement, adresses avec identifiants refusées,
  redirections non suivies (une redirection vers un autre domaine échapperait au droit), 30 s et 10 Mo
  au plus. L'hôte passe par `curl` (présent sous Windows 10+, macOS et Linux) plutôt que d'embarquer une
  pile TLS : l'hôte ne grossit pas, et les certificats du système sont ceux de `curl`.
- **`process.run`** (droit `process:<nom>`, nom exact) : programme cherché dans le `PATH`, lancé sans
  shell avec ses arguments tels quels, dans un dossier du projet (racine par défaut), sans fenêtre ;
  arrêté après 30 s, sortie limitée à 1 Mo. Seul un nom simple est accepté (pas de chemin).
- **`secrets`** (droit `secrets`) : `get`, `set`, `delete`, dans le coffre du système (Gestionnaire
  d'identification Windows, trousseau macOS, Secret Service sous Linux), comme les identifiants de
  Claude. Chaque extension a les siens (`<extension>/<clé>` dans le service « Atlas extensions ») et
  ne voit pas ceux des autres.
- **Temps d'appel** : les 5 s d'un appel ne comptent que le code de l'extension. Le temps passé dans
  l'API (réseau, programme, question à Atlas) est décompté de l'échéance ; au-delà de 150 s d'API dans
  un même appel, les accès suivants sont refusés, pour rester sous l'attente d'Atlas (300 s depuis le
  lot 5, qui permet de poser des questions à l'utilisateur ; 40 s et 60 s avant).
- **Journal des accès** : chaque accès réseau, programme ou secret, accordé ou refusé, est signalé à
  Atlas (`access` : extension, type, cible). Atlas garde les 200 derniers depuis son lancement, visibles
  dans la palette (« Extensions : journal des accès »). Les valeurs des secrets n'y figurent pas, seulement
  la clé et l'action.
- Exemples : `hello` (Rust) gagne `hello.git`, `hello.zen` et `hello.secret` ; `hello-ts` gagne
  `hellots.zen`. Sans le droit, l'appel échoue avec « droit … non accordé » et le refus est journalisé.
- Profileur : lot 4b.

## Lot 4b : état (profileur)

- **Mesures par extension**, tenues par l'hôte depuis son lancement : chargements, temps du dernier
  chargement (composant compilé ou relu du cache, puis démarrage et `activate`), mémoire réservée
  (instance chargée et plus haute vue), nombre d'appels, temps cumulé dans le code de l'extension et
  dans l'API, appels lents (plus d'une seconde de code) et arrêts, et les 5 appels les plus lents.
- **Palette** : « Extensions : profil (temps, mémoire, appels lents) » liste les extensions avec code
  appelées, les plus coûteuses en tête (arrêts et appels lents, puis temps de code) ; en choisir une
  propose de la désactiver.
- **Appel lent** : au premier appel d'une extension qui dépasse une seconde dans son code, Atlas le
  signale (« … ralentit Atlas ») avec « Désactiver » et « Profil », une fois par extension et par
  lancement. Le temps passé à attendre le réseau, un programme ou Atlas n'est pas compté : une requête
  lente n'est pas la faute de l'extension.
- La mémoire est relevée par le limiteur de Wasmtime (somme des agrandissements de mémoire de
  l'instance) : c'est la mémoire réservée par l'extension, sous la limite de 64 Mo par mémoire.

## Lot 5 : état (API 0.1.1)

- **Version** : `atlas:api@0.1.1`, annoncée par `ping` (`api`). Les ajouts sont des fonctions dans les
  interfaces existantes ou de nouvelles interfaces, et des exports facultatifs : un composant compilé
  pour 0.1.0 se charge sans changement (Wasmtime accepte une version mineure plus récente de
  l'interface). Vérifié avec les exemples `hello` et `hello-ts` compilés au lot 4.
- **Mondes** : `extension` (inchangé), `extension-language` (+ `language-provider`),
  `extension-views` (+ `view-provider`), `extension-full` (les deux). L'hôte cherche chaque export
  facultatif à l'instanciation ; appeler une fonction de langage d'une extension qui ne l'exporte pas
  est une erreur claire, pas un plantage.
- **Fenêtre** : `ask` (question avec au plus 5 choix, dans la palette), `quick-pick` (au plus 5000
  éléments), `input-box`, `set-status` (texte dans la barre d'état, effacé à la désactivation). L'hôte
  attend la réponse de l'utilisateur jusqu'à 120 s (5 s pour les autres questions à Atlas). Les
  questions de l'hôte sont traitées une à une : tant qu'une question attend l'utilisateur, les autres
  appels de cette extension attendent aussi.
- **Éditeur** : `active-document` (chemin relatif, langage, texte ; `workspace:read`), `apply-edits`
  (modifications UTF-16 comme LSP, appliquées dans l'éditeur si le fichier est ouvert, annulables par
  `Ctrl+Z`, sinon écrites sur le disque ; `workspace:write`), `set-decorations` (surlignage,
  soulignement, texte atténué, texte après la plage, info-bulle ; au plus 5000 par fichier et par clé),
  `open-file` (à une ligne).
- **Espace de travail** : `find-files(motif, max)` : `.git`, `node_modules` et `target` sont ignorés,
  200 000 entrées parcourues au plus, résultats triés, temps compté comme temps d'API.
- **Terminal** (droit `terminal`) : `run` ouvre un terminal d'Atlas dans un dossier du projet et y
  lance la commande dans le shell par défaut, sous les yeux de l'utilisateur (contrairement à
  `process.run`, sans sortie rendue à l'extension). `tasks` et `run-task` listent et lancent les tâches
  détectées par Atlas (scripts npm, composer, cargo, `tasks.json`…). Chaque appel est journalisé.
- **Fournisseurs de langage** (`contributes.languageFeatures` dans le manifeste : langages et fonctions) :
  complétion (troisième source après le serveur de langage et les extraits), survol (joint à celui du
  serveur), actions de code (ajoutées au menu `Ctrl+.`, ou seules sans serveur), mise en forme (quand
  aucun serveur ne sait le faire, y compris à l'enregistrement). Positions en UTF-16.
- **Arbres** (`contributes.views` dans le manifeste, forme de VS Code) : une icône « Vues des extensions » apparaît
  dans la barre d'activité ; chaque nœud est demandé à `view-provider.children` au déploiement ; un
  élément peut porter une commande, appelée avec son identifiant ; `views.refresh` redemande l'arbre.
- **Panneaux** : `views.show-panel(id, titre, html)` ouvre un onglet « Extension » dans le panneau du
  bas. La page (2 Mo au plus) est servie par le protocole `atlas-panel` avec la politique
  `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:` dans une
  iframe `sandbox="allow-scripts"` : pas de réseau, pas d'accès à Atlas ni à ses données, origine
  opaque. `window.atlas.postMessage` envoie un message à `view-provider.panel-message`, et
  `views.post-message` en renvoie à la page (`message` sur `window`).
- Atlas attend désormais 300 s la réponse de l'hôte (questions à l'utilisateur comprises) ; le budget
  d'API d'un appel passe à 150 s.
- Exemple `hello` : `hello.ask`, `hello.decorate`, `hello.find`, `hello.terminal`, `hello.task`,
  `hello.panel`, la vue « Marqueurs » et les fonctions de langage sur les marqueurs `TODO`, `FIXME` et
  `NOTE` du Markdown. L'exemple TypeScript reste sur l'API 0.1.0, ce qui vérifie la compatibilité.
