# Architecture d'Atlas

## Vue d'ensemble

```
┌──────────────────────────── WebView (UI) ─────────────────────────────┐
│ SolidJS · CodeMirror 6 · xterm.js                                     │
│ Explorateur │ Onglets/Éditeur │ Panneau Claude │ Panneau du bas │ État │
└───────────────────────────────┬───────────────────────────────────────┘
                     invoke() / events (IPC Tauri)
┌───────────────────────────────┴───────────────────────────────────────┐
│ src-tauri (Rust) : commandes, état de l'application                   │
│  ├─ atlas-core    fs, arborescence (ignore), recherche, watcher       │
│  ├─ atlas-claude  processus `claude` en stream-json, sessions .jsonl  │
│  ├─ atlas-term    terminaux intégrés (portable-pty, ConPTY sous Win)  │
│  ├─ atlas-lsp     installation des serveurs de langage                │
│  ├─ atlas-git     Git (CLI `git`) et GitHub (CLI `gh`)                │
│  ├─ dap.rs        relais des adaptateurs de débogage (DAP)            │
│  └─ extensions    paquets, Open VSX, catalogue signé (ext_index.rs)   │
│       └─ atlas-ext-host  processus isolé des extensions WebAssembly   │
└───────────────────────────────────────────────────────────────────────┘
```

Les serveurs de langage, les adaptateurs de débogage, `git`, `gh` et `claude` sont des **processus enfants** :
Atlas les lance, leur parle sur stdin/stdout et les arrête quand on n'en a plus besoin.

### Principes

1. **Le travail lourd en Rust**, l'UI ne fait que de l'affichage.
2. **Rien n'est chargé tant qu'on n'en a pas besoin** : langages CodeMirror, serveurs LSP
   et extensions sont chargés à la demande, puis déchargés s'ils restent inactifs.
3. **Pas de second runtime** : pas de Node sidecar ; le CLI Claude est un processus enfant
   qui ne vit que pendant une conversation active.

## Carte du code

### Côté Rust

| Emplacement | Rôle | Points d'entrée |
|---|---|---|
| `apps/desktop/src-tauri/src/lib.rs` | démarrage, plugins, enregistrement de toutes les commandes | `run()` |
| `src-tauri/src/fs.rs` | 17 commandes : lecture, écriture atomique, arborescence, recherche, remplacement, corbeille, historique local, paramètres | `read_file`, `write_file`, `search`… |
| `src-tauri/src/git.rs` | 36 commandes : statut, diff, index, commit, branches, stash, tags, rebase, blame, journal, pull requests | délègue à `atlas-git` |
| `src-tauri/src/claude.rs` | 22 commandes : sessions `claude`, compte et identifiants, MCP, mémoire (`CLAUDE.md`), consommation | délègue à `atlas-claude` |
| `src-tauri/src/lsp.rs` | 8 commandes : lancement des serveurs de langage, relais JSON-RPC, recherche et installation | événements `lsp://…` |
| `src-tauri/src/dap.rs` | 4 commandes : lancement des adaptateurs de débogage (stdio ou TCP) et relais des messages DAP | événements `dap://…` |
| `src-tauri/src/terminal.rs` | 5 commandes : création, écriture, redimensionnement, fermeture des terminaux | événements `term://output`, `term://exit` |
| `src-tauri/src/system.rs` | informations système (mémoire, version) | |
| `crates/atlas-core` | système de fichiers (`fs`), recherche ripgrep (`search`), remplacement (`replace`), surveillance du disque (`watch`), historique local (`history`), opérations de fichiers (`ops`) | |
| `crates/atlas-claude` | processus `claude` en `stream-json` (`process`), lecture des sessions `.jsonl` (`sessions`), coffre du système (`auth`, crate `keyring`), serveurs MCP (`mcp`) | |
| `crates/atlas-term` | pseudo-terminal natif (`portable-pty`, ConPTY sous Windows) | |
| `crates/atlas-git` | appels au CLI `git` (`ops`, `log`, `blame`) et `gh` (`github`), analyse de leur sortie | |
| `crates/atlas-lsp` | catalogue et installation des serveurs de langage (`install`) | |
| `crates/atlas-ext-host` | hôte des extensions avec code : composants WebAssembly (wasmtime) isolés, API `atlas:api`, droits | processus à part, téléchargé |

### Côté interface (`apps/desktop/src`)

