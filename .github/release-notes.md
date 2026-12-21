Téléchargez l'installeur de votre système ci-dessous.

- **Windows** : `Atlas_x.y.z_x64-setup.exe` (recommandé) ou `.msi`
- **macOS** (Apple Silicon et Intel) : `Atlas_x.y.z_universal.dmg`
- **Linux** : `.AppImage`, `.deb` ou `.rpm`

Une fois installé, Atlas se met à jour tout seul : il télécharge les nouvelles versions en arrière-plan et propose « Redémarrer pour mettre à jour ».

## Nouveautés de la 0.5.3 : frameworks détectés, prêts à lancer

Le bouton **Exécuter** (Ctrl+F5) reconnaît le framework du projet et propose sa commande de lancement :
- **Python** : Django (`runserver`, test, migrate…), FastAPI (`uvicorn` avec le module et l'application trouvés), Flask (`flask run --debug`), `pytest` ; l'interpréteur du `.venv` du projet est utilisé, ou uv et Poetry s'ils gèrent le projet.
- **Ruby** : Rails (`bin/rails server`, tests ou RSpec, `db:migrate`, console), applications Rack.
- **.NET** : `dotnet watch` et `dotnet run` pour chaque projet exécutable d'une solution (sans les projets de test), build, test, restore.
- **Flutter et Dart** : `flutter run`, test, analyze, pub get.
- **Go, Elixir/Phoenix, Symfony, Deno, Swift, CMake, sbt, Zig** et les cibles d'un **Makefile**.
- **JavaScript** : Next.js, Nuxt, Angular, NestJS, SvelteKit, Astro, Expo… sont nommés à côté de leurs scripts npm ; `start:dev` (NestJS) et `develop` (Gatsby) sont reconnus comme lancement.

## Nouveautés de la 0.5.2 : tous les fichiers, tous les langages

### Fichiers
- **Visionneuse** : les PDF, images, fichiers audio et vidéo s'ouvrent dans un onglet au lieu de l'erreur « fichier binaire ». Images : ajustement, 100 %, zoom (Ctrl+molette) et dimensions. Les autres binaires (ZIP, Office, SQLite…) montrent leur type et leurs premiers octets, avec « Ouvrir dans l'application » et « Afficher dans l'explorateur ».
- **Aperçu Markdown** : les images locales (`![](img/schema.png)`) s'affichent.

### Langages
- **Plus de 70 langages colorés** : SQL avec dialectes (PostgreSQL, MySQL, SQL Server, PL/SQL, Cassandra), Go, C et C++ avec analyse complète ; C#, Ruby, Shell, PowerShell, Dockerfile, TOML, INI/.env, Lua, Dart, Swift, R, Perl, Haskell, Elixir, Erlang, Clojure, OCaml, F#, Julia, Fortran, Protobuf, CMake, LaTeX, Jinja/Twig et d'autres. Une grammaire apportée par une extension VS Code reste prioritaire.
- Fichiers reconnus à leur nom : `Dockerfile`, `Makefile`, `CMakeLists.txt`, `Gemfile`, `Jenkinsfile`, `.env.local`, `.gitignore`…
- **Nouveaux serveurs de langage**, installables depuis la barre d'état : YAML (schémas docker-compose, GitHub Actions, Kubernetes…), Bash (avec les avertissements de ShellCheck), Dockerfile, SQL (sqls, téléchargé par Atlas sans Go ni compilateur), TOML (taplo), Svelte, C# (csharp-ls, version adaptée au SDK .NET installé), Ruby LSP (Ruby avec son Devkit) ; Dart et Lua détectés quand ils sont installés. Un serveur qui s'arrête au démarrage affiche ses dernières lignes d'erreur (sans les piles d'appels) ou indique comment l'installer.

## Nouveautés de la 0.5.1

### Extensions
- **Fiche avant installation** : un clic sur une extension (catalogue Atlas, Open VSX ou installée) ouvre sa fiche : README, éditeur vérifié, licence, téléchargements, versions, droits demandés et ce qu'Atlas utilisera vraiment. L'installation se fait depuis la fiche.
- **Filtre par catégorie** : Thèmes, Langages, Snippets, Claude, Commandes. Sans texte, les extensions les plus téléchargées d'Open VSX dans la catégorie.
- **Mises à jour automatiques** (option, désactivée par défaut) : au démarrage, sauf pour une version qui demande de nouveaux droits ou une extension qui lance des serveurs de langage.
- Confirmation avant de désinstaller, bouton pour accorder les droits manquants, une seule alerte quand une extension met trop de temps à répondre.

### Éditeur
- **TypeScript 7** : le serveur de langage natif (`tsc --lsp`) est utilisé quand le projet l'installe.
- Les **suggestions en ligne** demandent votre accord avant d'envoyer du code à Claude.
- Ctrl+H ouvre le remplacement dans le fichier ; un onglet dont le fichier a été supprimé l'indique au lieu d'afficher une erreur.
- Thèmes VS Code : les couleurs trop peu contrastées sont corrigées.
- Échap ferme le centre de notifications ; textes de l'interface anglaise complétés.
- **Windows** : installeur MSI en anglais en plus du français.

