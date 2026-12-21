# Rapport de test — Atlas 0.5.1

Test réel de la version publiée le 21 décembre 2026 :
[atlas-releases v0.5.1](https://github.com/ibrahim-stitou/atlas-releases/releases/tag/v0.5.1).
Elle corrige et complète la 0.5.0 (voir [RAPPORT-TEST-v0.5.0.md](RAPPORT-TEST-v0.5.0.md), « Suivi des corrections »).

## Conditions

- **Binaire testé** : `Atlas_0.5.1_x64_en-US.msi` (nouveau MSI en anglais), téléchargé depuis la release et extrait sans installation (`msiexec /a`). L'installation existante d'Atlas n'est pas touchée.
- **Isolement** : paramètres et extensions (`ATLAS_USER_DIR`), cache (`ATLAS_EXT_CACHE`) et profil WebView2 dans des dossiers jetables.
- **Réseau réel** : catalogue GitHub `atlas-extensions`, Open VSX, hôte `atlas-ext-host` 0.5.1 téléchargé depuis la release.
- **Pilotage** : interface réelle par le port de débogage de WebView2.

## Vérification de la release

| Élément | Résultat |
| --- | --- |
| Workflow `release.yml` (3 plateformes, publication) | ✅ |
| Installeurs Windows (exe, **msi fr-FR et en-US**), macOS (dmg, app.tar.gz), Linux (AppImage, deb, rpm) + `.sig` | ✅ |
| Hôtes `atlas-ext-host` (4 cibles) + `.sig` | ✅ |
| `latest.json` en 0.5.1 ; mise à jour Windows par l'installeur NSIS | ✅ |
| Version renvoyée par l'application | ✅ `0.5.1` |

## Parcours

| Domaine | Scénario | Résultat |
| --- | --- | --- |
| Catalogue | Exemple `acme.hello` proposé en 0.4.1 (republié, signé) | ✅ |
| Fiche | Clic sur l'extension du catalogue : description, droits demandés, points d'attention, contributions, versions compatibles | ✅ |
| Installation | « Installer 0.4.1 » depuis la fiche : signature et SHA-256 vérifiés, hôte 0.5.1 téléchargé une fois, notification du contenu (14 commandes, 1 paramètre…) | ✅ |
| Catégories | Toutes, Thèmes, Langages, Snippets, Claude, Commandes ; Thèmes sans texte : 2 269 thèmes Open VSX, les plus téléchargés | ✅ |
| Open VSX | Recherche « tokyo night », fiche (éditeur vérifié, licence, note, « 3 thèmes »), installation depuis la fiche | ✅ 1.1.2 |
| Mise à jour auto | Option activée, Tokyo Night ramenée à 1.0.0 : au redémarrage, « Tokyo Night mise à jour automatiquement en 1.1.2. » | ✅ |
| Mémoire | Au repos après installation de deux extensions (barre d'état) | 233 Mo |

## Non testé

- **Mise à jour 0.5.0 → 0.5.1 d'une installation réelle** : votre Atlas installé doit proposer « Redémarrer pour mettre à jour » au prochain démarrage. Je ne l'ai pas lancée pour ne pas modifier l'installation.
- **Message « 1 fichier Markdown »** de l'exemple hello à l'exécution : il faut ouvrir un dossier et lancer la commande. La correction est dans le code et dans le paquet 0.4.1.
- macOS et Linux : seuls les fichiers publiés ont été vérifiés.

## Points relevés

| # | Gravité | Constat | Proposition |
| --- | --- | --- | --- |
| C1 | faible | `latest.json` : l'entrée `windows-x86_64-msi` pointe vers le MSI **en-US**. Une installation faite par le MSI français se mettrait à jour avec l'installeur anglais. Cela ne change que la langue des fenêtres de l'installeur, pas Atlas. | Garder une seule langue pour l'entrée MSI (fr-FR) dans le workflow, ou laisser tel quel. |
| C2 | à confirmer | Installer depuis la fiche accorde d'emblée tous les droits listés (`extensions.granted`), sans boîte de confirmation distincte : la fiche tient lieu de consentement. | Vérifier que c'est voulu ; sinon, une confirmation qui récapitule les droits sensibles (terminal, secrets, réseau). |