| Dossier ou fichier | Rôle |
|---|---|
| `App.tsx` | disposition générale : barre d'activité, barre latérale, éditeurs, panneau Claude, panneau du bas, barre d'état |
| `components/` | composants d'affichage (≈ 30) : `Explorer`, `Tabs`, `ClaudePanel`, `BottomPanel`, `ProblemsView`, `DebugView`, `SourceControl`, `SettingsView`, `CommandPalette`… |
| `lib/ipc.ts` | appels typés aux commandes Tauri |
| `lib/workspace.ts`, `project.ts`, `explorer.ts` | dossier ouvert, onglets, arborescence |
| `lib/lsp.ts`, `completionLogic.ts`, `semanticLogic.ts`, `symbols.ts`, `hierarchy.ts`, `peek.ts`, `codeLens.ts` | client LSP et fonctions d'intelligence du code |
| `lib/claude*.ts`, `assist.ts`, `inlineSuggest.ts`, `inlineEdit.ts`, `mentions.ts`, `aiLogic.ts` | panneau Claude, suggestions et modification en ligne, mentions `@…`, consommation |
| `lib/debug.ts`, `debugLogic.ts`, `launch.ts` | client DAP, configurations `launch.json`, adaptateurs (debugpy, Xdebug, js-debug, CodeLLDB) |
| `lib/git*.ts`, `blame.ts`, `conflicts.ts`, `pullRequests.ts` | Git, blame, résolution des conflits, pull requests |
| `lib/terminals.ts`, `tasks.ts`, `tests.ts` | terminaux, tâches détectées, explorateur de tests |
| `lib/problemsLogic.ts`, `output.ts` | vue Problèmes (filtres, regroupement) et canaux de la vue Sortie |
| `lib/commands.ts` | toutes les commandes de la palette et leurs raccourcis |
| `lib/settings.ts`, `settingsSchema.ts` | paramètres utilisateur et leur schéma |
| `lib/theme.ts`, `themes.ts`, `fileIcons.ts` | thèmes de couleur et d'icônes |
| `lib/i18n.ts`, `lib/i18n/en.ts` | traduction français → anglais |
| `lib/updater.ts` | mises à jour automatiques |
| `lib/*Logic.ts` + `*.test.ts` | logique pure, testée par Vitest |
| `e2e/` | tests de bout en bout Playwright, pilotage de l'application réelle par CDP |

### Où Atlas range ses données

| Donnée | Emplacement |
|---|---|
| Paramètres (`settings.json`), projets récents | dossier de configuration, sous-dossier `Atlas` (`%APPDATA%\Atlas` sous Windows, `~/Library/Application Support/Atlas` sous macOS, `~/.config/Atlas` sous Linux) |
| Historique local des fichiers | dossier de données locales de l'application, `io.github.ibrahimstitou.atlas/history` (`%LOCALAPPDATA%\io.github.ibrahimstitou.atlas\history` sous Windows ; l'ancien `%LOCALAPPDATA%\Atlas\history`, qui est aussi le dossier d'installation, est déplacé au démarrage) |
| Tests E2E | `ATLAS_USER_DIR` remplace les deux dossiers ci-dessus |
| Serveurs de langage installés depuis Atlas | dossiers habituels de leur gestionnaire de paquets (npm, pip, cargo, go), qu'Atlas ajoute à sa recherche |
| Identifiants (clés API, jetons) | coffre du système, jamais sur disque en clair |
| Sessions Claude | celles de Claude Code (`~/.claude/projects/…`), lues sans être copiées |
| Configuration de débogage | `.vscode/launch.json` du projet (format VS Code) |

### Cycle de vie des processus enfants

- **Serveur de langage** : démarré à l'ouverture du premier fichier de son langage, relayé ligne à ligne par `lsp.rs`,
  journalisé dans la vue Sortie (un canal par serveur), arrêté à la fermeture du dossier.
- **Adaptateur de débogage** : démarré par « Lancer le débogage », arrêté à la fin de la session.
  Les adaptateurs Node (js-debug) et Rust (CodeLLDB) passent par un petit relais Node (`NODE_BRIDGE` dans `debugLogic.ts`)
  qui découpe le flux DAP et renvoie la sortie du programme débogué dans la console de débogage.
- **Claude** : un processus `claude --output-format stream-json` par conversation active, arrêté quand elle se termine.
- **Terminal** : un pseudo-terminal par onglet, fermé avec l'onglet.

## Budget mémoire

| Composant | Cible |
|---|---|
| Processus Rust | < 25 Mo |
| WebView + UI | < 90 Mo |
| Par serveur LSP | selon le serveur, arrêté après 10 min d'inactivité |
| `claude` | lancé à la demande, arrêté à la fermeture du panneau |

La barre d'état affiche la mémoire du processus Atlas en continu : on mesure, on ne suppose pas.

## Intégration Claude Code

