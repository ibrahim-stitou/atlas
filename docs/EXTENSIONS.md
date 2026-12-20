# Extensions

Atlas accepte des extensions **déclaratives** : des données (thèmes, snippets, langages, serveurs de langage),
sans code exécuté par Atlas. C'est la phase 1 du lot T du [backlog](BACKLOG.md#20-extensions-et-place-de-marché).

## Installer, gérer

- **Vue Extensions** (`Ctrl+Shift+X`, icône pièce de puzzle) : extensions installées (activer, désactiver,
  désinstaller, appliquer ou choisir un de leurs thèmes avec aperçu), filtre, et installation depuis un fichier.
- **Recommandées pour ce projet** : les identifiants de `recommendations` dans `.atlas/extensions.json` ou
  `.vscode/extensions.json` du projet. Celles qui ne sont pas installées s'affichent avec leur fiche
  [Open VSX](https://open-vsx.org) et s'installent en un clic (dernière version, téléchargée depuis open-vsx.org).
- **Recherche Open VSX** : dès deux caractères, le champ du haut filtre les extensions installées et cherche aussi
  sur Open VSX (30 résultats par page, triés par pertinence, avec l'éditeur, ✓ s'il est vérifié, et le nombre de
  téléchargements). Un résultat s'installe en un clic ; seules ses parties prises en charge (thèmes, snippets,
  langages, grammaires) sont actives, le reste est signalé à l'installation.
- **Mises à jour Open VSX** : Atlas retient la provenance des extensions installées depuis Open VSX
  (`.sources.json` du dossier des extensions) et y cherche leur dernière version au démarrage et à chaque
  « Relire ». Une version plus récente apparaît dans « Mises à jour ». Une extension installée depuis un
  fichier ou le catalogue Atlas n'est jamais remplacée par celle d'Open VSX du même identifiant.
- **Catalogue Atlas** : les extensions Atlas de l'index Git
  [`atlas-extensions`](https://github.com/ibrahim-stitou/atlas-extensions) (un fichier par extension,
  ajouté par pull request et vérifié en CI). La vue l'affiche sous les extensions installées, filtré par le
  champ du haut ; une extension s'installe en un clic, dans sa version la plus récente compatible avec
  Atlas. Atlas relit l'index, télécharge le paquet en HTTPS et le refuse si sa somme SHA-256 diffère de
  l'index, si sa **signature** ne vient pas de la clé de l'éditeur, ou si son manifeste n'annonce pas
  l'identifiant et la version attendus. Les droits sont ensuite demandés comme pour un paquet installé
  à la main.
- **Pour Claude Code** : les extensions du catalogue qui apportent un plugin Claude Code ont leur section,
  avec leurs serveurs MCP, compétences, commandes et agents (relevés dans le paquet par la CI de l'index,
  et cherchés par le filtre). C'est ainsi que se partagent les serveurs MCP et les compétences de la
  communauté : une extension sans code, qui ne porte que le plugin.
- **Fiche** : un clic sur une extension du catalogue ouvre sa fiche : droits demandés, points d'attention
  relevés par l'analyse automatique de l'index (terminal, programme qui exécute n'importe quoi, scripts
  du plugin Claude Code, serveur MCP sans version fixée…), contributions,
  captures d'écran, versions avec leur compatibilité, README, et le bouton d'installation ou de mise à
  jour. Les liens du README sont copiés au clic plutôt qu'ouverts ; ses images sont retirées, les
  captures (HTTPS, 3 Mo au plus, PNG, JPEG, WebP ou GIF) passent par Atlas.
- **Signature des paquets** : chaque éditeur publie sa clé publique minisign dans l'index
  (`publishers/<éditeur>.json`) et signe chaque paquet. Atlas retient la clé vue à la première
  installation : si l'index en annonce une autre ensuite, il refuse le paquet (la clé est oubliée
  quand la dernière extension de cet éditeur est désinstallée).
- **Liste de blocage** : `blocklist.json` de l'index retire une extension, ou certaines versions, avec
  une raison. Atlas ne les propose plus, refuse de les installer et désactive une extension installée
  qui y figure, en prévenant l'utilisateur. La dernière copie lue de l'index sert hors ligne, pour que
  la liste de blocage s'applique toujours.