## Nouveautés de la 0.5.0 : extensions et place de marché

### Extensions
- **Vue Extensions** (Ctrl+Maj+X) : paquets `.atlasx` et extensions VS Code `.vsix` (thèmes de couleurs et d'icônes, snippets, langages, grammaires TextMate, paramètres), activées partout ou par projet.
- **Open VSX** : recherche, installation en un clic, recommandations du projet (`.vscode/extensions.json`), et mises à jour des extensions qui en viennent.
- **Extensions avec code** dans un bac à sable **WebAssembly** isolé, écrites en Rust ou en TypeScript : commandes, vues, paramètres, fonctions de langage. Le réseau, les programmes, les secrets et le terminal ne leur sont ouverts qu'avec votre accord, et chaque accès est journalisé.

### Extensions pour Claude
- Une extension peut ajouter à Claude Code des **commandes, agents, compétences, serveurs MCP et hooks**, des **mentions @**, des **vérifications** lancées sur le lot de modifications de Claude, et ses propres **actions** au-dessus des fonctions.
- Les serveurs MCP et compétences de la communauté ont leur section, « Pour Claude Code ».

### Catalogue Atlas
- Catalogue public [atlas-extensions](https://github.com/ibrahim-stitou/atlas-extensions) : chaque paquet est **signé** par son éditeur et sa somme SHA-256 vérifiée ; une extension retirée du catalogue est désactivée.
- **Fiche détaillée** : README, captures, droits demandés, versions et compatibilité, et les points d'attention relevés par l'**analyse automatique** des paquets.

## Nouveautés de la 0.4.0 : Atlas parle Java

### Java, Spring Boot et Jakarta EE
- **Serveur de langage Java** (Eclipse JDT LS), installé en un clic : diagnostics, complétion, survol, renommage, import automatique des projets Maven et Gradle, Lombok.
- **Aller à la définition dans les bibliothèques** : F12 sur une classe du JDK ou d'une dépendance ouvre sa source (ou la classe décompilée).
- **Coloration et icônes** : Java, Kotlin, Groovy, `pom.xml`, Gradle, `web.xml`, JSP, `application.properties` / `.yml`.

### Exécuter et déboguer
- **Bouton Exécuter** en haut à droite (Ctrl+F5) : lance l'application du projet (`spring-boot:run`, `bootRun`, Quarkus, Jetty, npm `dev`/`start`, `cargo run`, `php artisan serve`…), l'arrête, la relance ; ▾ change de configuration.
- **Tomcat pour les projets `war`** : un projet Jakarta EE sans serveur déclaré tourne sur Tomcat 10.1 (Tomcat 9 pour `javax.servlet`), téléchargé automatiquement, sans modifier le `pom.xml`.
- **Débogueur Java** : points d'arrêt, pas à pas, variables, évaluation d'expressions ; lancement d'une classe `main`, d'une application Spring Boot, ou attache à une JVM sur le port 5005.
- Fermer un terminal arrête désormais tous les processus qu'il a lancés (plus de serveur orphelin qui garde son port).

### Tests
- **JUnit 4 et 5** dans l'explorateur de tests, y compris `@Nested` et les tests paramétrés, via Surefire ou Gradle.
- **Déboguer un seul test**, et **couverture JaCoCo** affichée dans l'éditeur, sans toucher au `pom.xml`.

### Spring Boot
- **Nouveau projet Spring Boot** (palette : « Java : nouveau projet Spring Boot… ») : Spring Initializr, Maven ou Gradle, versions de Boot et de Java, jar ou war, dépendances.
- **Complétion de `application.properties` et `.yml`** : toutes les clés des dépendances du projet, avec type, valeur par défaut et description.

### Prérequis
- Un **JDK 21 ou plus récent** pour le serveur de langage Java ; Maven ou Gradle (ou leurs wrappers `mvnw` / `gradlew`) pour construire.

## Nouveautés de la 0.3.0


### Lumen devient Atlas
- **Nouveau nom, nouveau logo.** L'éditeur s'appelle désormais Atlas.
- **Vos données vous suivent.** Au premier lancement, Atlas reprend les réglages, l'historique local et les clés API de Lumen, sans rien effacer. Les fichiers `.lumen/launch.json` et `.lumen/dictionary.txt` de vos projets restent lus.
- **Windows** : Atlas s'installe à côté de Lumen. Une fois Atlas lancé, vous pouvez désinstaller Lumen (Paramètres → Applications).
- La liste des projets récents repart de zéro : rouvrez vos dossiers une fois (Ctrl+O).

### Code source ouvert
- Le code d'Atlas est désormais public, sous licence **GPL-3.0** : [ibrahim-stitou/atlas](https://github.com/ibrahim-stitou/atlas).
- Contributions bienvenues (voir `CONTRIBUTING.md`) ; les failles de sécurité se signalent en privé (voir `SECURITY.md`).