### Authentification

La documentation de l'Agent SDK précise : *« Unless previously approved, Anthropic does not allow
third party developers to offer claude.ai login or rate limits for their products »*.

Ce que fait Atlas (module `atlas-claude::auth`, sections 15 et 16 du backlog) :

- L'état vient de `claude auth status --json` ; la connexion à un compte se fait par **Claude Code
  lui-même** : Atlas ouvre un terminal qui exécute `claude auth login` (ou `setup-token`), comme si
  l'utilisateur le tapait. Atlas ne voit ni ne stocke les jetons de cette connexion.
- Clé API Console, jeton `setup-token` collé par l'utilisateur, clés Bedrock / Foundry : rangés dans
  le coffre du système (crate `keyring`), jamais renvoyés à l'interface, transmis au seul processus
  `claude` en variable d'environnement (`ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`,
  `AWS_BEARER_TOKEN_BEDROCK`, `ANTHROPIC_FOUNDRY_API_KEY`).
- Le quota de l'abonnement affiché est celui que Claude Code publie dans son flux (`rate_limit_event`).

**À valider avant une diffusion publique** : le bouton de connexion au compte Claude et le stockage
d'un jeton `setup-token` touchent à la règle citée ci-dessus. Sans accord d'Anthropic, la voie sûre
est de s'en tenir à la clé API Console et aux fournisseurs cloud, et de laisser l'utilisateur se
connecter dans Claude Code lui-même.

### Protocole

Atlas lance `claude -p --input-format stream-json --output-format stream-json --verbose
--include-partial-messages` dans le dossier du workspace :

- **stdin** : une ligne JSON par message utilisateur
  `{"type":"user","message":{"role":"user","content":[{"type":"text","text":"…"}]}}`
- **stdout** : événements `system` (dont `init` avec `session_id`), `stream_event` (deltas de texte),
  `assistant`, `user` (résultats d'outils), `result` (coût, fin de tour).
- **Reprise** : `--resume <session_id>` : la conversation est la même que dans le terminal.

### Sécurité : confiance du workspace

Sans `--bare`, `claude -p` exécute les hooks de `.claude/settings.json` et les serveurs MCP de
`.mcp.json` **sans dialogue de confiance**. Atlas doit donc demander une confirmation explicite
avant de lancer Claude dans un dossier qu'il n'a jamais ouvert (mémorisée par dossier).

### Sessions

Les transcriptions se trouvent dans `~/.claude/projects/<chemin-encodé>/<session_id>.jsonl`,
où le chemin est encodé en remplaçant tout caractère non alphanumérique par `-`
(ex. `C:\Users\me\app` → `C--Users-me-app`). Ce format **n'est pas documenté publiquement** :
le lecteur d'Atlas est tolérant. Il ne lit que `ai-title`, `last-prompt`, `timestamp` et `cwd`,
il ignore toute ligne inconnue, et il ne lit jamais les métadonnées de compte.

### Permissions (feuille de route)

- v0 : `--permission-mode` réglable (`default`, `acceptEdits`, `plan`) dans le panneau.
- v1 : `--permission-prompt-tool` vers un serveur MCP interne à Atlas, pour afficher chaque
  demande (modification, commande) dans l'UI, avec un diff à accepter ou refuser.

## Extensions

Trois niveaux, détaillés dans [EXTENSIONS.md](EXTENSIONS.md) et [EXTENSIONS-HOST.md](EXTENSIONS-HOST.md) :

1. **Déclaratives** (`atlas-extension.json`, ou `package.json` d'un `.vsix`) : thèmes de couleurs et
   d'icônes, grammaires TextMate, snippets, langages, paramètres. Aucun code exécuté.
2. **WebAssembly** (wasmtime, composants WIT, API versionnée `atlas:api`) : commandes, vues,
   paramètres, fonctions de langage. Exécutées dans le processus `atlas-ext-host`, isolées, avec
   les seuls droits accordés par l'utilisateur (projet, réseau par domaine, programmes, secrets,
   terminal), une mémoire et un temps plafonnés, et un journal des accès.
3. **Pour Claude** : plugin Claude Code (commandes, agents, compétences, serveurs MCP, hooks),
   mentions `@`, vérifications du lot de modifications, actions de code lens.

Sources : fichier local, Open VSX, et le catalogue Git `atlas-extensions` (paquets signés avec
minisign, sommes SHA-256, liste de blocage, analyse automatique en CI).

## Marque

Le nom du produit est « Atlas ». La mention « Powered by Claude » est autorisée. Il ne faut pas
utiliser « Claude Code » dans le nom ni reprendre des éléments visuels de Claude Code.