- **Mises à jour** : une extension installée dont l'index propose une version plus récente et compatible
  apparaît en tête de la vue, avec « Mettre à jour ». En développement, `ATLAS_EXT_INDEX` désigne un
  autre index (URL HTTPS, ou fichier local dont les paquets peuvent alors être des chemins locaux).
- Palette de commandes : **Extensions : installer depuis un fichier (.atlasx, .vsix)…** et
  **Extensions : gérer les extensions installées…**.
- **Par projet** : quand un projet est ouvert, le bouton d'activation propose « dans ce projet » ou
  « partout ». Le choix d'un projet prime sur le choix global ; il est personnel (paramètre
  `extensions.projects`, par dossier de projet) et n'est pas écrit dans le dépôt.
- Les extensions sont extraites dans `<données d'Atlas>/extensions/<éditeur.nom>/` (Windows :
  `%LOCALAPPDATA%\io.github.ibrahimstitou.atlas\extensions`). Les extensions désactivées sont listées dans
  le paramètre `extensions.disabled`.

## Paquet `.atlasx`

Une archive zip avec `atlas-extension.json` à la racine :

```json
{
  "publisher": "demo",
  "name": "ocean",
  "displayName": "Océan",
  "version": "1.0.0",
  "description": "Thème, snippets PHP et langage .tpl",
  "engines": { "atlas": ">=0.5.0" },
  "contributes": {
    "themes": [{ "label": "Océan profond", "dark": true, "path": "themes/ocean.json" }],
    "snippets": [{ "language": "php", "path": "snippets/php.json" }],
    "languages": [{ "id": "tpl", "extensions": [".tpl"], "aliases": ["Gabarit"], "grammar": "html" }],
    "languageServers": [
      { "name": "Tpl LS", "command": "tpl-language-server", "args": ["--stdio"], "languages": { "tpl": "tpl" } }
    ],
    "configuration": {
      "title": "Gabarits",
      "properties": {
        "tpl.validate": { "type": "boolean", "default": true, "description": "Vérifie les gabarits." },
        "tpl.server.trace": { "type": "string", "enum": ["off", "messages", "verbose"], "default": "off" },
        "tpl.maxProblems": { "type": "integer", "minimum": 1, "maximum": 1000, "default": 100 }
      }
    }
  }
}
```

