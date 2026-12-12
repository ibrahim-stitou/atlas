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
[![Licence GPL-3.0](https://img.shields.io/badge/licence-GPL--3.0-blue)](LICENSE)

<a href="docs/assets/demo.mp4"><img src="docs/assets/demo.gif" alt="Démo de Lumen : ouverture rapide des fichiers, Claude modifie le code, revue du diff Git, palette de commandes, thème clair et terminal" width="900" /></a>

<sub>▶ <a href="docs/assets/demo.mp4">Voir la démo en vidéo (MP4, 55 s)</a></sub>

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

## En images

<div align="center">
<img src="docs/assets/screenshot-claude.png" alt="Lumen : l'éditeur et le panneau Claude, qui vient d'ajouter une méthode et son test" width="900" />
<br /><sub><b>Claude travaille dans votre projet</b> : lecture, modifications et tests visibles pas à pas, à côté du code.</sub>
</div>

<table>
<tr>
<td width="50%"><img src="docs/assets/screenshot-git.png" alt="Diff Git côte à côte avec indexation bloc par bloc" /><br /><sub><b>Git intégré</b> : diff côte à côte, indexation bloc par bloc.</sub></td>
<td width="50%"><img src="docs/assets/screenshot-palette.png" alt="Palette de commandes groupée par catégorie" /><br /><sub><b>Palette de commandes</b> : commandes récentes en tête, raccourcis visibles.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/assets/screenshot-light.png" alt="Thème clair avec le terminal intégré" /><br /><sub><b>Thèmes et terminal</b> : thème clair GitHub, terminal en onglets.</sub></td>
<td width="50%"><img src="docs/assets/screenshot-debug.png" alt="Session de débogage avec points d'arrêt et variables" /><br /><sub><b>Débogage</b> : points d'arrêt, variables, pile d'appels.</sub></td>
</tr>
</table>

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
- Panneau du bas à onglets : **Terminal**, **Problèmes** (filtres par gravité, texte et fichier actif, « Corriger avec Claude »), **Sortie** des serveurs de langage, **Console de débogage**

### 🎨 Une interface soignée
- Thèmes (sombre, clair, contraste élevé, GitHub, Dracula, Nord, Monokai, Solarized) et thèmes d'icônes
- Palette de commandes, panneaux redimensionnables, zoom, notifications
- Interface en **français** ou en **anglais**, changement sans redémarrage

<div align="center">
<img src="docs/assets/screenshot-welcome.png" alt="Écran d'accueil de Lumen" width="900" />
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
> - **macOS** : faites un clic droit sur Lumen dans *Applications*, puis *Ouvrir*. Si macOS indique que l'app « est endommagée »,
>   lancez `xattr -cr /Applications/Lumen.app` dans le Terminal, puis rouvrez-la.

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

> Ce dépôt contient le code source. Les installeurs et les mises à jour sont publiés dans
> [lumen-releases](https://github.com/ibrahim-stitou/lumen-releases). Les contributions sont bienvenues :
> voir [CONTRIBUTING.md](CONTRIBUTING.md).

Prérequis : Node ≥ 20, pnpm, Rust stable (MSVC sous Windows), [Claude Code](https://code.claude.com).

```bash
pnpm install
pnpm dev                    # lance l'application en mode développement
pnpm build                  # construit les installeurs de votre système
pnpm test                   # tests de l'interface (Vitest)
cargo test --workspace      # tests du cœur Rust
```

### Documentation technique

| Document | Contenu |
|---|---|
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | installation, commandes, où mettre quoi, tests unitaires et de bout en bout, CI, conventions, dépannage |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | vue d'ensemble, carte du code Rust et interface, données, processus enfants, intégration Claude Code, sécurité |
| [docs/RELEASING.md](docs/RELEASING.md) | publier une version, workflow de release, secrets, mises à jour automatiques, signature |
| [docs/ROADMAP.md](docs/ROADMAP.md) | grandes étapes du projet |
| [docs/BACKLOG.md](docs/BACKLOG.md) | backlog détaillé, priorités et état d'avancement |

### Publier une version

Montez la version dans `apps/desktop/src-tauri/tauri.conf.json` et `Cargo.toml`, puis poussez un tag :

```bash
git tag v0.2.0
git push origin v0.2.0
```

GitHub Actions construit Windows, macOS et Linux, signe les mises à jour et publie la release dans
[lumen-releases](https://github.com/ibrahim-stitou/lumen-releases/releases). Les installations existantes
proposent ensuite la mise à jour. Détails et dépannage : [docs/RELEASING.md](docs/RELEASING.md).

### Structure

```
apps/desktop/
  src/                 interface SolidJS (components/, lib/, styles)
  src-tauri/           application Tauri : commandes Rust, configuration, icônes
  e2e/                 tests de bout en bout Playwright
crates/lumen-core/     système de fichiers, recherche (ripgrep), surveillance du disque, historique local
crates/lumen-claude/   pilotage du CLI Claude Code, sessions, identifiants, MCP
crates/lumen-term/     terminal intégré (pseudo-terminal natif)
crates/lumen-lsp/      catalogue et installation des serveurs de langage
crates/lumen-git/      Git et GitHub (CLI git et gh)
docs/                  documentation technique, feuille de route, backlog
.github/workflows/     CI (ci.yml) et publication (release.yml)
```

## Licence

Lumen est un logiciel libre, distribué sous licence [GNU GPL v3 ou ultérieure](LICENSE) : vous pouvez l'utiliser,
l'étudier, le modifier et le redistribuer, à condition que les versions modifiées que vous distribuez restent
sous la même licence, avec leur code source.

Les dictionnaires orthographiques fournis gardent leur propre licence : MPL 2.0 pour le français (Dicollecte),
licence de SCOWL pour l'anglais (voir `apps/desktop/src-tauri/dictionaries/`).

Les mises à jour officielles sont signées par la clé de l'auteur : une version modifiée ne peut pas se faire
passer pour une mise à jour de Lumen.

---

<div align="center">
<sub>Lumen est un projet indépendant, non affilié à Anthropic. « Claude » est une marque d'Anthropic.</sub>
</div>
