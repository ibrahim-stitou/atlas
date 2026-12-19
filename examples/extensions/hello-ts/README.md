# Bonjour TypeScript : extension Atlas avec code, en TypeScript

Même extension que l'exemple Rust ([`../hello`](../hello)), écrite en TypeScript et compilée en
composant WebAssembly par [ComponentizeJS](https://github.com/bytecodealliance/ComponentizeJS) :

- `hellots.greet` affiche un message ;
- `hellots.upper` met la sélection en majuscules (droits `workspace:read` et `workspace:write`) ;
- `hellots.zen` lit `https://api.github.com/zen` par l'API `net` (droit `net:api.github.com`) ;
- l'analyse signale les `TODO` des fichiers Markdown et texte ; le mot cherché se change avec le
  paramètre `hellots.marker` ;
- `hellots.loop` montre que l'hôte interrompt une extension qui boucle (5 s).

```sh
npm install
npm run build          # types de l'API (jco guest-types), tsc, puis composant hello-ts.wasm
zip hello-ts.atlasx atlas-extension.json hello-ts.wasm
```

Installer ensuite `hello-ts.atlasx` depuis la vue Extensions (« Installer depuis un fichier »).

## Écrire l'extension

- L'API est importée depuis `atlas:api/<interface>@0.1.0` (`editor`, `workspace`, `settings`,
  `window`) ; `npm run types` en génère les types dans `types/`, d'après
  [`atlas.wit`](../../../crates/atlas-ext-host/wit/atlas.wit).
- Le module exporte `activate`, `runCommand` et `diagnose`. Une exception levée (`throw "message"`)
  devient l'erreur renvoyée à Atlas.
- Les colonnes des problèmes sont en unités UTF-16, comme les index des chaînes JavaScript.
- Pas de `fetch` du navigateur, de fichiers ni de Node : seulement l'API d'Atlas (`atlas:api/net` pour
  le réseau), dans la limite des droits accordés.

## Taille et démarrage

Le composant embarque un moteur JavaScript (SpiderMonkey) : environ 11 Mo, contre 70 Ko pour
l'exemple Rust. Atlas le compile une fois (3 à 4 s), puis garde le résultat en cache (environ 39 Mo) :
le chargement suivant prend une centaine de millisecondes, et les appels environ une milliseconde. Pour une extension qui analyse de gros fichiers,
Rust reste plus rapide (environ 8 fois sur l'exemple).
