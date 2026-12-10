# Architecture de Lumen

## Vue d'ensemble

```
┌──────────────────────────── WebView (UI) ─────────────────────────────┐
│ SolidJS · CodeMirror 6 · xterm.js                                     │
│ Explorateur │ Onglets/Éditeur │ Panneau Claude │ Terminal │ Barre état│
└───────────────────────────────┬───────────────────────────────────────┘
                     invoke() / events (IPC Tauri)
┌───────────────────────────────┴───────────────────────────────────────┐
│ src-tauri (Rust) : commandes, état de l'application                   │
│  ├─ lumen-core    fs, arborescence (ignore), recherche, watcher       │
│  ├─ lumen-claude  processus `claude` en stream-json, sessions .jsonl  │
│  ├─ lumen-term    terminaux intégrés (portable-pty, ConPTY sous Win)  │
│  ├─ (à venir) lumen-lsp, lumen-git (gix)                              │
│  └─ (à venir) lumen-ext  hôte d'extensions WASM (wasmtime)            │
└───────────────────────────────────────────────────────────────────────┘
```

### Principes

1. **Le travail lourd en Rust**, l'UI ne fait que de l'affichage.
2. **Rien n'est chargé tant qu'on n'en a pas besoin** : langages CodeMirror, serveurs LSP
   et extensions sont chargés à la demande, puis déchargés s'ils restent inactifs.
3. **Pas de second runtime** : pas de Node sidecar ; le CLI Claude est un processus enfant
   qui ne vit que pendant une conversation active.

## Budget mémoire

| Composant | Cible |
|---|---|
| Processus Rust | < 25 Mo |
| WebView + UI | < 90 Mo |
| Par serveur LSP | selon le serveur, arrêté après 10 min d'inactivité |
| `claude` | lancé à la demande, arrêté à la fermeture du panneau |

La barre d'état affiche la mémoire du processus Lumen en continu : on mesure, on ne suppose pas.

## Intégration Claude Code

### Authentification

La documentation de l'Agent SDK précise : *« Unless previously approved, Anthropic does not allow
third party developers to offer claude.ai login or rate limits for their products »*.

Ce que fait Lumen (module `lumen-claude::auth`, sections 15 et 16 du backlog) :

- L'état vient de `claude auth status --json` ; la connexion à un compte se fait par **Claude Code
  lui-même** : Lumen ouvre un terminal qui exécute `claude auth login` (ou `setup-token`), comme si
  l'utilisateur le tapait. Lumen ne voit ni ne stocke les jetons de cette connexion.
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

Lumen lance `claude -p --input-format stream-json --output-format stream-json --verbose
--include-partial-messages` dans le dossier du workspace :

- **stdin** : une ligne JSON par message utilisateur
  `{"type":"user","message":{"role":"user","content":[{"type":"text","text":"…"}]}}`
- **stdout** : événements `system` (dont `init` avec `session_id`), `stream_event` (deltas de texte),
  `assistant`, `user` (résultats d'outils), `result` (coût, fin de tour).
- **Reprise** : `--resume <session_id>` : la conversation est la même que dans le terminal.

### Sécurité : confiance du workspace

Sans `--bare`, `claude -p` exécute les hooks de `.claude/settings.json` et les serveurs MCP de
`.mcp.json` **sans dialogue de confiance**. Lumen doit donc demander une confirmation explicite
avant de lancer Claude dans un dossier qu'il n'a jamais ouvert (mémorisée par dossier).

### Sessions

Les transcriptions se trouvent dans `~/.claude/projects/<chemin-encodé>/<session_id>.jsonl`,
où le chemin est encodé en remplaçant tout caractère non alphanumérique par `-`
(ex. `C:\Users\me\app` → `C--Users-me-app`). Ce format **n'est pas documenté publiquement** :
le lecteur de Lumen est tolérant. Il ne lit que `ai-title`, `last-prompt`, `timestamp` et `cwd`,
il ignore toute ligne inconnue, et il ne lit jamais les métadonnées de compte.

### Permissions (feuille de route)

- v0 : `--permission-mode` réglable (`default`, `acceptEdits`, `plan`) dans le panneau.
- v1 : `--permission-prompt-tool` vers un serveur MCP interne à Lumen, pour afficher chaque
  demande (modification, commande) dans l'UI, avec un diff à accepter ou refuser.

## Extensions

Deux niveaux :

1. **Déclaratives** (`lumen-extension.toml`) : thèmes, grammaires, snippets, configuration LSP
   et formateurs. Aucun code exécuté.
2. **WASM** (wasmtime, composant WIT) : commandes, panneaux, fournisseurs. Elles sont isolées,
   n'ont que les capacités déclarées (fs en lecture du workspace, réseau…) et une mémoire plafonnée.

## Marque

Le nom du produit est « Lumen ». La mention « Powered by Claude » est autorisée. Il ne faut pas
utiliser « Claude Code » dans le nom ni reprendre des éléments visuels de Claude Code.
