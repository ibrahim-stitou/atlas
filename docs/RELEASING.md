# Publier une version

Le code source d'Atlas est dans ce dépôt **public** (licence GPL-3.0) ; les installeurs sont publiés dans le dépôt **public**
[`ibrahim-stitou/atlas-releases`](https://github.com/ibrahim-stitou/atlas-releases). Les utilisateurs téléchargent
depuis le dépôt public, et l'application installée y consulte `latest.json` pour se mettre à jour.

## En bref

```bash
# 1. Monter la version (les deux fichiers doivent rester identiques)
#    apps/desktop/src-tauri/tauri.conf.json  → "version": "0.2.0"
#    Cargo.toml (racine, [workspace.package])  → version = "0.2.0"
# 2. Mettre à jour .github/release-notes.md (texte affiché sur la page de la release)
git commit -am "Version 0.2.0"
git push origin main
# 3. Créer et pousser le tag : c'est lui qui déclenche la publication
git tag v0.2.0
git push origin v0.2.0
```

Environ 20 minutes plus tard, la release est publique et toutes les installations existantes proposent
**Redémarrer pour mettre à jour**.

## Ce que fait le workflow

[release.yml](../.github/workflows/release.yml), déclenché par un tag `v*` (ou à la main depuis l'onglet Actions) :

```
create-release ──► build (Windows) ──┐
               ├─► build (macOS)   ──┼─► publish
               └─► build (Linux)   ──┘
```

1. **create-release** vérifie que le tag correspond à la version de `tauri.conf.json`, puis crée un **brouillon**
   dans `atlas-releases` (ou réutilise le brouillon existant si on relance). Il attend que GitHub expose son identifiant.
2. **build** compile sur trois machines GitHub en parallèle, chacune pour son système, avec `tauri-action` :

   | Machine | Fichiers produits |
   |---|---|
   | `windows-latest` | `Atlas_x.y.z_x64-setup.exe` (NSIS), `Atlas_x.y.z_x64_fr-FR.msi`, `Atlas_x.y.z_x64_en-US.msi` |
   | `macos-latest` | `Atlas_x.y.z_universal.dmg`, `Atlas_universal.app.tar.gz` (binaire universel Intel + Apple Silicon) |
   | `ubuntu-22.04` | `.AppImage`, `.deb`, `.rpm` |

   Chaque archive de mise à jour est **signée** avec la clé privée de mise à jour (fichiers `.sig`),
   et `tauri-action` complète `latest.json` avec l'adresse et la signature de chaque plateforme.
3. **publish** passe le brouillon en release publique et la marque comme « dernière ». Tant que cette étape n'a pas
   eu lieu, personne ne voit la release et aucune installation ne reçoit la mise à jour.

Une construction compile pour un seul système : il est impossible de produire l'app macOS ailleurs que sur un Mac,
d'où les trois machines.

## Secrets du dépôt

Dans *Settings → Secrets and variables → Actions* du dépôt du code source :

| Secret | Contenu | Utilisé par |
|---|---|---|
| `RELEASES_TOKEN` | jeton GitHub **à grain fin**, limité au dépôt `atlas-releases`, permission *Contents : read and write* | création, envoi des fichiers, publication |
| `TAURI_SIGNING_PRIVATE_KEY` | contenu de `~/.tauri/lumen-updater.key` | signature des mises à jour |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | mot de passe de cette clé (vide si aucun) | idem |

Le jeton par défaut des Actions (`GITHUB_TOKEN`) ne peut écrire que dans le dépôt qui exécute le workflow :
d'où le jeton dédié, volontairement limité à `atlas-releases`. Il expire : le renouveler avant son échéance.

## Mises à jour automatiques

- La **clé publique** est dans `plugins.updater.pubkey` de `tauri.conf.json` ; elle est compilée dans l'application.
- L'application lit `https://github.com/ibrahim-stitou/atlas-releases/releases/latest/download/latest.json`
  10 secondes après son lancement (`src/lib/updater.ts`), ou à la demande (palette : « Atlas : rechercher des mises à jour »).
- Si la version annoncée est plus récente, l'archive est téléchargée et sa signature vérifiée avec la clé publique :
  une archive non signée par **votre** clé privée est refusée. Puis une notification propose de redémarrer.
- Sous Windows, la mise à jour passe par l'installeur NSIS (installation par utilisateur, sans droits administrateur).
- Désactivable dans Paramètres → Fenêtre.

### Préversions

- Une version à suffixe **numérique** (`0.2.0-1`, `0.2.0-2`…) est publiée comme *pre-release* : elle n'est pas
  « latest », donc le canal stable ne la voit pas. Le workflow refuse `0.2.0-beta.1` : l'installeur MSI n'accepte
  qu'un suffixe numérique. En semver, `0.2.0-1` < `0.2.0` : la version finale remplace ensuite la préversion.
- Chaque publication, préversion ou non, remplace le `latest.json` de la release fixe **`preversions`** du dépôt
  public. Le canal « Préversions » (Paramètres → Fenêtre → Canal de mises à jour) lit
  `…/releases/download/preversions/latest.json` par la commande Rust `check_preview_update` (`src-tauri/src/updates.rs`),
  avec la même vérification de signature.
- Tant que la release `preversions` n'existe pas (avant la première publication par ce workflow), le canal
  « Préversions » se replie sur le canal stable.

> [!CAUTION]
> La clé privée `~/.tauri/lumen-updater.key` ne doit **jamais** être commitée. Sauvegardez-la (gestionnaire de mots
> de passe). Si elle est perdue, les installations existantes ne pourront plus jamais être mises à jour : il faudra
> générer une nouvelle clé et faire réinstaller Atlas à tout le monde.

## Signature des installeurs (pas encore en place)

Les installeurs ne sont pas signés par un certificat de développeur. Conséquences pour les utilisateurs :

- **Windows** : SmartScreen avertit au premier lancement (*Informations complémentaires → Exécuter quand même*).
- **macOS** : Gatekeeper bloque l'ouverture (*clic droit → Ouvrir*, ou `xattr -cr /Applications/Atlas.app`).

Pour signer plus tard :

- **macOS** : compte Apple Developer (99 $/an). Ajouter les secrets `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`,
  `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` : `tauri-action` signe et notarise alors tout seul.
- **Windows** : certificat de signature de code (OV ou EV, ou Azure Trusted Signing), configuré dans
  `bundle.windows` de `tauri.conf.json`.

## Dépannage

| Symptôme | Cause et solution |
|---|---|
| `create-release` : « Le tag … ne correspond pas à la version » | le tag et `tauri.conf.json` divergent : corriger la version, supprimer le tag (`git push --delete origin vX`) et recommencer |
| `create-release` : « La release … est déjà publiée » | une version publiée ne se republie pas : monter la version |
| 401 / 403 / 404 sur `atlas-releases` | `RELEASES_TOKEN` absent, expiré ou sans accès au dépôt |
| Un build échoue | relancer seulement les jobs échoués (*Re-run failed jobs*) : le brouillon est réutilisé |
| `latest.json` absent | `TAURI_SIGNING_PRIVATE_KEY` absent ou mauvais mot de passe : aucune archive n'est signée |
| Les installations ne voient pas la mise à jour | la release est restée en brouillon (job `publish`), ou la version n'a pas été montée |

Vérifier une release publiée :

```bash
gh release view v0.2.0 --repo ibrahim-stitou/atlas-releases
curl -sL https://github.com/ibrahim-stitou/atlas-releases/releases/latest/download/latest.json
```
