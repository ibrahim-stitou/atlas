<div align="center">

<p><a href="README.md">English</a> · <b>Français</b></p>

<img src="docs/assets/logo.png" alt="Logo d'Atlas" width="112" />

# Atlas

**L'IDE natif et léger, pensé pour coder avec Claude.**

Tout ce qu'on attend d'un IDE moderne (LSP, terminal, Git, tests, débogage),
dans une application native et rapide, avec Claude au cœur de l'éditeur.

[![Télécharger pour Windows](https://img.shields.io/badge/T%C3%A9l%C3%A9charger-Windows-0078D6?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/ibrahim-stitou/atlas-releases/releases/latest)
[![Télécharger pour macOS](https://img.shields.io/badge/T%C3%A9l%C3%A9charger-macOS-000000?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/ibrahim-stitou/atlas-releases/releases/latest)
[![Télécharger pour Linux](https://img.shields.io/badge/T%C3%A9l%C3%A9charger-Linux-FCC624?style=for-the-badge&logo=linux&logoColor=black)](https://github.com/ibrahim-stitou/atlas-releases/releases/latest)

![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-natif-CE422B?logo=rust&logoColor=white)
![SolidJS](https://img.shields.io/badge/SolidJS-CodeMirror%206-2C4F7C?logo=solid&logoColor=white)
![Propulsé par Claude](https://img.shields.io/badge/Propuls%C3%A9%20par-Claude-D97757)
[![Licence GPL-3.0](https://img.shields.io/badge/licence-GPL--3.0-blue)](LICENSE)

<a href="https://youtu.be/5FtUp2TsP_A"><img src="docs/assets/demo.gif" alt="Démo d'Atlas : ouverture rapide d'un fichier, Claude qui modifie le code, revue du diff Git, palette de commandes, thème clair et terminal intégré" width="900" /></a>

<sub>▶ <a href="https://youtu.be/5FtUp2TsP_A">Voir la démo complète sur YouTube (52 s)</a></sub>

</div>

---

## Pourquoi Atlas

Les IDE modernes embarquent un navigateur web entier et un environnement Node.js. Atlas fait l'inverse :
un cœur en **Rust**, la **WebView du système** et une interface **SolidJS** sans DOM virtuel.
Résultat : une application qui démarre vite, consomme peu, et laisse la place à l'essentiel, votre code et Claude.

| | IDE Electron classique | **Atlas** |
|---|---|---|
| Moteur de rendu | Chromium embarqué | WebView du système (WebView2 / WebKit) |
| Cœur | Node.js | **Rust natif** |
| Taille de l'installeur | ~100 Mo et plus | **~4 Mo** |
| Claude | une extension parmi d'autres | **intégré** : sessions, diffs, contexte de l'éditeur |

## En images

<div align="center">
<img src="docs/assets/screenshot-claude.png" alt="Atlas : l'éditeur et le panneau Claude après l'ajout d'une méthode et de son test" width="900" />
<br /><sub><b>Claude travaille dans votre projet</b> : lectures de fichiers, modifications et lancement des tests visibles étape par étape, à côté du code.</sub>
</div>

<table>
<tr>
<td width="50%"><img src="docs/assets/screenshot-git.png" alt="Diff Git côte à côte avec indexation morceau par morceau" /><br /><sub><b>Git intégré</b> : diff côte à côte, indexation morceau par morceau.</sub></td>
<td width="50%"><img src="docs/assets/screenshot-palette.png" alt="Palette de commandes groupée par catégorie" /><br /><sub><b>Palette de commandes</b> : commandes récentes en tête, raccourcis visibles.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/assets/screenshot-light.png" alt="Thème clair avec le terminal intégré" /><br /><sub><b>Thèmes et terminal</b> : thème GitHub clair, terminal à onglets.</sub></td>
<td width="50%"><img src="docs/assets/screenshot-debug.png" alt="Session de débogage avec points d'arrêt et variables" /><br /><sub><b>Débogage</b> : points d'arrêt, variables, pile d'appels.</sub></td>
</tr>
</table>

## Fonctionnalités

### ✨ Claude au cœur de l'éditeur
- **Suggestions en ligne** (texte fantôme) et **modifications en ligne** avec `Ctrl+K`
- Panneau de discussion avec les mentions `@file`, `@selection`, `@problems`, `@terminal` et `@changes`
- **Revue des modifications sous forme de diff** : acceptez ou refusez chaque changement proposé
- Reprise de vos sessions Claude Code et historique des conversations du projet
- **Suivi transparent de l'utilisation** : jauge de la fenêtre de contexte, jetons et coût par modèle, quota de l'abonnement (5 h et hebdomadaire), compaction en un clic, historique exportable en CSV
- **Connexion au choix** : compte Claude (Pro, Max, Team), clé API Console, jeton longue durée, Amazon Bedrock, Google Vertex AI ou Microsoft Foundry
- Messages de commit générés, revue des changements avant commit, actions *Expliquer* / *Écrire les tests* juste au-dessus des fonctions

### 🧠 Intelligence du code (LSP)
- Complétion pendant la frappe, extraits de code, imports automatiques et aide à la signature
- Indications en ligne (types, noms de paramètres) et coloration sémantique
- Aller à la définition, références, aperçu en place et recherche de symboles dans le projet (`Ctrl+T`)
- Refactorisations, hiérarchies d'appels et de types, vue Structure
- Emmet, fermeture automatique des balises et formatage à l'enregistrement

### 📂 Tous les fichiers, tous les langages
- **Visionneuse intégrée** : PDF, images (zoom, taille réelle, dimensions), audio et vidéo s'ouvrent dans un onglet ; les autres binaires montrent leur type et leurs premiers octets, avec « Ouvrir dans l'application » et « Afficher dans l'explorateur »
- **Plus de 70 langages colorés** : SQL (PostgreSQL, MySQL, SQL Server, PL/SQL), Go, C, C++, C#, Ruby, Shell, PowerShell, Dockerfile, TOML, Lua, Dart, Swift, R, Haskell, Elixir, Clojure, Protobuf, LaTeX… ; `Dockerfile`, `Makefile`, `Gemfile`, `.env` reconnus à leur nom
- **Serveurs de langage installables en un clic** : TypeScript, Python, Rust, Go, C/C++, Java, PHP, CSS/HTML/JSON, YAML (schémas docker-compose, GitHub Actions, Kubernetes), Bash, Dockerfile, SQL, TOML, Svelte, C#, Ruby, Dart, Lua
- Aperçu Markdown en direct : images locales, images HTTPS et badges (téléchargés par Atlas, jamais chargés par la fenêtre elle-même) ; aperçu SVG en direct avec zoom (Ctrl+Maj+V)
- **Frameworks détectés, prêts à lancer** : Django, Flask, FastAPI (avec le `.venv` du projet, uv ou Poetry), Rails, .NET (chaque projet exécutable d'une solution, `dotnet watch`), Flutter et Dart, Go, Phoenix, Symfony, Deno, Swift, CMake, sbt, Zig et les cibles d'un Makefile ; Next.js, Nuxt, Angular, NestJS, SvelteKit, Astro, Expo… sont nommés à côté de leurs scripts npm

### ☕ Java, Spring Boot et Jakarta EE
- Serveur de langage Java (Eclipse JDT LS) installé en un clic et lancé avec votre propre JDK (Java 21 ou plus récent) ; projets Maven et Gradle importés automatiquement, Lombok compris
- Coloration de Java, Kotlin, Groovy (`build.gradle`), XML (`pom.xml`, `web.xml`), YAML et `.properties` (configuration Spring), et JSP
- Tâches Maven et Gradle (wrapper d'abord) : `spring-boot:run`, `bootRun`, `jetty:run`, `quarkus:dev`, etc. ; les erreurs de compilation arrivent dans **Problèmes**
- Tests JUnit 4/5 dans l'explorateur de tests, y compris `@Nested` et les tests paramétrés, lancés par Surefire ou Gradle ; débogage d'un seul test, et couverture JaCoCo ligne par ligne dans l'éditeur (sans modifier votre `pom.xml`)
- Aller à la définition dans les bibliothèques : F12 sur une classe du JDK ou d'une dépendance Maven/Gradle ouvre sa source jointe, ou la classe décompilée
- **Bouton Exécuter** dans la barre de titre (Ctrl+F5) : lance l'application du projet (`spring-boot:run` / `bootRun` avec Tomcat embarqué, Quarkus, Jetty, npm `dev`/`start`, `cargo run`, `php artisan serve`…), l'arrête, la relance, et permet de choisir la configuration. Un `war` Maven sans serveur déclaré tourne sur **Tomcat 10.1** (Tomcat 9 pour `javax.servlet`), téléchargé et lancé par Cargo sans modifier votre `pom.xml`
- Spring Boot : **Java : nouveau projet Spring Boot…** (Spring Initializr : Maven ou Gradle, versions de Boot et de Java, jar ou war, dépendances), et complétion des clés d'`application*.properties` / `.yml` avec type, valeur par défaut et description, tirés des jar du projet
- Débogage avec F5 : points d'arrêt, pile d'appels, variables et expressions ; la classe principale et le classpath viennent du projet, et `launch.json` peut s'attacher à un serveur déjà lancé (Tomcat, WildFly, `spring-boot:run`) sur son port JDWP

### 🐞 Débogage
- Python (`debugpy`), PHP (`Xdebug`, y compris Laravel dans Docker), Node.js / TypeScript, Rust et Java (`java-debug` dans JDT LS)
- `launch.json` compatible VS Code, points d'arrêt conditionnels, points de journalisation, arrêt sur exception
- Expressions espionnées, valeurs au survol et modification des variables en direct
- Barre d'outils de débogage flottante

### 🌿 Git et GitHub
- État, diff, indexation morceau par morceau, commit, branches, remise (stash), étiquettes et rebase
- Résolution des conflits de fusion à trois volets, blame en ligne et graphe des commits
- Pull requests GitHub : liste, revue et commentaires

### 🖥️ Terminal, tâches et tests
- Terminaux à onglets et divisés, avec les profils PowerShell, Git Bash, WSL et cmd
- Détection automatique des tâches `npm`, `composer`, `cargo`, `artisan`, Maven, Gradle et `docker compose`, ainsi que Python, Ruby, .NET, Flutter/Dart, Go, Elixir, Deno, Swift, CMake, sbt, Zig et `make`
- **Bouton Exécuter** (Ctrl+F5) pour lancer, arrêter et relancer l'application du projet
- Explorateur de tests (`pytest`, `PHPUnit`/`Pest`, `vitest`/`jest`, `cargo test`, JUnit par Maven ou Gradle) avec la couverture dans la marge
- Panneau inférieur à onglets : **Terminal**, **Problèmes** (filtres par gravité, texte ou fichier actif, avec *Corriger avec Claude*), **Sortie du serveur de langage** et **Console de débogage**

### 🎨 Une interface soignée
- Thèmes intégrés (Sombre, Clair, Contraste élevé, GitHub, Dracula, Nord, Monokai, Solarized) et thèmes d'icônes
- Palette de commandes, panneaux redimensionnables, zoom et notifications
- Interface en **français** et en **anglais**, modifiable sans redémarrer

### 🧩 Extensions et place de marché
- Vue **Extensions** (`Ctrl+Shift+X`) : installez des paquets `.atlasx` ou des extensions VS Code `.vsix` (thèmes de couleurs et d'icônes, snippets, langages, grammaires TextMate, paramètres), activez-les ou désactivez-les partout ou par projet
- **Open VSX** en un clic : recherche, les thèmes, langages et snippets les plus téléchargés, recommandations du projet, et mises à jour de ce que vous en avez installé
- **Fiche avant installation** pour toute extension (catalogue, Open VSX ou installée) : README, éditeur, licence, versions, droits demandés et ce qu'Atlas utilisera vraiment ; filtre par catégorie ; mises à jour automatiques en option (jamais pour de nouveaux droits)
- **Catalogue Atlas** tiré de l'index Git public [atlas-extensions](https://github.com/ibrahim-stitou/atlas-extensions) : chaque paquet **signé** par son éditeur (minisign, clé retenue à la première installation), somme SHA-256 vérifiée, liste de blocage qui désactive les extensions retirées ; fiche avec README, captures, droits demandés, versions et compatibilité, et les points relevés par l'**analyse automatique** de chaque paquet (binaires inattendus, droits étendus, dépendances vulnérables connues)
- **Extensions avec code** dans un bac à sable **WebAssembly** isolé (Rust ou TypeScript, API versionnée `atlas:api`) : commandes, vues, paramètres, fonctions de langage ; réseau, programmes, secrets et terminal seulement avec votre accord, avec un journal des accès et un profileur
- **Extensions pour Claude** : une extension peut apporter un plugin Claude Code (commandes, agents, compétences, serveurs MCP, hooks), des mentions `@`, des vérifications du lot de modifications de Claude, des actions de code lens, et des outils MCP accordés sans demande ; les serveurs MCP et compétences de la communauté ont leur section

<div align="center">
<img src="docs/assets/screenshot-welcome.png" alt="Écran d'accueil d'Atlas" width="900" />
</div>

## Installation

Téléchargez la dernière version depuis la page **[Releases](https://github.com/ibrahim-stitou/atlas-releases/releases/latest)**.

| Système | Fichier | Prérequis |
|---|---|---|
| **Windows** | `Atlas_x.y.z_x64-setup.exe` (recommandé) ou `.msi` | Windows 10 ou 11, 64 bits |
| **macOS** | `Atlas_x.y.z_universal.dmg` | macOS 11 Big Sur ou plus récent, Apple Silicon ou Intel |
| **Linux** | `.AppImage`, `.deb` ou `.rpm` | x86_64, WebKitGTK 4.1 (Ubuntu 22.04 ou plus récent) |

Atlas se met à jour tout seul : les nouvelles versions sont téléchargées en arrière-plan, puis une notification propose **Redémarrer pour mettre à jour** (désactivable dans Paramètres → Fenêtre).

> [!NOTE]
> Les installeurs ne sont pas encore signés. Au premier lancement :
> - **Windows** : si SmartScreen s'affiche, cliquez sur *Informations complémentaires*, puis *Exécuter quand même*.
> - **macOS** : clic droit sur Atlas dans *Applications*, puis *Ouvrir*. Si macOS indique que l'application « est endommagée », lancez `xattr -cr /Applications/Atlas.app` dans le Terminal, puis rouvrez-la.

### Premiers pas
1. Installez [Claude Code](https://code.claude.com). Connectez-vous directement depuis le panneau Claude d'Atlas (bouton **Compte**).
2. Lancez Atlas et ouvrez un dossier.
3. Ouvrez un fichier : si son serveur de langage manque (`pyright`, `intelephense`, `typescript-language-server`, `rust-analyzer`, Eclipse JDT LS pour Java, `yaml-language-server`, `csharp-ls`, `sqls`, etc.), cliquez sur **Installer** dans la barre d'état.

## Vos identifiants restent chez vous

Atlas **ne gère pas lui-même l'authentification** : il pilote le CLI `claude` installé sur votre machine.
La connexion à un compte Claude passe par Claude Code, dans votre navigateur. Une clé API Console, un jeton
longue durée ou une clé de fournisseur cloud saisis dans Atlas sont rangés dans le **trousseau du système**
(Gestionnaire d'identification Windows, Trousseau macOS, Secret Service), jamais dans `settings.json`
ni dans les journaux, et transmis au seul processus `claude` par variable d'environnement. Détails dans [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#authentification).

## Développement

> Ce dépôt contient le code source. Les installeurs et les mises à jour sont publiés dans
> [atlas-releases](https://github.com/ibrahim-stitou/atlas-releases). Les contributions sont bienvenues :
> voir [CONTRIBUTING.md](CONTRIBUTING.md).

Prérequis : Node ≥ 20, pnpm, Rust stable (MSVC sous Windows) et [Claude Code](https://code.claude.com).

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
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | vue d'ensemble, carte du code Rust et de l'interface, données, processus enfants, intégration de Claude Code, sécurité |
| [docs/RELEASING.md](docs/RELEASING.md) | publier une version, workflow de release, secrets, mises à jour automatiques, signature |
| [docs/EXTENSIONS.md](docs/EXTENSIONS.md) | format des paquets d'extension (`.atlasx`), import des `.vsix` de VS Code, Open VSX, catalogue, signature, extensions pour Claude |
| [docs/EXTENSIONS-HOST.md](docs/EXTENSIONS-HOST.md) | extensions avec code : hôte WebAssembly, `atlas:api`, droits, Rust et TypeScript |
| [docs/ROADMAP.md](docs/ROADMAP.md) | grandes étapes du projet |
| [docs/BACKLOG.md](docs/BACKLOG.md) | backlog détaillé, priorités et état d'avancement |

### Publier une version

Montez la version dans `apps/desktop/src-tauri/tauri.conf.json` et `Cargo.toml`, puis poussez un tag :

```bash
git tag v0.5.3
git push origin v0.5.3
```

GitHub Actions construit Windows, macOS et Linux, signe les mises à jour et publie la release dans
[atlas-releases](https://github.com/ibrahim-stitou/atlas-releases/releases). Les installations existantes
proposent ensuite la mise à jour. Détails et dépannage : [docs/RELEASING.md](docs/RELEASING.md).

### Structure

```
apps/desktop/
  src/                 interface SolidJS (components/, lib/, styles)
  src-tauri/           application Tauri : commandes Rust, configuration, icônes
  e2e/                 tests de bout en bout Playwright
crates/atlas-core/     système de fichiers, recherche (ripgrep), surveillance du disque, historique local
crates/atlas-claude/   pilotage du CLI Claude Code, sessions, identifiants, MCP
crates/atlas-term/     terminal intégré (pseudo-terminal natif)
crates/atlas-lsp/      catalogue et installation des serveurs de langage (dont Eclipse JDT LS et java-debug)
crates/atlas-git/      Git et GitHub (CLI git et gh)
crates/atlas-ext-host/ hôte WebAssembly isolé des extensions avec code (wasmtime)
docs/                  documentation technique, feuille de route, backlog
.github/workflows/     CI (ci.yml) et publication (release.yml)
```

## Licence

Atlas est un logiciel libre, distribué sous licence [GNU GPL v3 ou ultérieure](LICENSE) : vous pouvez l'utiliser,
l'étudier, le modifier et le redistribuer, à condition que les versions modifiées que vous distribuez restent
sous la même licence, avec leur code source.

Les dictionnaires orthographiques fournis gardent leur propre licence : MPL 2.0 pour le français (Dicollecte),
licence de SCOWL pour l'anglais (voir `apps/desktop/src-tauri/dictionaries/`).

Les mises à jour officielles sont signées par la clé de l'auteur : une version modifiée ne peut pas se faire
passer pour une mise à jour d'Atlas.

---

<div align="center">
<sub>Atlas est un projet indépendant, non affilié à Anthropic. « Claude » est une marque d'Anthropic.</sub>
</div>
