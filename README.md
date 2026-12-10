<div align="center">

<img src="docs/assets/logo.png" alt="Logo Lumen" width="112" />

# Lumen

**L'IDE léger et natif, pensé pour coder avec Claude.**

Tout ce qu'on attend d'un IDE (LSP, terminal, Git, tests, débogage),
dans une application native rapide, avec Claude intégré au cœur de l'éditeur.

[![Télécharger pour Windows](https://img.shields.io/badge/Télécharger-Windows-0078D6?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/ibrahim-stitou/lumen-releases/releases/latest)
[![Télécharger pour macOS](https://img.shields.io/badge/Télécharger-macOS-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/ibrahim-stitou/lumen-releases/releases/latest)

![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-natif-CE422B?logo=rust&logoColor=white)
![SolidJS](https://img.shields.io/badge/SolidJS-CodeMirror%206-2C4F7C?logo=solid&logoColor=white)
![Powered by Claude](https://img.shields.io/badge/Powered%20by-Claude-D97757)

<img src="docs/assets/screenshot-debug.png" alt="Lumen pendant une session de débogage" width="900" />

</div>

---

## Pourquoi Lumen

Les IDE modernes embarquent un navigateur complet et un moteur Node.js. Lumen fait le choix inverse :
un cœur **Rust**, la **WebView du système** et une interface **SolidJS** sans DOM virtuel.
Résultat : une application qui démarre vite, consomme peu, et laisse la place à ce qui compte, votre code et Claude.

| | IDE Electron classique | **Lumen** |
|---|---|---|
| Moteur de rendu | Chromium embarqué | WebView du système (WebView2 / WebKit) |
| Cœur | Node.js | **Rust natif** |
| Taille de l'installeur | ~100 Mo et plus | **~3 Mo** |
| Claude | une extension parmi d'autres | **intégré** : sessions, diffs, contexte de l'éditeur |

## Fonctionnalités

### ✨ Claude au cœur de l'éditeur
- **Suggestions en ligne** (texte fantôme) et **modification en ligne** avec `Ctrl+K`
- Panneau de conversation avec mentions `@fichier`, `@sélection`, `@problèmes`, `@terminal`, `@changements`
- **Revue des modifications en diff** : accepter ou refuser chaque changement proposé
- Reprise de vos sessions Claude Code, historique des conversations du projet
- **Consommation visible** : jauge de contexte, tokens et coût par modèle, quota de l'abonnement (5 h et semaine), compaction en un clic, historique avec export CSV
- **Connexion au choix** : compte Claude (Pro, Max, Team), clé API Console, jeton longue durée, Amazon Bedrock, Google Vertex AI, Microsoft Foundry
- Message de commit généré, revue des changements avant commit, « Expliquer » et « Écrire les tests » au-dessus des fonctions

### 🧠 Intelligence du code (LSP)
- Complétion pendant la saisie, snippets, imports automatiques, aide aux paramètres
- Indications en ligne (types, noms de paramètres), coloration sémantique
- Aller à la définition, références, aperçu intégré, symbole dans le projet (`Ctrl+T`)
- Refactorisations, hiérarchie d'appels et de types, vue Structure
- Emmet, fermeture automatique des balises, formatage à la sauvegarde

### 🐞 Débogage
- Python (debugpy), PHP (Xdebug, y compris Laravel en Docker), Node.js / TypeScript et Rust
- `launch.json` compatible VS Code, points d'arrêt conditionnels, logpoints, arrêt sur exception
- Expressions surveillées, valeur au survol, modification des variables
- Barre de débogage flottante

### 🌿 Git et GitHub
- Statut, diff, indexation bloc par bloc, commit, branches, stash, tags, rebase
- Résolution des conflits en vue à trois panneaux, blame en ligne, graphe des commits
- Pull requests GitHub : liste, revue, commentaires

### 🖥️ Terminal, tâches et tests
- Terminaux en onglets et découpés, profils PowerShell, Git Bash, WSL, cmd
- Tâches npm, composer, cargo, artisan et `docker compose` détectées automatiquement
- Explorateur de tests (pytest, PHPUnit/Pest, vitest/jest, cargo test), couverture dans la marge

### 🎨 Une interface soignée
- Thèmes (sombre, clair, contraste élevé, GitHub, Dracula, Nord, Monokai, Solarized) et thèmes d'icônes
- Palette de commandes, panneaux redimensionnables, zoom, notifications
- Interface en **français** ou en **anglais**, changement sans redémarrage

<div align="center">
<img src="docs/assets/screenshot-editor.png" alt="L'éditeur Lumen : actions Claude au-dessus des fonctions, blame en ligne, panneau Claude" width="900" />
</div>

## Installation

Téléchargez la dernière version depuis la page **[Releases](https://github.com/ibrahim-stitou/lumen-releases/releases/latest)**.

| Système | Fichier | Configuration requise |
|---|---|---|
| **Windows** | `Lumen_x.y.z_x64-setup.exe` (recommandé) ou `.msi` | Windows 10 ou 11, 64 bits |
| **macOS** | `Lumen_x.y.z_universal.dmg` | macOS 11 Big Sur ou plus récent, Apple Silicon ou Intel |
| **Linux** | `.AppImage`, `.deb` ou `.rpm` | x86_64, WebKitGTK 4.1 (Ubuntu 22.04 ou plus récent) |

Lumen se met ensuite à jour tout seul : la nouvelle version est téléchargée en arrière-plan, puis une notification propose **Redémarrer pour mettre à jour** (désactivable dans Paramètres → Fenêtre).

> [!NOTE]
> Les installeurs ne sont pas encore signés. Au premier lancement :
> - **Windows** : si SmartScreen s'affiche, cliquez sur *Informations complémentaires*, puis *Exécuter quand même*.
> - **macOS** : ouvrez *Réglages système → Confidentialité et sécurité* et cliquez sur *Ouvrir quand même*.

### Premiers pas
1. Installez [Claude Code](https://code.claude.com). La connexion se fait ensuite depuis le panneau Claude de Lumen (bouton **Compte**).
2. Lancez Lumen et ouvrez un dossier.
3. Ouvrez un fichier : si son serveur de langage manque (pyright, intelephense, typescript-language-server, rust-analyzer…), cliquez sur **Installer** dans la barre d'état.

## Vos identifiants restent chez vous

Lumen **ne fait pas l'authentification lui-même** : il pilote le CLI `claude` que vous avez installé.
La connexion à un compte Claude se fait par Claude Code, dans votre navigateur. Une clé API Console,
un jeton longue durée ou une clé de fournisseur cloud saisis dans Lumen vont dans le **coffre du système**
(Gestionnaire d'identifiants Windows, Trousseau macOS, Secret Service) : jamais dans `settings.json`
ni dans les journaux, et seulement transmis au processus `claude` en variable d'environnement. Détails dans [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#authentification).

## Développement

Prérequis : Node ≥ 20, pnpm, Rust stable (MSVC sous Windows), [Claude Code](https://code.claude.com).

```bash
pnpm install
pnpm dev        # lance l'application en mode développement
pnpm build      # construit les installeurs de votre système
cargo test      # tests du cœur Rust
pnpm test       # tests de l'interface
```

### Publier une version

Les installeurs Windows et macOS sont construits par GitHub Actions ([release.yml](.github/workflows/release.yml)).
Mettez à jour la version dans `apps/desktop/src-tauri/tauri.conf.json`, puis :

```bash
git tag v0.1.0
git push origin v0.1.0
```

Une release en brouillon est créée avec les installeurs. Relisez-la, puis publiez-la.

### Structure

```
apps/desktop/          application Tauri (interface SolidJS + src-tauri)
crates/lumen-core/     système de fichiers, recherche (ripgrep), surveillance du disque
crates/lumen-claude/   pilotage du CLI Claude Code, lecture des sessions
crates/lumen-term/     terminal intégré (pseudo-terminal natif)
crates/lumen-lsp/      transport des serveurs de langage
crates/lumen-git/      Git et GitHub
docs/                  architecture, feuille de route, backlog
```

Feuille de route : [docs/ROADMAP.md](docs/ROADMAP.md) · Backlog détaillé : [docs/BACKLOG.md](docs/BACKLOG.md)

---

<div align="center">
<sub>Lumen est un projet indépendant, non affilié à Anthropic. « Claude » est une marque d'Anthropic.</sub>
</div>
