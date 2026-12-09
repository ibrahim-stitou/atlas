# Lumen

> Un IDE léger, pensé pour les développeurs qui travaillent avec Claude. — *Powered by Claude*

Lumen est un éditeur de code de bureau construit sur **Tauri 2 (Rust)** et **SolidJS + CodeMirror 6**.
Objectif : toutes les fonctions qu'on attend d'un IDE, une empreinte mémoire minimale,
et une intégration profonde avec **Claude Code** (sessions, diffs, contexte de l'éditeur).

## Pourquoi Lumen

| | VS Code (Electron) | Lumen (Tauri) |
|---|---|---|
| RAM au repos | ~400–800 Mo | objectif **< 120 Mo** |
| Moteur de rendu | Chromium embarqué | WebView système (WebView2 / WebKit) |
| Cœur | Node.js | Rust natif |
| Claude | extension | intégré : sessions, diffs, contexte |

## Fonctionnalités (cible)

- Explorateur de fichiers, onglets, édition multi-curseurs, recherche/remplacement (ripgrep)
- Coloration, repli, autocomplétion, diagnostics via **LSP**
- Formatage à la sauvegarde (prettier, rustfmt, ruff, php-cs-fixer…)
- Terminal intégré (ConPTY / PTY)
- Git : statut, diff, commit, branches
- **Extensions** : déclaratives (thèmes, grammaires, snippets, LSP) et **WASM isolées**
- **Claude** : panneau de conversation, reprise des sessions Claude Code existantes,
  revue des modifications en diff (accepter / refuser), contexte de l'éditeur (fichier, sélection, diagnostics)

## Authentification Claude

Lumen **ne manipule jamais vos identifiants Claude**. Il pilote le CLI `claude` installé
et connecté par vous (`claude` puis `/login`), ou utilise une clé API de la Console
(`ANTHROPIC_API_KEY`). Voir [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#authentification).

## Développement

Prérequis : Node ≥ 20, pnpm, Rust stable (MSVC sous Windows), [Claude Code](https://code.claude.com).

```bash
pnpm install
pnpm dev        # lance l'app Tauri en mode développement
pnpm build      # construit l'installeur
cargo test      # tests du cœur Rust
```

## Structure

```
apps/desktop/          application Tauri (UI SolidJS + src-tauri)
crates/lumen-core/     système de fichiers, recherche (ripgrep), surveillance du disque
crates/lumen-claude/   pilotage du CLI Claude Code, lecture des sessions
crates/lumen-term/     terminal intégré (pseudo-terminal natif)
docs/                  architecture, feuille de route
```

Lumen est un projet indépendant, non affilié à Anthropic. « Claude » est une marque d'Anthropic.
