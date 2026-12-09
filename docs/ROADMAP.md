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
- [ ] Mesure mémoire incluant les processus WebView2, benchmark en release

## Phase 1 — IDE de base
- [ ] Recherche dans les fichiers (crates `ignore` + `grep`), palette de commandes (Ctrl+P / Ctrl+Shift+P)
- [ ] Surveillance des fichiers (`notify`), rechargement des onglets modifiés sur disque
- [ ] Terminal intégré (`portable-pty` + xterm.js)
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
