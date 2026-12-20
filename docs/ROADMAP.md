# Feuille de route

Objectif : un IDE au niveau de VS Code / JetBrains / Zed pour le travail quotidien,
avec deux différences assumées : **une empreinte mémoire minimale** et **Claude intégré
en profondeur** (sessions Claude Code partagées avec le terminal).

## Où en est Atlas face aux IDE existants

| Domaine | VS Code / JetBrains / Zed | Atlas | Lot |
|---|---|---|---|
| Édition (multi-curseur, pliage, recherche/remplacement, coloration) | ✅ | ✅ CodeMirror 6 | — |
| Explorateur : créer, renommer, supprimer, menu contextuel | ✅ | ✅ | A |
| Protection des modifications non enregistrées, restauration de session | ✅ | ✅ | A |
| Fins de ligne (CRLF/LF), position du curseur, indentation | ✅ | ✅ | A |
| Paramètres utilisateur (police, tabulation, retour à la ligne…) | ✅ | ✅ settings.json | A |
| Recherche globale, ouverture rapide, palette | ✅ | ✅ | — |
| Terminal intégré | ✅ | ✅ | — |
| Git : statut, diff, indexation, commit, branches | ✅ | ✅ (création de branche via terminal) | B |
| Intelligence de code (LSP) : complétion, diagnostics, définition, renommage | ✅ | ✅ | C |
| Formatage, panneau Problèmes, plan du fichier | ✅ | ✅ | D |
| Remplacer dans tous les fichiers, éditeur scindé, aperçu Markdown | ✅ | ✅ | D |
| IA intégrée | Copilot / AI Assistant | ✅ Claude Code, en profondeur | E |
| Débogueur (DAP) | ✅ | ✅ Python, PHP, Node, Rust, Java | F |
| Extensions | ✅ | ✅ déclaratives, WebAssembly, pour Claude ; Open VSX et catalogue signé | F, Ext. |
| Installeurs signés, mise à jour automatique | ✅ | ✅ | F |

## Phase 0 — Fondations ✅
- [x] Monorepo pnpm + Cargo, fenêtre Tauri, éditeur CodeMirror 6 avec onglets
- [x] Panneau Claude en streaming, reprise des sessions Claude Code, dialogue de confiance
- [x] CI GitHub Actions (lint, tests sur Windows/macOS/Linux)
- [x] Mémoire réelle : Atlas + processus enfants (WebView2, terminaux, Claude)
- [ ] Benchmark mémoire en build release

## Phase 1 — IDE de base ✅
- [x] Recherche dans les fichiers (bibliothèques de ripgrep), casse / mot entier / regex
- [x] Ouverture rapide floue (Ctrl+P), palette (Ctrl+Shift+P), aller à la ligne (Ctrl+G)
- [x] Surveillance du disque : explorateur et onglets rechargés
- [x] Terminal intégré multi-onglets, panneaux masquables

## Lot A — Fiabilité au quotidien ✅
- [x] Explorateur : nouveau fichier / dossier, renommer, supprimer vers la corbeille,
      copier le chemin, afficher dans l'explorateur système (menu contextuel, F2, Suppr)
- [x] Onglets renommés / fermés quand le fichier est renommé / supprimé
- [x] Confirmation avant de fermer un onglet ou la fenêtre avec des modifications
- [x] Restauration des onglets ouverts par workspace
- [x] Fins de ligne conservées (CRLF/LF) ; barre d'état : ligne, colonne, fins de ligne
- [x] Paramètres persistants (taille de police, tabulation, retour à la ligne, enregistrement auto)
- [x] Enregistrer tout, fermer les autres onglets, rouvrir l'onglet fermé

## Lot B — Git ✅
- [x] Branche courante, avance/retard dans la barre d'état ; statut des fichiers dans l'explorateur
- [x] Marques de diff dans la gouttière de l'éditeur (ajout, modification, suppression)
- [x] Vue « Contrôle de code source » : indexer / désindexer / annuler, commit (Ctrl+Entrée, amend)
- [x] Changement de branche, pull (fast-forward) / push (publication de la branche)
- [x] Diff côte à côte d'un fichier modifié (HEAD ↔ arbre de travail, zones inchangées repliées)
- [x] Création de branche
- [ ] Stash, historique

