# Backlog Atlas

Ce qui manque pour qu'un développeur puisse passer à Atlas depuis VS Code, PhpStorm ou Cursor.
Le [ROADMAP](ROADMAP.md) liste les lots déjà livrés.

**Priorité**
- **P0** : bloquant au quotidien.
- **P1** : attendu d'un grand IDE.
- **P2** : confort ou cas particulier.

**Taille**
- **S** : moins d'une journée.
- **M** : quelques jours.
- **L** : une semaine ou plus.

**Lots proposés, dans l'ordre**
- **G — Écrire du code** : section 1, P0.
- **H — Fondations UX** : section 3, P0.
- **I — Claude dans l'éditeur** : section 2.
- **J — Navigation et refactorisation** : section 4.
- **K — Git, terminal, tâches, tests** : sections 5 à 7.
- **L — Débogage complet** : section 8.
- **M — Distribution** : section 10.
- À distance : section 11.
- **N — Compte et consommation Claude** : sections 15 et 16, P0 puis P1.
- **O — Interface, finitions** : section 13.
- **P — Outils d'un IDE mature** : section 14.
- **Q — Claude avancé** : section 17.
- **R — Après la 0.1.0** : section 18, petits éléments à fort effet d'abord.
- **S — Agents supervisés** : section 19, dans l'ordre du tableau (worktrees, lot de changements, vérification d'abord).
- **T — Extensions et place de marché** : section 20, phases 0 à 5, à valider avant de commencer.

---

## 1. Suggestions de code pendant la saisie

| Prio | Taille | Élément |
|---|---|---|
| ✅ P0 | M | Complétion qui s'ouvre en tapant, sans raccourci : déclencheurs du serveur (`.`, `->`, `::`), tri par pertinence, documentation à côté de la liste |
| ✅ P0 | M | Snippets LSP (`snippetSupport`) : champs à remplir avec Tab, choix multiples |
| ✅ P0 | S | Aide aux paramètres (signature help) affichée pendant la saisie des arguments, paramètre actif mis en évidence |
| ✅ P0 | M | Imports automatiques : appliquer les `additionalTextEdits` d'une complétion (`use` PHP, `import` TS/Python) |
| ✅ P1 | M | Snippets utilisateur par langage (format JSON compatible VS Code) |
| ✅ P1 | M | Emmet en HTML, Blade, JSX et CSS |
| ✅ P1 | S | Fermeture automatique des balises HTML/Blade/JSX, renommage lié de la balise fermante |
| ✅ P1 | M | Indications en ligne (inlay hints) : types inférés, noms de paramètres |
| ✅ P1 | M | Coloration sémantique (semantic tokens) |
| ✅ P2 | S | Complétion des chemins de fichiers dans les chaînes |

## 2. Claude dans l'éditeur

