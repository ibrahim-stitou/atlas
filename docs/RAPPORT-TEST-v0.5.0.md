# Rapport de test — Atlas 0.5.0

Test réel de la version publiée le 20 décembre 2026 :
[atlas-releases v0.5.0](https://github.com/ibrahim-stitou/atlas-releases/releases/tag/v0.5.0).

## Conditions

- **Binaire testé** : `Atlas_0.5.0_x64_fr-FR.msi`, téléchargé depuis la release et extrait sans installation (`msiexec /a`). L'installation existante d'Atlas n'est pas touchée.
- **Isolement** :
  - paramètres, extensions et hôte d'extensions dans un dossier jetable (`ATLAS_USER_DIR`) ;
  - profil WebView2 jetable (`WEBVIEW2_USER_DATA_FOLDER`) ;
  - projet de test : dépôt Git avec `util.ts`, `hello.ts`, `notes.py`, `notes.md`.
- **Réseau réel** : catalogue GitHub `atlas-extensions`, Open VSX, hôte `atlas-ext-host` 0.5.0 téléchargé depuis la release.
- **Pilotage** : interface réelle (clavier, clics) par le port de débogage de WebView2. Les boîtes de dialogue natives sont pilotées par UI Automation.

## Vérification de la release

| Élément | Résultat |
| --- | --- |
| Workflow `release.yml` (création, 3 plateformes, publication) | ✅ 5 jobs verts |
| Installeurs Windows (exe, msi), macOS (dmg, app.tar.gz), Linux (AppImage, deb, rpm) + `.sig` | ✅ |
| Hôtes `atlas-ext-host` (4 cibles) + `.sig` | ✅ |
| `latest.json` en 0.5.0, signatures présentes | ✅ |
| Version renvoyée par l'application | ✅ `0.5.0` |

## Parcours fonctionnel

| Domaine | Scénario | Résultat |
| --- | --- | --- |
| Démarrage | Ouverture du dernier projet | ✅ 3,1 s |
| Éditeur | Ctrl+P, édition, Ctrl+S | ✅ fichier écrit |
| Éditeur | Ctrl+F, remplacer tout, enregistrer | ✅ |
| Éditeur | Ctrl+G (aller à la ligne), Ctrl+\ (scinder) | ✅ |
| Explorateur | Nouveau fichier, renommer (onglet suivi), menu contextuel | ✅ |
| Explorateur | Mettre à la corbeille | ✅ confirmation affichée (annulée volontairement, pour ne pas toucher la corbeille du système) |
| Recherche | Recherche globale « Bonjour » | ✅ 2 résultats dans 2 fichiers |
| Git | Statut, « Tout indexer et valider », commit | ✅ commit créé, arbre propre |
| Git | Créer une branche (palette) | ✅ branche active, barre d'état à jour |
| Terminal | PowerShell, `echo terminal-ok-$((6*7))` | ✅ `terminal-ok-42` |
| Thèmes | Palette « thème de couleur », thème Open VSX | ✅ appliqué (`--bg` modifié) |
| Langue | Passage en anglais puis retour | ✅ menus traduits — voir B5 |
| Paramètres | Écran Ctrl+, catégories, aperçu des thèmes | ✅ |
| Débogage | Vue Exécuter et déboguer | ✅ affichée (pas de session lancée) |
| Tests | Commandes de l'explorateur de tests | ✅ présentes (aucun test dans le projet) |
| LSP | TypeScript | ❌ voir B3 |
| Extensions | Catalogue réel : sections « Catalogue Atlas » et « Pour Claude Code » | ✅ |
| Extensions | Fiche détaillée (droits, points d'attention, contributions, versions) | ✅ |
| Extensions | Installation de `acme.hello` + téléchargement de l'hôte 0.5.0 | ✅ (2ᵉ essai) — voir B1 |
| Extensions | 14 commandes de l'extension dans la palette | ✅ |
| Extensions | Saluer, `git --version`, compter les Markdown | ✅ |
| Extensions | Limite de durée (5 s) et de mémoire (64 Mo) | ✅ interrompues proprement |
| Extensions | Plugin Claude `acme.revue` : consentement listant commande, agent et compétence | ✅ |
| Extensions | Open VSX : recherche « tokyo night » (172 résultats), installation | ✅ 1,1 s, provenance `open-vsx` enregistrée |
| Extensions | Désinstallation | ✅ — voir A4 |
| Claude (interface seule) | Panneaux MCP, Mémoire, Compte | ✅ affichés |
| Mémoire | Processus Atlas + WebView2 + hôte | ≈ 590 Mo (WebView2 ≈ 540 Mo), hôte d'extensions 15 Mo |
| Fin | Aucun processus restant, aucun secret de test | ✅ |

## Bugs

### B1 — Première installation : droits jamais accordés, aucune notification (gravité moyenne)

- **Observé** : première installation de `acme.hello` depuis la fiche détaillée.
  - L'extension est restée « activée » mais « bloquée : droits non accordés ».
  - Aucune notification de fin d'installation.
  - Plus aucune boîte de dialogue ouverte quelques secondes plus tard.
- **Second essai** (désinstaller puis réinstaller) : la demande de droits s'affiche et tout fonctionne.
- **Hypothèse** : la promesse de `askPermissions` ne s'est pas résolue, ou la boîte native a été fermée sans réponse, et `afterInstall` n'est jamais allé au bout.
- **À faire** :
  - prévoir un délai ou une reprise ;
  - afficher « Accorder les droits… » sur une extension bloquée, pour relancer la demande.

### B2 — La demande de droits n'est pas modale (gravité moyenne)

- La fenêtre principale reste utilisable pendant que la boîte « Atlas — droits de l'extension » est ouverte.
- La boîte peut donc passer derrière la fenêtre et être oubliée. C'est probablement lié à B1.
- Pendant ce temps :
  - la ligne affiche déjà « bloquée : droits non accordés » ;
  - la fiche affiche « À jour ».
- **À faire** :
  - rattacher la boîte à la fenêtre (parent), ou passer par une boîte de l'interface ;
  - afficher « en attente de votre accord ».

### B3 — LSP TypeScript absent sans `typescript` dans le projet (gravité moyenne)

- **Message** : « Could not find a valid TypeScript installation… ».
- Un projet TypeScript sans `node_modules` (nouveau projet, simple fichier) n'a ni survol, ni complétion, ni diagnostics.
- **À faire** : passer à `typescript-language-server` un `tsserver.path` de repli, par exemple le TypeScript global de npm ou un TypeScript téléchargé par Atlas, comme VS Code qui embarque le sien.

### B4 — Onglet d'un fichier supprimé hors d'Atlas laissé ouvert sans indication (faible)

- Après suppression de `renomme.ts` sur le disque, le fichier disparaît de l'explorateur.
- L'onglet reste ouvert, sans mention « supprimé ».

### B5 — Traduction anglaise incomplète (faible)

Textes restés en français en mode English :
- bouton « Exécuter » ;
- panneau Claude : « Nouvelle conversation », « Demander à chaque action », texte d'accueil, champ « Demandez à Claude… », « Arrêté » ;
- barre d'état : « 0 modif. » ;
- aperçus de thèmes : « Atlas clair/sombre », « texte ».

### B6 — Contraste insuffisant avec certains thèmes VS Code (faible)

- Avec « Tokyo Night Storm » (Open VSX), plusieurs éléments sont presque invisibles :
  - le titre « Claude » ;
  - « Powered by Claude » ;
  - le lien « Open settings.json ».
- **À faire** : dans `vsThemeToAtlas`, vérifier le contraste des couleurs dérivées et corriger si le ratio est trop faible.

### B7 — Accord grammatical dans l'extension d'exemple (très faible)

« 1 fichiers Markdown » (dépôt `atlas-extensions`, exemple `hello`).

## Améliorations

### Ergonomie

| # | Amélioration | Priorité |
| --- | --- | --- |
| A1 | Ctrl+H pour rechercher/remplacer (habitude VS Code). Ctrl+H ne fait rien aujourd'hui. | Haute |
| A2 | Échap doit fermer le centre de notifications. Aujourd'hui il reste ouvert et masque les toasts. | Moyenne |
| A3 | Une commande interrompue par la limite de 5 s produit deux notifications (« ralentit Atlas » + « interrompue »). N'en garder qu'une, avec les actions Désactiver / Profil. | Faible |
| A4 | Demander confirmation avant de désinstaller une extension. Aujourd'hui c'est immédiat. | Moyenne |

### Confidentialité

| # | Amélioration | Priorité |
| --- | --- | --- |
| A5 | Les suggestions en ligne (`editor.inlineSuggest`) sont actives par défaut. Elles lancent `claude -p --model haiku` et envoient le code autour du curseur dès la première frappe. Afficher un message d'accord à la première utilisation, ou laisser l'option désactivée par défaut. | Haute |

### Distribution

| # | Amélioration | Priorité |
| --- | --- | --- |
| A6 | Exécutable et MSI non signés Authenticode : alerte SmartScreen. Prévoir un certificat de signature de code (ou Azure Trusted Signing). | Haute |
| A7 | MSI uniquement en `fr-FR`. Ajouter `en-US` (`bundle.windows.wix.language`). | Moyenne |

### Fonctions

| # | Amélioration | Priorité |
| --- | --- | --- |
| A8 | Mises à jour automatiques des extensions (option). | Moyenne |
| A9 | Filtre par catégorie dans la vue Extensions. | Moyenne |
| A10 | Fiche détaillée pour les résultats Open VSX (README, versions). | Faible |
| A11 | Mémoire : WebView2 représente ≈ 540 Mo sur ≈ 590 Mo. Mesurer après fermeture des vues inutilisées, et décharger les grammaires et les vues cachées. | Faible |

## Suivi des corrections (après le test)

| # | État | Ce qui a été fait |
| --- | --- | --- |
| B1 | 🟡 contourné | Une extension bloquée par « droits non accordés » affiche un bouton « Accorder les droits », dans la liste et dans sa fiche. La cause du premier échec n'a pas été reproduite. |
| B2 | ⚪ à confirmer | Le plugin de dialogue rattache la boîte à la fenêtre d'Atlas, qui est donc modale pour un utilisateur. Le pilotage par le port de débogage contourne ce blocage : c'est probablement un artefact du test. |
| B3 | ✅ | TypeScript 7 (compilateur natif, sans `tsserver.js`) : Atlas lance `tsc --lsp --stdio`. Sinon il utilise `typescript-language-server`, comme avant. |
| B4 | ✅ | Un onglet dont le fichier a disparu est barré. Son infobulle indique que Ctrl+S le recrée. |
| B5 | ✅ | Ces textes sont maintenant traduits en anglais : panneau Claude, barre d'état, bouton Exécuter, aperçu des thèmes. |
| B6 | ✅ | Les couleurs dérivées d'un thème VS Code sont choisies opaques et assez contrastées (WCAG 4,5:1 pour le texte, 3:1 pour l'accent). |
| B7 | 🟡 source corrigée | L'accord est corrigé dans `examples/extensions/hello`. Le paquet du catalogue sera republié avec la prochaine version de l'exemple. |
| A1 | ✅ | Ctrl+H ouvre la recherche et place le curseur dans le champ « remplacer ». |
| A2 | ✅ | Échap ferme le centre de notifications (vérifié dans l'interface). |
| A3 | ✅ | Un appel coupé à 5 s ne produit qu'une notification, avec les actions Désactiver et Profil. |
| A4 | ✅ | Une boîte native demande confirmation avant de désinstaller (vérifié : « Annuler » garde l'extension). |
| A5 | ✅ | Les suggestions en ligne demandent l'accord une fois. Aucun code n'est envoyé, et aucun processus lancé, avant cet accord. |
| A6 | ⏳ | Nécessite un certificat de signature de code. |
| A7 | ✅ | Deux MSI sont produits : `fr-FR` et `en-US`. La mise à jour automatique utilise l'installeur NSIS, qui ne change pas. |
| A8 | ✅ | Option « Mettre à jour les extensions automatiquement » (désactivée par défaut). Au démarrage, Atlas installe les nouvelles versions, sauf celles qui demandent de nouveaux droits ou qui lancent des serveurs de langage : elles sont signalées et se mettent à jour depuis leur fiche. Vérifié : Tokyo Night 1.0.0 → 1.1.2. |
| A9 | ✅ | Filtre par catégorie (Thèmes, Langages, Snippets, Claude, Commandes), d'après ce qu'apporte chaque extension. Sans texte, les catégories Thèmes, Langages et Snippets montrent les extensions les plus téléchargées d'Open VSX. |
| A10 | ✅ | Un clic sur n'importe quelle extension ouvre sa fiche (voir ci-dessous). |

### Fiche avant installation

Une extension s'installe désormais **seulement depuis sa fiche**. Les lignes de la liste n'ont plus de bouton « Installer » ; seules les mises à jour d'extensions déjà installées gardent le leur.

- **Catalogue Atlas** : droits, points d'attention, contributions, captures, versions, README.
- **Open VSX** (recherche, recommandations du projet) :
  - éditeur (vérifié ou non), licence, téléchargements, note ;
  - ce qu'Atlas utilisera du paquet, lu dans son `package.json` ;
  - ce qu'Atlas ignore (le code d'une extension VS Code n'est pas exécuté) ;
  - catégories, versions, README.
- **Extension installée** : état, provenance, droits (ceux qui ne sont pas accordés sont signalés), contributions, README du dossier, ainsi que les actions mettre à jour, accorder les droits, activer/désactiver et désinstaller.

Vérifié dans l'interface : recherche « tokyo night », clic, fiche, installation depuis la fiche, puis fiche de l'extension installée.

## Limites du test

- **Mise à jour automatique** 0.4.0 → 0.5.0 non testée. Il aurait fallu installer la 0.4.0 sur la machine. Seul `latest.json` a été vérifié.
- **macOS et Linux** non testés : seuls les artefacts ont été vérifiés.
- **Conversations Claude** non testées : aucune session n'a été lancée volontairement.
  - Les suggestions en ligne se sont toutefois déclenchées pendant la saisie (voir A5).
- **Débogueur** : vue vérifiée, aucune session de débogage lancée.
- **Mise en corbeille** : confirmation vérifiée, suppression effective non exécutée.
