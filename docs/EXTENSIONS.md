# Extensions

Atlas accepte des extensions **déclaratives** : des données (thèmes, snippets, langages, serveurs de langage),
sans code exécuté par Atlas. C'est la phase 1 du lot T du [backlog](BACKLOG.md#20-extensions-et-place-de-marché).

## Installer, gérer

- **Extensions : installer depuis un fichier (.atlasx, .vsix)…** (palette de commandes) : paquet Atlas, ou
  extension VS Code téléchargée par exemple depuis [Open VSX](https://open-vsx.org).
- **Extensions : gérer les extensions installées…** : activer, désactiver, désinstaller.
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
    ]
  }
}
```

| Champ | Rôle |
|---|---|
| `publisher`, `name` | Identifiant `éditeur.nom` (lettres, chiffres, `-`, `_`, `.`). Réinstaller le même identifiant met à jour l'extension. |
| `engines.atlas` | Version d'Atlas requise : `>=x.y.z`, `^x.y.z`, `x.y.z` ou `*`. Une extension trop récente reste installée mais n'est pas chargée. |
| `themes` | Thème de couleurs au format VS Code (`colors`, `tokenColors`, `include`) ou au format Atlas (`ui`, `editor`, `syntax`, voir `apps/desktop/src/lib/themes.ts`). Les couleurs manquantes viennent du thème sombre ou clair intégré. |
| `snippets` | Fichier au format VS Code, pour l'identifiant de langage donné (`php`, `typescript`, `java`…, ou un langage déclaré par l'extension). |
| `languages` | Nouvelles extensions de fichier, avec un nom, et la coloration d'un langage intégré désigné par une de ses extensions (`grammar`). Un langage intégré n'est jamais remplacé. |
| `languageServers` | Programme à lancer (cherché dans le PATH) pour ces extensions de fichier. Atlas demande l'autorisation à l'installation ; refuser installe l'extension désactivée. |

Les chemins sont relatifs à la racine du paquet et ne peuvent pas en sortir. Taille maximale une fois extrait :
256 Mo.

## Paquet `.vsix` (VS Code)

Atlas lit `extension/package.json` et reprend `contributes.themes`, `contributes.snippets` et
`contributes.languages`. Le reste (grammaires TextMate, commandes, code JavaScript…) est signalé comme
« pas encore pris en charge » à l'installation.

## Code

| Fichier | Rôle |
|---|---|
| `apps/desktop/src-tauri/src/extensions.rs` | Installation (zip, chemins vérifiés, remplacement atomique), liste, désinstallation |
| `apps/desktop/src/lib/extensionsLogic.ts` | Lecture des manifestes, versions, conversion des thèmes VS Code (portées TextMate → couleurs Atlas) |
| `apps/desktop/src/lib/extensions.ts` | Chargement au démarrage, enregistrement des contributions, commandes d'installation et de gestion |