## Lot C — Intelligence de code (LSP) ✅
- [x] Crate `atlas-lsp` : JSON-RPC sur stdio, un serveur par langage et par workspace,
      arrêtés à la fermeture (pas d'orphelins sous Windows)
- [x] Détection des serveurs installés (rust-analyzer, typescript-language-server, pyright,
      intelephense, gopls, clangd, CSS/HTML/JSON) avec la commande d'installation sinon
- [x] Diagnostics, complétion, survol, aller à la définition (F12, Ctrl+clic), formatage (Maj+Alt+F)
- [x] Compteur d'erreurs/avertissements, panneau Problèmes (Ctrl+Shift+M)
- [x] Références (Maj+F12, vue latérale avec aperçu), renommage de symbole (F2), actions de code (Ctrl+.)
- [x] Symboles du fichier (Ctrl+Shift+O, palette « @ »), aide à la signature
- [x] Serveurs configurables dans settings.json (`lsp.enabled`, `lsp.servers`)

## Lot D — Confort d'édition ✅
- [x] Formatage via le serveur de langage (Maj+Alt+F), formatage à l'enregistrement (`editor.formatOnSave`)
- [x] Remplacer dans tous les fichiers (littéral, mot entier, casse, regex avec `$1`)
- [x] Éditeur scindé (Ctrl+\), aperçu Markdown (Ctrl+Maj+V), fil d'Ariane avec symboles
- [x] Thèmes clair / sombre / système (`workbench.colorTheme`)
- [ ] Plus tard : formateurs externes (Prettier, rustfmt…) sans serveur de langage

## Lot E — Claude, en profondeur ✅
- [x] Revue des modifications de Claude en diff : aperçu avant d'autoriser une écriture, puis
      « avant Claude ↔ maintenant » avec annulation par bloc, garder / tout annuler
- [x] Serveur MCP « atlas » hébergé par Atlas (protocole de contrôle, sans processus) :
      `get_editor_state`, `get_diagnostics`, `read_editor_buffer`
- [x] Permissions interactives (`--permission-prompt-tool stdio`) : autoriser, toujours (règles
      proposées par Claude Code), refuser ; interruption du tour en cours
- [x] « Demander à Claude » sur la sélection (Ctrl+I), « Corriger avec Claude » sur un diagnostic
      et pour tous les problèmes du fichier
- [x] Contexte (jetons) et coût de la session dans la barre d'état

## Lot F — Plateforme
- [x] Débogueur (Debug Adapter Protocol) : Python via debugpy — points d'arrêt dans la marge (F9),
      F5 / F10 / F11 / Maj+F11 / Maj+F5, pile d'appels, variables dépliables, console d'évaluation
- [x] Autres adaptateurs : PHP (Xdebug), Node (js-debug), Rust (CodeLLDB), Java ; launch.json
- [x] Extensions déclaratives (thèmes, grammaires, snippets, LSP), puis hôte WASM (wasmtime + WIT)
- [x] Installeurs signés et mise à jour automatique (tauri-plugin-updater)
      — releases publiées dans le dépôt public `ibrahim-stitou/atlas-releases`

## Extensions et place de marché (0.5.0) ✅
- [x] Phase 1 : extensions déclaratives (`.atlasx`, `.vsix`), Open VSX, thèmes d'icônes, paramètres, activation par projet
- [x] Phase 2 : extensions avec code dans un hôte WebAssembly isolé, API versionnée `atlas:api`, droits et journal des accès
- [x] Phase 3 : extensions pour Claude (plugins Claude Code, mentions @, vérifications, actions, outils MCP)
- [x] Phase 4 : catalogue Git signé `atlas-extensions`, fiche détaillée, mises à jour, analyse automatique
- [ ] Phase 5 : kit de développement, profils partageables, paramètres d'entreprise

La suite (UX, suggestions de code, Claude en ligne, parité avec les grands IDE) : [BACKLOG](BACKLOG.md).
