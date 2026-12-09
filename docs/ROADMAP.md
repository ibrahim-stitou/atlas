# Feuille de route

## Phase 0 — Fondations (en cours)
- [x] Choix technologiques, monorepo pnpm + Cargo
- [x] Fenêtre Tauri, explorateur de fichiers, ouverture d'un dossier
- [x] Éditeur CodeMirror 6 avec onglets, sauvegarde (Ctrl+S), langages chargés à la demande
- [x] Panneau Claude : conversation en streaming via le CLI `claude`
- [x] Liste et reprise des sessions Claude Code du workspace
- [x] Barre d'état : mémoire du processus
- [x] Dialogue de confiance du workspace avant le lancement de Claude
- [x] CI GitHub Actions (lint, tests sur Windows/macOS/Linux)
- [x] Mesure mémoire incluant les processus enfants (WebView2, terminaux, Claude)
- [ ] Benchmark mémoire en build release

## Phase 1 — IDE de base
- [x] Recherche dans les fichiers (crates `ignore` + `grep`), casse / mot entier / regex (Ctrl+Shift+F)
- [x] Ouverture rapide floue (Ctrl+P), palette de commandes (Ctrl+Shift+P), aller à la ligne (Ctrl+G)
- [x] Surveillance des fichiers (`notify`), explorateur et onglets non modifiés rechargés
- [x] Terminal intégré multi-onglets (`portable-pty` + xterm.js chargé à la demande, Ctrl+J)
- [x] Panneaux masquables sans perte d'état (Ctrl+B, Ctrl+Shift+A)
- [ ] Créer / renommer / supprimer depuis l'explorateur
- [ ] Client LSP générique (diagnostics, complétion, survol, aller à la définition)
- [ ] Formatage à la sauvegarde, configurable par langage
- [ ] Git : statut dans l'explorateur, diff, commit

## Phase 2 — Claude, en profondeur
- [ ] Revue des modifications de Claude en diff (accepter / refuser par bloc)
- [ ] Serveur MCP de Lumen : fichier actif, sélection, diagnostics exposés à Claude
- [ ] Permissions interactives via `--permission-prompt-tool`
- [ ] « Demander à Claude » sur une sélection, correction d'un diagnostic
- [ ] Coût et contexte de la session dans la barre d'état

## Phase 3 — Extensions
- [ ] Extensions déclaratives (thèmes, grammaires, snippets, LSP)
- [ ] Hôte WASM (wasmtime + WIT), API v1, registre d'extensions