| Prio | Taille | Élément |
|---|---|---|
| ✅ P0 | L | **Suggestions IA en ligne (texte fantôme)** : la suite proposée par Claude s'affiche en gris pendant la saisie. Tab accepte, Ctrl+→ accepte un mot, Échap refuse. Délai réglable, requête en cours annulée à la frappe suivante, contexte (fichier, début du fichier, onglets ouverts). Processus Claude Code dédié (Haiku par défaut, sans outils ni réglages), préparé à l'ouverture d'un fichier et renouvelé toutes les 12 requêtes. Mesuré : environ 1 à 1,5 s par suggestion, environ 0,00002 $ chacune grâce au cache. Indicateur et interrupteur dans la barre d'état
| ✅ P0 | L | **Modification en ligne (Ctrl+K)** : on sélectionne du code et on écrit une consigne. Claude réécrit les lignes concernées, le diff s'affiche dans l'éditeur, on accepte ou refuse bloc par bloc, ou tout d'un coup (Ctrl+Entrée, Échap). Le modèle est celui des paramètres Claude
| ✅ P1 | M | Mentions dans le panneau : `@fichier`, `@sélection`, `@problèmes`, `@terminal`, `@changements` (diff Git). Liste proposée en tapant `@` (flèches, Entrée, Tab). À l'envoi, le contenu de chaque mention est joint au message ; une mention qui ne donne rien est signalée |
| ✅ P1 | M | Blocs de code de la réponse avec boutons Copier, Insérer au curseur, Appliquer au fichier. Appliquer passe par la revue en diff du Ctrl+K : la sélection, ou le fichier entier s'il n'y en a pas |
| ✅ P1 | M | Historique des conversations du projet : recherche dans la palette, renommage (nom gardé par Atlas), reprise avec les messages réaffichés depuis la transcription |
| ✅ P1 | S | Images dans le panneau : capture collée (PNG, JPEG, GIF, WebP, 5 Mo et 5 images au plus), vignettes avant l'envoi |
| ✅ P1 | S | Message de commit généré par Claude dans la vue Git : diff de l'index (ou de tout ce qui sera validé), même langue et même style que les derniers commits. Le message s'affiche au fil de l'écriture ; un second clic arrête la rédaction |
| ✅ P2 | M | « Expliquer » et « Écrire les tests » au-dessus des fonctions, méthodes et classes (code lens, d'après les symboles du serveur de langage), réglable dans les paramètres |
| ✅ P2 | M | Revue par Claude des changements non commités, avant le commit : bouton dans la vue Git, diff joint au message (`@changements`), sans modifier les fichiers |

## 3. UX et UI

| Prio | Taille | Élément |
|---|---|---|
| ✅ P0 | M | Barre d'activité verticale avec icônes (Fichiers, Recherche, Git, Débogage…) au lieu des onglets texte, qui débordent déjà |
| ✅ P0 | M | Panneaux redimensionnables à la souris (barre latérale, Claude, terminal), tailles mémorisées |
| ✅ P0 | M | Jeu d'icônes cohérent (Lucide, licence ISC), icônes de fichiers par type et par dossier |
| ✅ P0 | S | Notifications (toasts) avec actions, à la place de la bande d'erreur ; historique des notifications |
| ✅ P0 | S | Zoom de l'interface et taille de police de l'éditeur (Ctrl+= / Ctrl+-) |
| ✅ P1 | M | Écran d'accueil : projets récents, ouvrir, cloner, raccourcis utiles |
| ✅ P1 | L | Paramètres dans une interface (recherche, catégories, réinitialisation), pas seulement en JSON ; tous les réglages appliqués en direct |
| ✅ P1 | M | Éditeur de raccourcis clavier |
| ✅ P1 | M | Onglets : glisser-déposer, épingler, aperçu au simple clic (italique), défilement, fermer à droite |
| ✅ P1 | M | Explorateur : glisser-déposer, multi-sélection, dossiers compacts, révéler le fichier actif, filtre, décorations Git et problèmes |
| ✅ P1 | M | Palette : commandes récentes en tête, catégories ; Ctrl+P avec aperçu du fichier ; `:ligne`, `@symbole`, `#symbole du projet` |
| ✅ P1 | S | Éditeur : minimap, défilement collant (sticky scroll), guides d'indentation, couleurs des paires de parenthèses, espaces visibles |
| ✅ P1 | M | Thèmes supplémentaires (contraste élevé, GitHub, Dracula, Nord, Monokai, Solarized), sélecteur avec aperçu en direct |
| ✅ P2 | S | Thèmes d'icônes (couleurs, monochrome, pastilles, aucune) |
| ✅ P1 | M | Accessibilité : tout au clavier, focus visible, rôles ARIA, lecteur d'écran |
| ✅ P1 | S | Barre de titre personnalisée avec menus (Fichier, Édition, Affichage…) |
| ✅ P2 | S | Mode zen et plein écran |
| P2 | M | Interface en anglais (i18n FR/EN) |
| P2 | M | Listes virtualisées (recherche, problèmes, références) pour les gros projets |

## 4. Navigation et refactorisation

| Prio | Taille | Élément |
|---|---|---|
| ✅ P0 | S | Historique de navigation : retour et avance (Alt+← / Alt+→) |
| ✅ P0 | M | Symbole dans tout le projet (Ctrl+T, `workspace/symbol`) |
| ✅ P1 | S | Aller à la définition de type, à l'implémentation |
| ✅ P1 | M | Aperçu de définition et de références dans une fenêtre intégrée à l'éditeur (peek) |
| ✅ P1 | M | Vue Structure (outline) du fichier actif |
| ✅ P1 | M | Hiérarchie d'appels et de types |
| ✅ P1 | M | Refactorisations du serveur exposées : extraire une fonction ou une variable, organiser les imports |
| ✅ P1 | M | Historique local des fichiers (versions enregistrées, restauration), en plus de Git |
| ✅ P2 | S | Signets |

## 5. Git

| Prio | Taille | Élément |
|---|---|---|
| ✅ P0 | M | Conflits de fusion : vue à 3 panneaux, accepter le nôtre, le leur ou les deux |
| ✅ P1 | M | Blame en ligne sur la ligne courante, blame du fichier |
| ✅ P1 | L | Historique et graphe des commits ; diff d'un commit |
| ✅ P1 | M | Indexation partielle bloc par bloc depuis le diff |
| ✅ P1 | S | Stash, tags, création et suppression de branches, rebase simple |
| ✅ P2 | L | Pull requests GitHub : liste, revue, commentaires |

## 6. Terminal et tâches

| Prio | Taille | Élément |
|---|---|---|
| ✅ P0 | M | Plusieurs terminaux en onglets, découpage, renommage |
| ✅ P1 | S | Liens cliquables (`fichier:ligne` ouvre l'éditeur, URL), recherche dans le terminal |
| ✅ P1 | M | Profils de shell (PowerShell, Git Bash, WSL, cmd) |
| ✅ P1 | L | Tâches : scripts npm/composer/cargo/artisan détectés, `tasks.json`, erreurs remontées dans Problèmes |
| ✅ P2 | M | Commandes `docker compose` (projets Laravel et Odoo en Docker) |

## 7. Tests

| Prio | Taille | Élément |
|---|---|---|
| ✅ P1 | L | Explorateur de tests : pytest, PHPUnit/Pest, vitest/jest, cargo test |
| ✅ P1 | M | Lancer ou déboguer un test depuis la marge, résultats dans l'éditeur (débogage : pytest seulement, à étendre avec la section 8) |
| ✅ P2 | M | Couverture de code affichée dans la marge (LCOV, Clover ; pas cargo) |

## 8. Débogage (suite)

| Prio | Taille | Élément |
|---|---|---|
| ✅ P0 | M | Configurations de lancement (`launch.json`) : arguments, variables d'environnement, module, attacher (Python ; les autres langages suivront leurs adaptateurs) |
| ✅ P0 | M | PHP via Xdebug (Laravel, y compris en Docker avec correspondance des chemins) |
| ✅ P1 | M | Node/TypeScript (js-debug) et Rust (CodeLLDB) |
| ✅ P1 | M | Points d'arrêt conditionnels, logpoints, arrêt sur exception |
| ✅ P1 | M | Expressions surveillées (watch), valeur au survol, modification d'une variable |
| ✅ P1 | S | Barre de débogage flottante au-dessus de l'éditeur, barre d'état colorée pendant le débogage |
| P2 | M | Odoo : configuration prête à l'emploi (`odoo-bin` avec debugpy) |

## 9. Langages et formatage

| Prio | Taille | Élément |
|---|---|---|
| ✅ P0 | S | Installation guidée des serveurs de langage manquants (bouton dans la barre d'état) |
| P1 | M | Formateurs externes : Prettier, php-cs-fixer/Pint, Black/Ruff, rustfmt |
| ✅ P1 | S | `.editorconfig` |
| P1 | M | Encodages (UTF-16, Latin-1) : détection, réouverture et enregistrement dans un autre encodage |
| P1 | M | Gros fichiers (plus de 10 Mo) : ouverture dégradée, sans coloration |
| ✅ P2 | S | Comparer deux fichiers quelconques, ou avec le presse-papiers |

## 10. Plateforme et distribution

| Prio | Taille | Élément |
|---|---|---|
| ✅ P0 | M | CI GitHub Actions : build Windows, macOS et Linux, publication dans `ibrahim-stitou/atlas-releases` |
| ✅ P0 | M | Mises à jour automatiques (tauri-plugin-updater) : clé de signature, `latest.json`, invite « redémarrer pour mettre à jour » |
| P1 | M | Signature de code Windows et macOS (certificats à acheter) |
| P1 | M | Restauration après plantage, fichiers non enregistrés conservés (hot exit) |
| P1 | L | Extensions déclaratives (thèmes, grammaires, snippets, LSP), puis hôte WASM : détaillé en section 20 |
| P2 | M | Plusieurs dossiers dans un même espace de travail (multi-root) ; confiance de l'espace de travail |

## 11. À distance

| Prio | Taille | Élément |
|---|---|---|
| P1 | L | Développement dans un conteneur Docker (fichiers, terminal, LSP et Claude dans le conteneur) |
| P1 | L | WSL |
| P2 | L | SSH |

## 12. Qualité

| Prio | Taille | Élément |
|---|---|---|
| ✅ P0 | M | Tests de bout en bout de l'interface : pilote CDP + Playwright (celui utilisé pour tester les lots D à F), lancés en CI |
| ✅ P1 | S | Mesures de performance suivies : démarrage, RAM au repos, ouverture d'un gros projet |
| ✅ P1 | S | Journal de diagnostic local (serveurs de langage, Claude, débogueur) consultable depuis l'interface |

## 13. Interface (finitions)

| Prio | Taille | Élément |
|---|---|---|
| ✅ P1 | S | Langue de l'interface dans les paramètres (français, anglais), appliquée sans redémarrage : réglages, palette, barre d'activité, vue Tests |
| P1 | L | Traduction anglaise du reste de l'interface (explorateur, Git, débogage, panneau Claude, messages et notifications) ; autres langues |
| ✅ P0 | M | Panneau du bas à onglets : Terminal, Problèmes, Sortie (journaux des serveurs de langage), Console de débogage ; Ctrl+J garde le dernier onglet ouvert |
| ✅ P2 | S | Onglet Ports du panneau du bas : ports ouverts par les processus du dossier, ouverture dans le navigateur |
| ✅ P0 | M | Vue Problèmes dédiée : arbre par fichier, filtres (erreurs, avertissements, texte, fichier actif), source (serveur de langage ou tâche), « Corriger avec Claude » sur chaque ligne |
| P1 | M | Grille d'éditeurs : plusieurs groupes avec leurs propres onglets, glisser un onglet sur un bord pour scinder, Ctrl+1/2/3 pour passer d'un groupe à l'autre |
| P1 | M | Disposition libre : déplacer une vue (Plan, Git, Recherche…) entre la barre latérale, la barre secondaire et le panneau du bas ; réinitialiser la disposition |
| ✅ P1 | S | Indicateur de progression global (indexation des serveurs de langage, tâches, Git distant) dans la barre d'état, avec le détail au survol |
| ✅ P1 | S | Barre d'état personnalisable : masquer ou réordonner les éléments, chaque élément cliquable |
| P1 | M | Paramètres par projet (`.atlas/settings.json`) au-dessus des paramètres utilisateur, avec un onglet « Projet » dans l'écran Paramètres |
| ✅ P1 | S | Changer de projet vite (Ctrl+R) : projets récents avec branche Git (l'ouverture dans une nouvelle fenêtre attend « Plusieurs fenêtres ») |
| P1 | M | Import depuis VS Code et PhpStorm : thèmes de couleur, raccourcis (jeux de touches prêts à l'emploi), paramètres courants |
| ✅ P1 | S | Aide intégrée : fiche des raccourcis (Ctrl+K Ctrl+S en lecture), visite guidée au premier lancement, notes de version après une mise à jour |
| P2 | M | Plusieurs fenêtres : détacher un onglet ou le panneau Claude dans sa propre fenêtre |
| ✅ P2 | S | Densité réglable (compacte, normale), hauteur de ligne et ligatures de l'éditeur |
| ✅ P2 | S | Notifications : « Ne plus afficher », mode Ne pas déranger, regroupement des messages répétés |

## 14. Outils d'un IDE mature

| Prio | Taille | Élément |
|---|---|---|
| P1 | L | Client de base de données : connexions MySQL, PostgreSQL et SQLite (lues depuis `.env` Laravel ou `odoo.conf`), arbre des tables, éditeur SQL avec complétion, résultats en tableau modifiable |
| P1 | M | Client HTTP : fichiers `.http` (requêtes, variables, environnements), réponse formatée à côté, historique |
| P1 | M | Laravel : liste des routes (`route:list`), commandes artisan dans la palette, aller du nom de route ou de vue au fichier, support Blade |
| P1 | M | Odoo : aller du XML au modèle Python et inversement, manifeste et dépendances des modules, mise à jour d'un module (`-u`) en une commande |
| P1 | M | Visionneuses : images, SVG, PDF, CSV en tableau triable, JSON en arbre repliable |
| ✅ P1 | S | Liste des TODO, FIXME et HACK du projet, cliquables |
| P1 | M | Dépendances : paquets npm et composer obsolètes ou vulnérables (`outdated`, `audit`), mise à jour depuis la liste |
| ✅ P1 | S | Correcteur orthographique des commentaires et des chaînes (français et anglais), dictionnaire du projet |
| P2 | M | Aperçu web intégré : `localhost` du serveur de dev dans un onglet, rechargé à l'enregistrement |
| P2 | M | Vue Ports : ports ouverts par les tâches et les conteneurs, ouverture dans le navigateur |
| P2 | M | Éditeur de snippets utilisateur, par langage, avec aperçu |
| P2 | L | Édition à plusieurs en direct (partage de session) |

## 15. Claude : authentification

| Prio | Taille | Élément |
|---|---|---|
| ✅ P0 | S | Détecter l'état de connexion de Claude Code au démarrage (non installé, non connecté, connecté) et afficher la méthode utilisée (`apiKeySource` du message d'initialisation) |
| ✅ P0 | M | Écran de connexion dans le panneau Claude quand rien n'est configuré, avec le choix de la méthode et un bouton « Tester la connexion » |
| ✅ P0 | M | Compte Claude (Pro, Max, Team, Enterprise) : connexion OAuth de Claude Code lancée depuis Atlas, navigateur ouvert, retour automatique une fois connecté |
| ✅ P0 | M | Clé API de la Console Anthropic : saisie masquée, rangée dans le coffre du système (Gestionnaire d'identifiants Windows, Trousseau macOS, Secret Service), jamais dans `settings.json` ni dans les journaux ; passée au processus Claude en variable d'environnement |
| ✅ P1 | S | Jeton longue durée (`claude setup-token`) pour les machines sans navigateur |
| ✅ P1 | M | Fournisseurs cloud : Amazon Bedrock, Google Vertex AI, Microsoft Foundry (région, projet, identifiants), avec les variables d'environnement de Claude Code |
| ✅ P1 | S | Compte affiché dans le panneau et la barre d'état (méthode, organisation, abonnement) ; déconnexion et changement de compte |
| P2 | M | Méthode de connexion par projet (ex. clé API d'un client pour un projet, abonnement personnel ailleurs) |

## 16. Claude : consommation et session

| Prio | Taille | Élément |
|---|---|---|
| ✅ P0 | S | Vérifier ce que Claude Code expose : `usage` et `modelUsage` du message `result`, événements de limite d'usage en stream-json, sortie de `/usage`, `/cost` et `/context`. Le reste de la section en dépend |
| ✅ P0 | M | Tokens consommés par la session : entrée, sortie, cache lu et écrit, par modèle, et coût en dollars ; mis à jour à chaque tour |
| ✅ P0 | M | Jauge de contexte : tokens utilisés sur la fenêtre du modèle (200 k ou 1 M), seuil de compaction automatique, alerte à 80 % |
| ✅ P0 | M | Tokens restants : pour un abonnement, quota de la fenêtre de 5 h et de la semaine (pourcentage, heure de réinitialisation) ; pour une clé API, budget fixé par l'utilisateur moins la dépense suivie par Atlas |
| ✅ P0 | S | Réinitialiser la session : arrêter le processus, vider le contexte et les autorisations accordées pour la session, repartir sur une nouvelle session ; confirmation si un tour est en cours |
| ✅ P1 | M | Fiche « Session » : identifiant (copiable), modèle, mode d'autorisation, dossier, version de Claude Code, outils et serveurs MCP actifs, nombre de tours, durée totale et temps d'API, lien vers la transcription |
| ✅ P1 | S | Compacter la conversation (`/compact`, consigne facultative) depuis le panneau et depuis la jauge de contexte |
| ✅ P1 | S | Redémarrer Claude Code quand il ne répond plus, en reprenant la même session |
| ✅ P1 | M | Historique de consommation local : par jour, par projet et par modèle, avec un graphique et un export CSV |
| ✅ P1 | S | Alertes : quota presque atteint, budget dépassé, contexte presque plein ; seuils réglables |
| P2 | M | Organisations : dépense réelle via l'Admin API Anthropic (clé d'administration à part) |

## 17. Claude avancé

| Prio | Taille | Élément |
|---|---|---|
| ✅ P1 | S | Sélecteur de modèle et d'effort de réflexion dans le panneau, pour la conversation en cours |
| P1 | M | Retour en arrière (checkpoints) : revenir à un message précédent, avec ou sans annuler les modifications de fichiers faites depuis |
| P1 | M | Plusieurs conversations ouvertes en onglets dans le panneau, chacune avec son processus |
| ✅ P1 | S | Liste des tâches de Claude (TodoWrite, TaskCreate / TaskUpdate) affichée et suivie pendant le tour |
| ✅ P1 | M | Serveurs MCP : liste, ajout, activation par projet, état de connexion (fiche « MCP » ; les serveurs d’un `.mcp.json` encore jamais vus sont soumis à approbation au lancement) |
| ✅ P1 | S | Commandes `/` et skills du projet proposés à la saisie dans le panneau |
| ✅ P1 | S | Édition de `CLAUDE.md` et de la mémoire du projet depuis le panneau |
| P2 | M | Sous-agents visibles : arbre des agents lancés, leur sortie repliable |

## 18. Après la 0.1.0

Observations faites en publiant et en testant la 0.1.0, et manques relevés à l'usage quotidien.

| Prio | Taille | Élément |
|---|---|---|
| ✅ P1 | S | Titre de la fenêtre : fichier actif, projet et indicateur « modifié » (barre des tâches, Alt+Tab) |
| ✅ P1 | S | Ctrl+Tab : passer d'un onglet à l'autre dans l'ordre d'utilisation, liste affichée tant que Ctrl est maintenu |
| ✅ P1 | S | Transformations de texte : trier les lignes, supprimer les doublons, majuscules, minuscules, casse de titre, joindre les lignes |
| ✅ P1 | S | Ctrl+P sans saisie : fichiers ouverts récemment en tête |
| ✅ P1 | S | Position du curseur et du défilement retrouvée par fichier à la réouverture (session, onglet rouvert) |
| ✅ P1 | S | « Atlas : signaler un problème » : ticket GitHub prérempli sur le dépôt public (version, système ; pas d'extrait du journal, qui contient des chemins), rien n'est envoyé sans validation |
| ✅ P1 | S | Historique local des fichiers déplacé hors du dossier d'installation (`%LOCALAPPDATA%\Atlas` est aussi celui de l'installeur NSIS), avec migration automatique |
| P1 | M | Tests de bout en bout : scénarios d'édition, de recherche, de Git et du panneau Claude (avec un faux `claude`), puis macOS et Linux via WebDriver |
| ✅ P2 | S | Canal de mises à jour « préversions » dans les paramètres |
| ✅ P2 | S | Fichier en lecture seule : verrou dans la barre d'état, bascule, avertissement avant de modifier un fichier protégé |
| ✅ P2 | S | Copier pour partager : sélection en Markdown (chemin, numéros de ligne, bloc de code du bon langage) |
| ✅ P2 | M | Statistiques du projet : lignes par langage, plus gros fichiers, fichiers les plus modifiés (Git) |

## 19. Agents supervisés

Positionnement : l'IDE où l'on lance, encadre, vérifie et valide le travail de plusieurs agents Claude Code.
Promesse : « lancez plusieurs tâches, ne relisez que du code qui passe déjà les vérifications, n'appliquez que ce que vous avez approuvé ».

| Prio | Taille | Élément |
|---|---|---|
| P1 | L | **Agents en parallèle isolés** : chaque tâche a son processus Claude Code dans son propre worktree Git (branche `atlas/tache-…`), la copie de travail n'est jamais touchée ; file d'attente avec un nombre maximum d'agents simultanés (limites d'usage de l'abonnement) ; place disque (store pnpm, liens), ports des serveurs de dev séparés |
| P1 | M | **Tableau des tâches** : état de chaque agent (en cours, attend un accord, vérification, prêt à relire, échec), coût, durée, fichiers touchés ; ouvrir la conversation, arrêter, relancer |
| P1 | L | **Lot de changements à valider avant application** : diff fichier par fichier comme une pull request locale, explication de Claude par morceau, accepter ou rejeter chaque morceau, commentaire sur une ligne renvoyé à l'agent, « Appliquer » reporte les morceaux acceptés dans la copie de travail ; conflits via l'éditeur de fusion |
| P1 | M | **Vérification automatique avant relecture** : `.atlas/checks.json` (typecheck, tests, lint, build) lancé dans le worktree quand l'agent a fini ; échec renvoyé à l'agent (3 essais au plus) ; badge « Vérifié » sur le lot |
| P1 | M | **Lancer plusieurs tâches d'un coup** : depuis une sélection de problèmes, TODO ou tests en échec (un agent par élément ou par groupe) ; depuis une issue GitHub (PR en brouillon à la fin) |
| P2 | M | Déclencheurs : CI en échec (logs récupérés, correctif proposé), test qui casse, tâche planifiée (dépendances la nuit) |
| P2 | S | Modèles de tâches partagés par l'équipe dans `.atlas/recipes/` |
| P1 | M | **Le plan d'abord** : plan de Claude (mode plan) présenté en étapes modifiables (réordonner, supprimer, préciser), exécution seulement après approbation, progression liée à la liste de tâches |
| P1 | M | Politique d'autorisations par projet, lisible et partagée (lecture libre, écriture dans certains dossiers, `git push` / publication / réseau sur demande, secrets interdits), appliquée par les permissions et les hooks de Claude Code |
| P1 | M | Journal d'audit de chaque action des agents (commande, fichier lu ou écrit), consultable et exportable |
| P2 | S | Budget par tâche (montant ou durée) et choix du modèle selon la tâche (rapide pour les petites corrections, le plus puissant pour planifier) |
| P2 | M | Chronologie des outils appelés par un agent, avec l'arbre des sous-agents (voir section 17) |

## 20. Extensions et place de marché

À analyser avant tout développement. Objectif : un IDE aussi complet et extensible que VS Code ou JetBrains, sans perdre ce qui distingue Atlas : la légèreté (cœur Rust, ~4 Mo), Claude au cœur de l'éditeur, et la sécurité.

**Principes**
- **Léger par défaut** : une extension ne coûte rien tant qu'elle ne sert pas (activation à la demande, sur un langage, une commande, un fichier du projet).
- **Isolée** : une extension ne peut ni bloquer l'interface ni faire planter l'IDE ; ses droits sont déclarés et visibles, comme sur un téléphone.
- **Pensée pour Claude** : une extension peut apporter des outils, du contexte et des agents à Claude, ce qu'aucun autre IDE ne propose de façon native.
- **Réutiliser l'existant** : LSP, DAP, grammaires TextMate et thèmes VS Code, serveurs MCP, plutôt que réinventer.

### 20.1 Phase 0 : fondations internes (avant toute API publique)

| Prio | Taille | Élément |
|---|---|---|
| P1 | M | **Registre de contributions interne** : commandes, menus, raccourcis, vues, langages, tâches, tests et serveurs de langage déclarés par des descripteurs, et non plus codés en dur ; Java, PHP, Python deviennent les premiers « modules intégrés » sur ce modèle |
| P1 | M | Catalogue des serveurs de langage et débogueurs décrit par des fichiers de données (téléchargement, version, somme de contrôle, commande de lancement), modifiable sans recompiler |
| P1 | S | Points d'extension documentés dans `docs/ARCHITECTURE.md` (liste, cycle de vie, règles de compatibilité) |
| P2 | S | Mesures de démarrage et de mémoire par module, pour garder la promesse de légèreté |

### 20.2 Phase 1 : extensions déclaratives (sans code)

| Prio | Taille | Élément |
|---|---|---|
| ✅ P1 | M | Format de paquet `.atlasx` (zip) avec `atlas-extension.json` : nom, éditeur, version, compatibilité `engines.atlas`, contributions (voir [EXTENSIONS.md](EXTENSIONS.md)) |
| ✅ P1 | M | Contributions sans code, premier lot : thèmes de couleurs, snippets, langages (extensions de fichier avec la coloration d'un langage intégré), serveurs de langage (autorisés à l'installation) |
| P1 | M | Contributions sans code, suite : icônes de police des thèmes d'icônes, grammaires Lezer, débogueurs (DAP), modèles de tâches et de projets (comme l'assistant Spring) ; droits demandés dans le manifeste |
| ✅ P1 | M | **Import des extensions VS Code déclaratives**, premier lot : thèmes (couleurs et portées TextMate converties, `include` suivi) et snippets d'un `.vsix` ; le reste est signalé à l'installation |
| ✅ P1 | M | Import `.vsix`, suite : grammaires TextMate JSON, injections comprises, moteur chargé à la demande et sans WebAssembly |
| ✅ P1 | S | Doubles extensions (`.blade.php`), configuration de langage (commentaires, paires), grammaires de base incluses par les extensions (HTML, CSS, JS…) |
| ✅ P1 | S | Thèmes d'icônes de fichiers VS Code (images SVG, dossiers, variante claire), lus à la demande |
| ✅ P1 | S | Gestionnaire d'extensions (palette) : installer depuis un fichier, activer, désactiver, désinstaller |
| ✅ P1 | S | Vue Extensions dans la barre latérale (`Ctrl+Shift+X`) : installées, filtre, activer, désactiver, désinstaller, choix des thèmes avec aperçu |
| ✅ P1 | S | Extensions recommandées par le projet (`.atlas/extensions.json`, `.vscode/extensions.json`), installables en un clic depuis Open VSX |
| ✅ P2 | S | Extensions activées ou désactivées par projet (choix personnel par dossier, prioritaire sur le choix global) |
| ✅ P2 | S | Paramètres apportés par une extension (`contributes.configuration`), dans l'écran Paramètres et transmis à ses serveurs de langage |

### 20.3 Phase 2 : extensions avec code (hôte isolé)

| Prio | Taille | Élément |
|---|---|---|
| ✅ P1 | S | **Étude du moteur** : Wasmtime, wasmi et Web Worker mesurés (taille, démarrage, isolation), architecture, API et découpage dans [EXTENSIONS-HOST.md](EXTENSIONS-HOST.md) ; retenu : Wasmtime dans un processus séparé, Rust d'abord, pas d'hôte Node |
| ✅ P1 | M | **Lot 1** : `atlas-ext-host` (composants WebAssembly, 64 Mo et 5 s par appel, isolé d'Atlas), API `window`, manifeste `main` et `contributes.commands` dans la palette, extension d'exemple en Rust |
| ✅ P1 | M | **Lot 2** : hôte téléchargé à la demande et vérifié par signature, désactivation après 3 arrêts de suite, `activationEvents`, `permissions` accordés avant le premier chargement, déchargement après 10 minutes d'inactivité |
| ✅ P1 | M | **Lot 3 (API)** : `editor` (fichier affiché, sélection), `workspace` (lecture, écriture dans le projet), `settings`, analyse des fichiers (`contributes.diagnostics`) vers la vue Problèmes ; droits vérifiés par l'hôte. TypeScript au lot 3b |
| ✅ P1 | S | **Lot 3b** : extensions en TypeScript (ComponentizeJS, types de l'API par `jco guest-types`), exemple `hello-ts`, cache des composants compilés (mémoire et disque) |
| ✅ P1 | M | **Lot 4** : API `net` (HTTPS vers les domaines accordés), `process` (programme accordé, sans shell), `secrets` (coffre du système, par extension) ; temps d'API hors des 5 s d'un appel ; journal des accès dans la palette |
| ✅ P1 | L | **Hôte WebAssembly** (Wasmtime, composants WASI) : extensions écrites en Rust et en TypeScript (ComponentizeJS) ; Go et Python possibles par les composants, non essayés ; mémoire et temps CPU limités, plantage sans effet sur l'IDE (lots 1 à 4b) |
| ✅ P1 | L | **API Atlas versionnée** (WIT `atlas:api@0.1.1`, lot 5) : commandes, éditeur (document actif, sélection, modifications, décorations, ouverture), fournisseurs de langage (complétion, survol, actions de code, mise en forme), espace de travail (fichiers en lecture, écriture et recherche selon les droits), terminal et tâches (droit `terminal`), questions, choix et barre d'état, diagnostics, arbres et panneaux web isolés (iframe sandbox, sans réseau) ; une extension 0.1.0 marche sans changement |
| ✅ P1 | M | **Droits déclarés et accordés** : système de fichiers (projet, lecture seule), réseau (domaines listés), processus, secrets ; demande à l'installation, révocable, journal des accès (demande et accord au lot 2, application aux API aux lots 3 et 4, journal au lot 4) |
| ✅ P1 | M | Activation paresseuse (`onLanguage`, `onCommand`, `workspaceContains`) et arrêt des extensions inactives (lot 2) |
| ✅ P2 | M | **Lot 4b** : profileur d'extensions (temps de chargement, mémoire réservée, temps de code et d'API, appels les plus lents, arrêts) dans la palette ; appel lent signalé avec désactivation proposée |
| P2 | L | Étude : hôte Node optionnel pour exécuter une partie des extensions VS Code (API `vscode` partielle), à comparer au coût en légèreté et en sécurité |

### 20.4 Phase 3 : extensions pour Claude (spécificité Atlas)

| Prio | Taille | Élément |
|---|---|---|
| ✅ P1 | M | Une extension peut fournir des **serveurs MCP**, des **compétences (skills)**, des **sous-agents** et des **commandes slash** pour Claude Code, installés et retirés avec elle (lot 1 : plugin Claude Code du paquet, `contributes.claude`, contenu montré avant l'accord, passé à chaque conversation par `--plugin-dir`, exemple `revue`) |
| ✅ P1 | M | **Fournisseurs de contexte** : nouvelles mentions `@` (ex. `@jira`, `@db-schema`, `@logs`) alimentées par une extension (lot 2 : `contributes.contextProviders`, `@nom` ou `@nom:argument`, commande du composant, exemple `@marqueurs`) |
| ✅ P1 | M | **Vérifications d'agents** : une extension ajoute des contrôles au lot de changements (section 19), ex. règles d'architecture, sécurité, licences (lot 3 : `contributes.agentChecks` sur le lot « Modifié par Claude » du panneau, en fin de réponse ou sur « Vérifier », constats cliquables, demande de correction préparée ; à brancher sur le lot de la section 19 quand il existera) |
| ✅ P2 | M | Actions Claude au-dessus du code (*Expliquer*, *Écrire les tests*) personnalisables par extension, par langage ou par framework (`contributes.claudeActions`, déclaratives : ajout ou remplacement par langage et par fichiers à la racine ; message préparé, relu avant envoi) |
| ✅ P2 | S | Droits spécifiques aux outils Claude apportés par une extension (ce que l'agent peut appeler sans demander) (`contributes.claude.allowedTools` : un droit `claude-tool:…` par outil MCP du plugin, montré à l'installation et révocable) |

### 20.5 Phase 4 : place de marché

| Prio | Taille | Élément |
|---|---|---|
| ✅ P1 | M | **Index Git d'abord** : dépôt public `atlas-extensions` (un fichier JSON par extension : source, versions, sommes SHA-256), contributions par pull request et vérification automatique en CI ; aucun serveur à héberger. *Fait : catalogue et mises à jour dans la vue Extensions, paquet vérifié (SHA-256, identifiant, version) à l'installation* |
| P1 | M | Vue Extensions dans l'IDE : recherche, catégories, fiche (README, captures, droits demandés, versions, compatibilité), installation en un clic, mises à jour automatiques signées. *Fait : catalogue filtré, fiche complète, installation et mises à jour signées en un clic ; reste : filtre par catégorie, mises à jour automatiques* |
| P1 | M | **Open VSX** (registre ouvert d'Eclipse) comme source des thèmes, grammaires et snippets VS Code compatibles. *Fait : recherche dans la vue Extensions, installation et mises à jour en un clic (provenance retenue) ; reste : fiche détaillée des résultats Open VSX* |
| ✅ P1 | M | Signature des paquets (clé de l'éditeur) et vérification à l'installation ; liste de blocage des extensions malveillantes, retirées à distance (minisign, clé retenue à la première installation, `blocklist.json` appliquée même hors ligne) |
| P2 | L | Service de place de marché hébergé : comptes éditeurs, statistiques de téléchargement, notes et avis, éditeurs vérifiés |
| ✅ P2 | M | Analyse automatique des paquets publiés (droits excessifs, binaires inattendus, dépendances connues comme vulnérables) |
| ✅ P2 | S | Partage des modules MCP et des compétences de la communauté Claude Code dans la même vue |

### 20.6 Phase 5 : écosystème

| Prio | Taille | Élément |
|---|---|---|
| P1 | M | Kit de développement : `create-atlas-extension` (modèles Rust et TypeScript), documentation, exemples, mode « développement d'extension » avec rechargement à chaud et journal |
| P2 | M | Tests d'extension (harnais qui lance l'API Atlas simulée) et CI type pour les éditeurs |
| P2 | M | Profils partageables (extensions + paramètres + thème) : « Atlas Java », « Atlas Laravel », « Atlas Data » |
| P2 | S | Paramètres d'entreprise : liste d'extensions autorisées, registre privé interne |

### 20.7 Comparaison et choix à valider

| | VS Code | JetBrains | Zed | **Atlas (proposé)** |
|---|---|---|---|---|
| Langage des extensions | JS/TS (Node) | Java/Kotlin (JVM) | Rust → WASM | WASM (Rust, TS…) + déclaratif |
| Isolation | processus séparé, accès complet | aucun (même JVM) | WASM, droits limités | WASM, droits déclarés et révocables |
| Place de marché | Microsoft (fermée) + Open VSX | JetBrains Marketplace | index Git | index Git, puis service hébergé ; Open VSX pour les thèmes et grammaires |
| Intégration IA | par extension | AI Assistant propriétaire | assistant intégré | Claude natif, extensible (MCP, skills, agents, contrôles) |

**Questions ouvertes**
- Faut-il viser une compatibilité partielle avec l'API `vscode` (énorme catalogue, mais Node embarqué et surface de sécurité) ou rester en WASM pur ?
- Index Git seul au départ, ou service hébergé dès la phase 4 (coût, modération) ?
- Modèle économique : extensions payantes autorisées ou non ?
- Gouvernance : qui valide les extensions de l'index, et sous quels délais ?
