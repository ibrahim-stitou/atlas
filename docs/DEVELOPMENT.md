# Guide de développement

Ce document explique comment installer, lancer, tester et faire évoluer Lumen.
Pour l'organisation du code, voir [ARCHITECTURE.md](ARCHITECTURE.md) ; pour publier une version, [RELEASING.md](RELEASING.md).

## Prérequis

| Outil | Version | Remarque |
|---|---|---|
| Node.js | 20 ou plus | |
| pnpm | 9 ou plus | `corepack enable` suffit |
| Rust | stable | sous Windows, la chaîne **MSVC** (Visual Studio Build Tools, charge « Développement Desktop en C++ ») |
| WebView2 | runtime Evergreen | déjà présent sur Windows 10/11 |
| Linux uniquement | `libwebkit2gtk-4.1-dev`, `libsoup-3.0-dev`, `libjavascriptcoregtk-4.1-dev`, `librsvg2-dev`, `libayatana-appindicator3-dev` | voir le job `rust` de [ci.yml](../.github/workflows/ci.yml) |
| Claude Code | dernière version | nécessaire pour tout ce qui touche au panneau Claude |

## Démarrer

```bash
pnpm install
pnpm dev                      # = pnpm --filter @lumen/desktop tauri dev
```

`tauri dev` lance Vite (interface, rechargement à chaud sur le port 1420) puis compile et démarre le binaire Rust.
Une modification Rust recompile et relance la fenêtre ; une modification de l'interface est appliquée à chaud.

## Commandes utiles

Depuis la racine :

| Commande | Effet |
|---|---|
| `pnpm dev` | application en développement |
| `pnpm build` | installeurs du système courant (`target/release/bundle/`) |
| `pnpm test` | tests unitaires de l'interface (Vitest) |
| `cargo test --workspace` | tests du cœur Rust |
| `cargo fmt --all --check` | formatage Rust (vérifié en CI) |
| `cargo clippy --workspace --all-targets -- -D warnings` | lint Rust (aucun avertissement toléré en CI) |

Depuis `apps/desktop` :

| Commande | Effet |
|---|---|
| `pnpm typecheck` | TypeScript de l'interface **et** des tests E2E |
| `npx vitest run` | tests unitaires |
| `npx vite build` | build de l'interface seule |
| `pnpm e2e` | tests de bout en bout (voir plus bas) |

Avant chaque commit : `pnpm typecheck`, `npx vitest run`, `cargo fmt --all --check` et `cargo clippy` doivent passer.

## Où mettre quoi

- **Logique pure** (calculs, analyse de texte, tri, filtres) : un fichier `src/lib/xxxLogic.ts` sans dépendance à Solid ni à Tauri,
  accompagné de `xxxLogic.test.ts`. C'est ce qui est testé unitairement.
- **État et effets** : `src/lib/xxx.ts` (signaux et stores Solid, appels `ipc`).
- **Affichage** : `src/components/Xxx.tsx`, sans logique métier.
- **Accès au système** (fichiers, processus, Git, réseau) : une commande Tauri dans `src-tauri/src/<domaine>.rs`,
  qui délègue au crate correspondant (`crates/lumen-*`) dès que le code dépasse quelques lignes.
- **Commande de la palette ou raccourci** : `src/lib/commands.ts` (un identifiant, un titre traduit, un raccourci facultatif).
- **Paramètre utilisateur** : `src/lib/settingsSchema.ts` (type, valeur par défaut, description) ; il apparaît alors dans l'écran Paramètres.

### Ajouter une commande Tauri

1. Écrire la fonction `#[tauri::command]` dans le module du domaine (`fs.rs`, `git.rs`, `claude.rs`…).
2. L'enregistrer dans `tauri::generate_handler![…]` de `src-tauri/src/lib.rs`.
3. L'appeler depuis l'interface avec `invoke` (voir `src/lib/ipc.ts`).
4. Si elle touche au système de fichiers hors du projet ouvert, vérifier la permission dans `src-tauri/capabilities/`.

Les flux continus (sortie d'un terminal, messages d'un serveur de langage ou de Claude) passent par des **événements**
(`app.emit("term://output", …)`) écoutés côté interface avec `listen`.

## Traductions

L'interface est écrite en français ; `src/lib/i18n/en.ts` associe chaque texte français à sa traduction anglaise.
Utiliser `t("Texte en français")` dans les composants. Une clé dupliquée dans `en.ts` casse la compilation : chercher avant d'ajouter.

## Tests de bout en bout (E2E)

Les tests de `apps/desktop/e2e/` pilotent la **vraie application** par le protocole de débogage de Chrome (CDP), avec Playwright.
Seul WebView2 (Windows) expose ce protocole : les E2E tournent donc sous Windows.

```bash
cd apps/desktop
pnpm tauri build --debug --no-bundle            # construit target/debug/lumen-desktop.exe
pnpm e2e                                        # le lance dans une instance isolée et joue les tests
LUMEN_CDP=http://127.0.0.1:9222 npx playwright test   # ou : se brancher sur une instance déjà lancée
```

L'instance isolée utilise ses propres dossiers, sans toucher à votre configuration :

| Variable | Rôle |
|---|---|
| `LUMEN_USER_DIR` | remplace le dossier de paramètres de Lumen |
| `WEBVIEW2_USER_DATA_FOLDER` | profil WebView2 jetable |
| `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` | ouvre le port CDP |

Pour inspecter l'application en développement avec les outils de Chrome :
lancer `pnpm dev` avec `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`, puis ouvrir `chrome://inspect`.
En build de développement, un clic droit puis « Inspecter » ouvre aussi les outils de WebView2.

## Intégration continue

[ci.yml](../.github/workflows/ci.yml) s'exécute à chaque push sur `main` et sur chaque pull request :

| Job | Système | Contenu |
|---|---|---|
| `frontend` | Ubuntu | typecheck, tests Vitest, build de l'interface |
| `rust` | Ubuntu, Windows, macOS | fmt, clippy, tests des crates |
| `e2e` | Windows | build debug puis tests Playwright contre l'application |

Un nouveau push annule le run précédent de la même branche (`concurrency: cancel-in-progress`).

## Conventions

- Code, commentaires, messages de commit et textes de l'interface **en français**.
- Messages de commit courts à l'impératif ou au nominatif : « Panneau du bas : onglets Terminal, Problèmes, Sortie ».
- Pas de dépendance lourde côté interface : chaque kilo-octet compte pour le démarrage.
- Les identifiants (clés API, jetons) ne transitent jamais par `settings.json` ni par les journaux : coffre du système uniquement.

## Dépannage

| Symptôme | Cause probable |
|---|---|
| `link.exe` introuvable | outils de build MSVC absents |
| Fenêtre blanche en développement | Vite pas encore prêt ou port 1420 occupé |
| « Aucun serveur de langage » | serveur non installé : bouton **Installer** dans la barre d'état |
| Le panneau Claude reste vide | `claude` absent du `PATH`, ou pas connecté (`claude` puis `/login`) |
| Les E2E n'atteignent pas le port CDP | une autre instance WebView2 utilise le même profil : fermer Lumen ou changer `WEBVIEW2_USER_DATA_FOLDER` |