| Champ | Rôle |
|---|---|
| `publisher`, `name` | Identifiant `éditeur.nom` (lettres, chiffres, `-`, `_`, `.`). Réinstaller le même identifiant met à jour l'extension. |
| `engines.atlas` | Version d'Atlas requise : `>=x.y.z`, `^x.y.z`, `x.y.z` ou `*`. Une extension trop récente reste installée mais n'est pas chargée. |
| `themes` | Thème de couleurs au format VS Code (`colors`, `tokenColors`, `include`) ou au format Atlas (`ui`, `editor`, `syntax`, voir `apps/desktop/src/lib/themes.ts`). Les couleurs manquantes viennent du thème sombre ou clair intégré. |
| `snippets` | Fichier au format VS Code, pour l'identifiant de langage donné (`php`, `typescript`, `java`…, ou un langage déclaré par l'extension). |
| `languages` | Nouvelles extensions de fichier, avec un nom, et la coloration d'un langage intégré désigné par une de ses extensions (`grammar`). Un langage intégré n'est jamais remplacé, sauf par une double extension plus précise (`.blade.php` l'emporte sur `.php`). `configuration` : fichier de configuration de langage VS Code (commentaires pour `Ctrl+/`, paires fermées automatiquement). |
| `grammars` | Grammaires TextMate au format JSON (`language`, `scopeName`, `path`, `injectTo` facultatif). Un langage sans `grammar` est coloré par la grammaire qui le désigne ; une grammaire peut en inclure une autre par sa portée. |
| `languageServers` | Programme à lancer (cherché dans le PATH) pour ces extensions de fichier. Atlas demande l'autorisation à l'installation ; refuser installe l'extension désactivée. |
| `configuration` | Paramètres, au format VS Code (un objet `{ title, properties }` ou une liste de tels objets). Ils s'affichent dans **Paramètres › Extensions**, groupés par `title`, et sont enregistrés dans `settings.json` comme ceux d'Atlas. Voir ci-dessous. |
| `main`, `commands` | Code de l'extension : composant WebAssembly (`.wasm`) et commandes de la palette qu'il exécute (`command`, `title`, `category` facultative). Voir « Extensions avec code ». |
| `activationEvents` | Quand charger le code sans attendre une commande : `onStartupFinished`, `onLanguage:<id>`, `workspaceContains:<nom>`. |
| `contributes.diagnostics` | Langages (ou `*`) dont le composant relève les problèmes, à l'ouverture et à l'enregistrement ; demande `workspace:read`. |
| `contributes.languageFeatures` | Fonctions de langage fournies par le composant (`language-provider`), par langage : `{ "markdown": ["completion", "hover", "codeActions", "formatting"] }`. |
| `contributes.views` | Arbres fournis par le composant (`view-provider`), au format VS Code : `{ "explorer": [{ "id": "acme.todo", "name": "À faire" }] }`. Ils s'affichent dans « Vues des extensions » de la barre d'activité. |
| `contributes.contextProviders` | Mentions `@` du panneau Claude remplies par le composant : `[{ "name": "jira", "description": "Tickets Jira", "argument": "clé du ticket", "command": "acme.jiraContext" }]`. Voir « Fournisseurs de contexte ». |
| `contributes.agentChecks` | Vérifications du lot « Modifié par Claude » : `[{ "id": "acme.licences", "title": "En-têtes de licence", "command": "acme.checkLicences" }]`. Voir « Vérifications du lot de Claude ». |
| `contributes.claudeActions` | Actions Claude du code lens, déclaratives : `[{ "title": "Revue", "prompt": "Relis {name}…", "languages": ["rust"], "workspaceContains": ["Cargo.toml"], "replaces": "tests" }]`. Voir « Actions Claude ». |
| `contributes.claude` | Plugin Claude Code du paquet : `{ "plugin": "claude" }` (dossier au format des plugins de Claude Code). Voir « Plugin Claude Code ». Demande le droit `claude`, ajouté d'office. |
| `permissions` | Droits demandés : `workspace:read`, `workspace:write`, `net:<domaine>`, `process:<programme>`, `secrets`, `terminal`, `claude`. Accordés par l'utilisateur avant le premier chargement, dans un dialogue qui détaille ce que l'extension demande. |

Les chemins sont relatifs à la racine du paquet et ne peuvent pas en sortir. Taille maximale une fois extrait :
256 Mo.

### Paramètres (`configuration`)

Chaque propriété est une clé à points (`tpl.server.trace`), qui ne peut pas reprendre une clé d'Atlas ni
celle d'une autre extension. Atlas comprend :

- `type` : `boolean` (interrupteur), `string` (champ texte), `number` ou `integer` (champ nombre, bornes
  `minimum` et `maximum`), `array` ou `object` (modifiés dans `settings.json`) ; avec `enum` (et
  `enumItemLabels` facultatif), une liste de choix ;
- `default`, `description` ou `markdownDescription` (le Markdown est ramené à du texte), `order` ;
- les propriétés avec `deprecationMessage` sont ignorées.

Le libellé vient de la clé, sans son premier segment : `tpl.server.maxProblems` s'affiche
« Server › Max problems ». Une valeur de `settings.json` invalide (mauvais type, hors des choix) est
remplacée par la valeur par défaut ; un nombre est ramené dans ses bornes.

Les serveurs de langage de l'extension reçoivent ces paramètres, imbriqués (`{ "tpl": { "server": { "trace":
"off" } } }`) : par `workspace/didChangeConfiguration` au démarrage puis à chaque changement fait dans l'écran
Paramètres, et en réponse à `workspace/configuration` (section demandée, ou `null`).

Les paramètres d'une extension VS Code ne sont pas repris : sans son code, ils n'auraient aucun effet.

## Paquet `.vsix` (VS Code)

Atlas lit `extension/package.json` et reprend `contributes.themes`, `contributes.snippets` et
`contributes.languages`, `contributes.grammars` et `contributes.iconThemes` (grammaires JSON ; les anciennes au format plist sont
signalées). Le reste (commandes, code JavaScript…) est signalé comme « pas encore pris en charge » à
l'installation.

Le moteur TextMate (expressions Oniguruma traduites en expressions JavaScript, sans WebAssembly) n'est chargé
qu'à l'ouverture d'un fichier qui en a besoin. Une ligne de plus de 10 000 caractères reste sans couleur.
Les grammaires de base que VS Code fournit lui-même (HTML, CSS, SCSS, JavaScript, TypeScript, JSON, SQL,
XML, PHP, YAML, shell, Python, Java) sont chargées quand une grammaire d'extension les inclut : le HTML,
le CSS et le JavaScript d'un fichier Blade sont ainsi colorés.

Les thèmes d'icônes (Material Icon Theme, par exemple) se choisissent avec **Préférences : thème d'icônes**
ou le bouton de l'extension dans la vue Extensions. Atlas lit les icônes SVG (`iconPath`) : nom de fichier,
extensions (la plus longue d'abord), langage, dossiers ouverts ou fermés, variante `light` pour les thèmes
clairs. Les icônes de police (`fontCharacter`, comme Seti) ne sont pas encore prises en charge : les icônes
d'Atlas les remplacent, comme pour tout fichier que le thème ne couvre pas.

### Extensions avec code (`main`)

Une extension peut exécuter du code : un composant WebAssembly qui implémente l'API
[`atlas:api`](../crates/atlas-ext-host/wit/atlas.wit). Il tourne hors d'Atlas, dans le processus
`atlas-ext-host`, sans accès direct aux fichiers, au réseau ni aux variables d'environnement, avec 64 Mo
de mémoire et 5 s par appel au plus ; une extension qui dépasse ou plante est arrêtée sans effet sur l'IDE.
Elle passe par l'API pour lire le document actif ou la sélection, lire, chercher ou modifier les fichiers
du projet, poser une question, écrire dans la barre d'état, décorer le texte, lire ses paramètres,
signaler des problèmes, joindre un domaine en HTTPS, lancer un programme, une commande dans un terminal
ou une tâche du projet, ou garder un secret dans le coffre du système, dans la limite des droits
accordés (`permissions`). Elle peut aussi fournir complétion, survol, actions de code et mise en forme
(`contributes.languageFeatures`), des arbres (`contributes.views`) et des panneaux web, affichés dans une iframe isolée sans
réseau ni accès à Atlas, qui échangent des messages avec elle. Chaque accès réseau, programme
ou secret, accordé ou refusé, est noté dans le journal des accès (palette : « Extensions : journal des
accès »). Le profil (« Extensions : profil ») montre pour chacune la mémoire, les temps et les appels
les plus lents ; une extension qui bloque plus d'une seconde est signalée, avec sa désactivation proposée.
Exemples complets en Rust ([`examples/extensions/hello`](../examples/extensions/hello)) et en
TypeScript ([`examples/extensions/hello-ts`](../examples/extensions/hello-ts), compilé par
ComponentizeJS : plus gros et plus lent au premier chargement, mis en cache ensuite).

```sh
rustup target add wasm32-wasip2
cd examples/extensions/hello && cargo build --release --target wasm32-wasip2
# paquet : atlas-extension.json + hello.wasm dans un zip renommé en .atlasx
```

L'hôte n'est pas dans l'installeur : Atlas le télécharge la première fois qu'une extension avec code en a
besoin, et vérifie sa signature. En développement : `cargo build -p atlas-ext-host`, l'exécutable est
alors à côté de celui d'Atlas (ou se désigne par `ATLAS_EXT_HOST`). Conception et suite :
[EXTENSIONS-HOST.md](EXTENSIONS-HOST.md).

### Plugin Claude Code (`contributes.claude`)

Une extension, avec ou sans code, peut apporter à Claude Code des commandes slash, des agents, des
compétences (skills), des serveurs MCP et des hooks : un dossier du paquet au format des
[plugins de Claude Code](https://code.claude.com/docs/en/plugins) (`.claude-plugin/plugin.json`,
`commands/`, `agents/`, `skills/<nom>/SKILL.md`, `.mcp.json`, `hooks/hooks.json`), désigné par
`contributes.claude.plugin`.

- **Accord** : avant le premier chargement, Atlas lit le plugin et montre ce qu'il ajoute (commandes
  `/plugin:commande`, agents, compétences, serveurs MCP et leur programme ou adresse, hooks, exécutables
  de `bin/`). Les serveurs MCP locaux, les hooks et les exécutables tournent sur la machine avec les
  droits de l'utilisateur, hors du bac à sable des extensions : le dialogue le dit, en avertissement.
- **Chargement** : chaque nouvelle conversation du panneau Claude reçoit les plugins des extensions
  actives (`--plugin-dir`, pour cette session seulement : rien n'est écrit dans la configuration de
  Claude Code). Désactiver l'extension, dans le projet ou partout, ou la désinstaller, l'en retire à la
  conversation suivante. Atlas refuse tout dossier hors des extensions installées.
- **Contenu** : le bouton ✦ de l'extension, dans la vue Extensions, liste ce que le plugin ajoute. Les
  commandes du plugin apparaissent dans le menu `/` du panneau Claude.

Exemple sans code : [`examples/extensions/revue`](../examples/extensions/revue) (une commande, un
agent de relecture, une compétence). Vérifier un plugin : `claude plugin validate <dossier>`.

### Fournisseurs de contexte (`contributes.contextProviders`)

Une extension avec code ajoute des mentions au panneau Claude, à côté de `@sélection`, `@problèmes`,
`@terminal` et `@changements` : `@jira`, `@db-schema`, `@logs`… Elles sont proposées dans la liste du `@`
(avec la description et le nom de l'extension), et remplacées à l'envoi par ce que le composant renvoie.

- **Nom** : minuscules, chiffres et `-` (32 caractères au plus), hors des noms d'Atlas ; si deux
  extensions prennent le même, la première l'emporte. 20 fournisseurs par extension au plus.
- **Argument** : `@jira:PROJ-12` (ou `@"jira:bug ouvert"` avec des espaces). La commande `command` du
  composant (`run-command`) reçoit le texte après `:` comme chaîne JSON (`"PROJ-12"`, `""` sans argument).
  Avec `argument` (indication affichée), la mention choisie dans la liste est insérée avec `:`.
- **Réponse** : du JSON : un texte, `{ "title": "…", "body": "…", "lang": "sql" }`, ou `null` quand il
  n'y a rien à joindre. Au-delà de 60 000 caractères, le texte est tronqué ; au-delà de 30 s, le message
  part sans ce contexte, et l'utilisateur en est averti comme pour les autres mentions sans contenu.
- **Droits** : ceux de l'extension (`net:jira.acme.com`, `secrets`…), accordés à l'installation. Le
  contexte n'est demandé que quand l'utilisateur écrit la mention.

Exemple : `@marqueurs` de [`examples/extensions/hello`](../examples/extensions/hello) (les lignes qui
portent le marqueur, `@marqueurs:docs` pour les seuls fichiers dont le chemin contient « docs »).

### Vérifications du lot de Claude (`contributes.agentChecks`)

Une extension avec code contrôle les fichiers que Claude a modifiés (lot « Modifié par Claude » du
panneau) : règles d'architecture, sécurité, licences, marqueurs oubliés…

- **Quand** : à chaque fin de réponse de Claude qui laisse le lot non vide, et sur le bouton « Vérifier »
  du lot. Un nouveau passage remplace le précédent ; vider le lot efface les résultats.
- **Appel** : la commande `command` du composant reçoit `{ "files": ["src/a.ts", …] }`, les fichiers du
  lot qui sont dans le projet (chemins relatifs, lisibles avec `workspace:read`). 60 s au plus.
- **Réponse** : `[{ "path": "src/a.ts", "line": 0, "severity": "error" | "warning" | "info", "message": "…" }]`
  (`line` à partir de 0, facultative ; `warning` par défaut). Les constats sur d'autres fichiers sont
  écartés, 200 au plus par vérification. `[]` : rien à signaler.
- **Affichage** : chaque vérification et ses constats au-dessus des fichiers du lot (un clic ouvre la
  ligne), un compteur par fichier. « Demander une correction » prépare dans le champ de saisie un
  message qui liste les constats : rien n'est envoyé à Claude sans l'utilisateur.

Exemple : « Marqueurs laissés » de [`examples/extensions/hello`](../examples/extensions/hello).

### Outils accordés sans demande (`contributes.claude.allowedTools`)

Par défaut, Claude demande avant chaque appel à un outil MCP du plugin. L'extension peut nommer ceux
qui sont sans risque (lecture, recherche) pour qu'Atlas les accepte sans demander :

```json
"claude": { "plugin": "claude", "allowedTools": ["docs__search", "metriques"] }
```

- `serveur__outil` vise un outil, `serveur` tous les outils de ce serveur MCP du plugin. Seuls les
  outils du plugin de l'extension sont couverts (`mcp__plugin_<plugin>_<serveur>__<outil>` dans
  Claude Code), jamais `Bash`, `Edit` ni les outils d'un autre plugin. 20 entrées au plus.
- Chaque entrée est un droit (`claude-tool:docs__search`) montré à l'installation ; en ajouter une
  dans une mise à jour redemande le consentement, et le retirer dans la vue Extensions le révoque.
- Cela ne vaut que dans le panneau Claude d'Atlas, qui répond aux demandes d'autorisation.

### Actions Claude (`contributes.claudeActions`)

Au-dessus des fonctions, méthodes et classes, le code lens propose « Expliquer · Écrire les tests ».
Une extension, même sans code, y ajoute ses actions ou remplace celles d'Atlas pour un langage ou un
framework : tests Vitest, JUnit ou pytest selon le projet, revue de sécurité, documentation…

- **`prompt`** : le message pour Claude (4 000 caractères au plus). `{name}`, `{kind}` (fonction,
  méthode…), `{file}`, `{lines}`, `{language}` et `{code}` (le code du symbole, avec son chemin) y sont
  remplacés ; sans `{code}`, le code est ajouté à la fin.
- **`languages`** : identifiants de langage visés (`typescript`, `rust`…), tous s'il manque.
- **`workspaceContains`** : noms de fichiers ou de dossiers à la racine du projet qui signalent le
  framework (`vitest.config.ts`, `pom.xml`) ; un seul suffit, tous les projets s'il manque.
- **`replaces`** : `explain` ou `tests` remplace l'action d'Atlas là où l'action s'applique (`title`
  reprend alors son libellé s'il manque). Sinon l'action s'ajoute, trois au plus par ligne.
- **Envoi** : le message vient d'un tiers, il est donc préparé dans le champ de saisie du panneau
  Claude, à relire avant envoi ; seules les actions d'Atlas partent directement.

Exemple : [`examples/extensions/revue`](../examples/extensions/revue) (« Revue », et des tests Vitest
dans les projets qui ont un `vitest.config.*`).

## Code

| Fichier | Rôle |
|---|---|
| `apps/desktop/src-tauri/src/extensions.rs` | Installation (zip, chemins vérifiés, remplacement atomique), liste, désinstallation |
| `apps/desktop/src/components/ExtensionDetail.tsx` | Fiche d'une extension du catalogue |
| `apps/desktop/src-tauri/src/ext_index.rs` | Index Git des extensions : lecture, téléchargement, somme SHA-256 et manifeste vérifiés |
| `apps/desktop/src/lib/claudeTools.ts` | Outils MCP des plugins d'extensions accordés sans demande |
| `apps/desktop/src/lib/claudeActions.ts` | Actions Claude des extensions : registre, langage et framework du fichier, code lens |
| `apps/desktop/src/lib/agentChecks.ts` | Vérifications des extensions sur le lot de Claude : registre, passage, résultats |
| `apps/desktop/src/lib/contextProviders.ts` | Fournisseurs de contexte des extensions : registre, appel du composant, délai |
| `apps/desktop/src-tauri/src/claude_plugin.rs` | Plugins Claude Code des extensions : contenu (commandes, agents, compétences, MCP, hooks), dossiers vérifiés avant `--plugin-dir` |
| `apps/desktop/src/lib/extensionsLogic.ts` | Lecture des manifestes, versions, conversion des thèmes VS Code (portées TextMate → couleurs Atlas, et → étiquettes de coloration) |
| `apps/desktop/src/lib/textmate.ts` | Registre des grammaires, découpage ligne à ligne pour CodeMirror |
| `apps/desktop/src/lib/extensions.ts` | Chargement au démarrage, enregistrement des contributions, commandes d'installation et de gestion |
| `crates/atlas-ext-host` | Hôte des extensions avec code (Wasmtime), processus séparé |
| `apps/desktop/src-tauri/src/ext_host.rs` | Lancement de l'hôte et dialogue avec lui |
| `apps/desktop/src/lib/extensionHost.ts` | Commandes des extensions dans la palette, messages affichés |
