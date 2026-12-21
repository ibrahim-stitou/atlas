// Description de chaque réglage pour l'écran Paramètres : catégorie, libellé, aide, contrôle.
import { DEFAULTS, type Settings } from "./settings";
import { ICON_THEMES, THEMES } from "./themes";
import { t } from "./i18n";
import type { ExtensionSetting } from "./extensionsLogic";

export type SettingKey = keyof Settings;

export type SettingControl =
  | { type: "boolean" }
  | { type: "number"; min: number; max: number; step?: number | "any"; unit?: string }
  | { type: "enum"; options: { value: string | number; label: string }[] }
  | { type: "string"; placeholder?: string }
  /** Valeur structurée : modifiée dans settings.json. */
  | { type: "json" };

export interface SettingSpec {
  key: SettingKey;
  category: CategoryId;
  label: string;
  description: string;
  control: SettingControl;
}

export const CATEGORIES = [
  { id: "appearance", label: "Apparence" },
  { id: "editor", label: "Éditeur" },
  { id: "files", label: "Fichiers" },
  { id: "terminal", label: "Terminal" },
  { id: "git", label: "Git" },
  { id: "languages", label: "Langages" },
  { id: "claude", label: "Claude" },
  { id: "extensions", label: "Extensions" },
  { id: "window", label: "Fenêtre" },
] as const;

export type CategoryId = (typeof CATEGORIES)[number]["id"];

const bool = { type: "boolean" } as const;
const darkThemes = THEMES.filter((t) => t.dark).map((t) => ({ value: t.id, label: t.name }));
const lightThemes = THEMES.filter((t) => !t.dark).map((t) => ({ value: t.id, label: t.name }));

export const SCHEMA: SettingSpec[] = [
  // Apparence
  {
    key: "workbench.language",
    category: "appearance",
    label: "Langue de l'interface",
    description: "Langue des menus, des réglages et des messages. Les textes pas encore traduits restent en français.",
    control: { type: "enum", options: [{ value: "fr", label: "Français" }, { value: "en", label: "English" }] },
  },
  {
    key: "workbench.density",
    category: "appearance",
    label: "Densité",
    description: "Compacte : lignes de l'explorateur, onglets, barre d'activité et barre d'état plus serrés.",
    control: { type: "enum", options: [{ value: "normal", label: "Normale" }, { value: "compact", label: "Compacte" }] },
  },
  {
    key: "workbench.statusBar.hidden",
    category: "appearance",
    label: "Éléments masqués de la barre d'état",
    description: "Clic droit sur la barre d'état pour afficher ou masquer chaque élément.",
    control: { type: "json" },
  },
  {
    key: "workbench.colorTheme",
    category: "appearance",
    label: "Thème de couleur",
    description: "Couleurs de l'interface, de l'éditeur et du terminal. « Système » suit le mode clair ou sombre de Windows.",
    control: { type: "enum", options: [{ value: "system", label: "Système" }, ...THEMES.map((t) => ({ value: t.id, label: t.name }))] },
  },
  {
    key: "workbench.preferredDarkTheme",
    category: "appearance",
    label: "Thème sombre préféré",
    description: "Utilisé par le thème « Système » quand Windows est en mode sombre.",
    control: { type: "enum", options: darkThemes },
  },
  {
    key: "workbench.preferredLightTheme",
    category: "appearance",
    label: "Thème clair préféré",
    description: "Utilisé par le thème « Système » quand Windows est en mode clair.",
    control: { type: "enum", options: lightThemes },
  },
  {
    key: "workbench.iconTheme",
    category: "appearance",
    label: "Thème d'icônes",
    description: "Icônes des fichiers et dossiers dans l'explorateur et les onglets.",
    control: { type: "enum", options: ICON_THEMES.map((t) => ({ value: t.id, label: t.name })) },
  },
  // Éditeur
  {
    key: "editor.fontSize",
    category: "editor",
    label: "Taille du texte",
    description: "Taille de la police de l'éditeur. Ctrl+molette la change aussi.",
    control: { type: "number", min: 8, max: 40, unit: "px" },
  },
  {
    key: "editor.fontFamily",
    category: "editor",
    label: "Police",
    description: "Une ou plusieurs polices séparées par des virgules. Vide : Cascadia Code, JetBrains Mono ou Consolas.",
    control: { type: "string", placeholder: "Cascadia Code, Consolas" },
  },
  {
    key: "editor.lineHeight",
    category: "editor",
    label: "Hauteur de ligne",
    description: "Multiple de la taille du texte (1 à 3).",
    control: { type: "number", min: 1, max: 3, step: 0.1 },
  },
  {
    key: "editor.fontLigatures",
    category: "editor",
    label: "Ligatures",
    description: "Combine certains symboles (=>, !==, <=…) si la police le permet (Fira Code, Cascadia Code, JetBrains Mono…).",
    control: bool,
  },
  {
    key: "editor.tabSize",
    category: "editor",
    label: "Taille de tabulation",
    description: "Nombre d'espaces d'un niveau d'indentation.",
    control: { type: "enum", options: [2, 4, 8].map((n) => ({ value: n, label: `${n} espaces` })) },
  },
  { key: "editor.wordWrap", category: "editor", label: "Retour à la ligne", description: "Coupe les lignes trop longues à la largeur de l'éditeur.", control: bool },
  { key: "editor.lineNumbers", category: "editor", label: "Numéros de ligne", description: "Affiche les numéros dans la marge.", control: bool },
  { key: "editor.folding", category: "editor", label: "Repli du code", description: "Flèches de repli des blocs dans la marge.", control: bool },
  { key: "editor.highlightActiveLine", category: "editor", label: "Surligner la ligne courante", description: "Fond distinct sous la ligne du curseur.", control: bool },
  { key: "editor.renderWhitespace", category: "editor", label: "Afficher les espaces", description: "Rend visibles espaces et tabulations.", control: bool },
  { key: "editor.guides.indentation", category: "editor", label: "Guides d'indentation", description: "Traits verticaux à chaque niveau d'indentation.", control: bool },
  { key: "editor.bracketPairColorization", category: "editor", label: "Couleurs des paires de parenthèses", description: "Colore parenthèses, crochets et accolades selon leur profondeur.", control: bool },
  { key: "editor.stickyScroll", category: "editor", label: "Défilement collant", description: "Garde en haut de l'éditeur les en-têtes des blocs englobants (classe, fonction…). Un clic y ramène.", control: bool },
  { key: "editor.minimap", category: "editor", label: "Minimap", description: "Vue d'ensemble du fichier à droite de l'éditeur ; clic ou glisser pour s'y déplacer.", control: bool },
  {
    key: "editor.spellCheck",
    category: "editor",
    label: "Correcteur orthographique",
    description: "Souligne les fautes des commentaires, des chaînes en forme de phrase, du Markdown et du texte brut. Mots propres au projet : .atlas/dictionary.txt (et cspell.json).",
    control: bool,
  },
  {
    key: "editor.spellCheckLanguages",
    category: "editor",
    label: "Langues du correcteur",
    description: "Un mot est accepté s'il existe dans l'une des langues choisies.",
    control: { type: "enum", options: [{ value: "fr,en", label: "Français et anglais" }, { value: "fr", label: "Français" }, { value: "en", label: "Anglais" }] },
  },
  { key: "editor.cursorBlinking", category: "editor", label: "Curseur clignotant", description: "Sinon, le curseur reste fixe.", control: bool },
  { key: "editor.autoClosingBrackets", category: "editor", label: "Fermeture automatique", description: "Ferme parenthèses, crochets, accolades et guillemets à la frappe.", control: bool },
  { key: "editor.bracketMatching", category: "editor", label: "Parenthèses correspondantes", description: "Surligne la parenthèse associée à celle du curseur.", control: bool },
  { key: "editor.suggestOnType", category: "editor", label: "Suggestions pendant la frappe", description: "Sinon, Ctrl+Espace ouvre les suggestions.", control: bool },
  { key: "editor.formatOnSave", category: "editor", label: "Formater à l'enregistrement", description: "Formate le fichier via son serveur de langage avant de l'enregistrer.", control: bool },
  // Fichiers
  {
    key: "files.autoSave",
    category: "files",
    label: "Enregistrement automatique",
    description: "Enregistre les fichiers modifiés sans Ctrl+S.",
    control: {
      type: "enum",
      options: [
        { value: "off", label: "Désactivé" },
        { value: "afterDelay", label: "Après un délai" },
        { value: "onFocusChange", label: "Au changement d'onglet ou de fenêtre" },
      ],
    },
  },
  {
    key: "files.autoSaveDelay",
    category: "files",
    label: "Délai d'enregistrement",
    description: "Pour « Après un délai » : temps sans frappe avant l'enregistrement.",
    control: { type: "number", min: 100, max: 60000, step: 100, unit: "ms" },
  },
  { key: "files.trimTrailingWhitespace", category: "files", label: "Supprimer les espaces de fin", description: "Retire les espaces en fin de ligne à l'enregistrement.", control: bool },
  { key: "files.insertFinalNewline", category: "files", label: "Saut de ligne final", description: "Termine le fichier par un saut de ligne à l'enregistrement.", control: bool },
  {
    key: "files.localHistory",
    category: "files",
    label: "Historique local",
    description: "Garde une copie de chaque version enregistrée, indépendamment de Git (commande « Fichier : historique local »). Fichiers de 2 Mo au plus.",
    control: bool,
  },
  {
    key: "files.localHistoryMax",
    category: "files",
    label: "Versions gardées par fichier",
    description: "Les plus anciennes sont supprimées au-delà.",
    control: { type: "number", min: 1, max: 500 },
  },
  // Git
  {
    key: "git.inlineBlame",
    category: "git",
    label: "Blame en ligne",
    description: "Affiche en fin de ligne courante l'auteur, la date et le message du dernier commit qui l'a modifiée.",
    control: bool,
  },
  // Terminal
  { key: "terminal.fontSize", category: "terminal", label: "Taille du texte", description: "Taille de la police du terminal.", control: { type: "number", min: 8, max: 32, unit: "px" } },
  {
    key: "terminal.fontFamily",
    category: "terminal",
    label: "Police",
    description: "Police à chasse fixe. Vide : Cascadia Code, JetBrains Mono ou Consolas.",
    control: { type: "string", placeholder: "Cascadia Code" },
  },
  {
    key: "terminal.defaultProfile",
    category: "terminal",
    label: "Shell par défaut",
    description: "Identifiant du profil ouvert par « + » : pwsh, powershell, gitbash, wsl ou cmd (bash, zsh… hors Windows). Vide : le premier trouvé.",
    control: { type: "string", placeholder: "pwsh" },
  },
  { key: "terminal.cursorBlink", category: "terminal", label: "Curseur clignotant", description: "Fait clignoter le curseur du terminal.", control: bool },
  // Langages
  {
    key: "debug.php.adapterPath",
    category: "languages",
    label: "Adaptateur PHP (Xdebug)",
    description: "Chemin de out/phpDebug.js de l'extension PHP Debug. Vide : recherche dans les extensions de VS Code, Cursor et VSCodium.",
    control: { type: "string", placeholder: "…/xdebug.php-debug-1.40.2/out/phpDebug.js" },
  },
  {
    key: "debug.node.adapterPath",
    category: "languages",
    label: "Adaptateur Node.js (js-debug)",
    description: "Chemin de src/dapDebugServer.js de js-debug-dap. Vide : ~/.atlas/adapters/js-debug, puis les extensions de VS Code.",
    control: { type: "string", placeholder: "…/js-debug/src/dapDebugServer.js" },
  },
  {
    key: "debug.rust.adapterPath",
    category: "languages",
    label: "Adaptateur Rust (CodeLLDB)",
    description: "Chemin de adapter/codelldb de l'extension CodeLLDB. Vide : recherche dans les extensions de VS Code, Cursor et VSCodium.",
    control: { type: "string", placeholder: "…/vadimcn.vscode-lldb-1.12.3/adapter/codelldb.exe" },
  },
  { key: "lsp.enabled", category: "languages", label: "Serveurs de langage", description: "Diagnostics, complétion, définitions et renommage via les serveurs détectés dans le PATH.", control: bool },
  {
    key: "java.jdtls.maxHeap",
    category: "languages",
    label: "Mémoire de Java (JDT LS)",
    description: "Mémoire maximale du serveur de langage Java (option -Xmx), par exemple 2G ou 4096M. Prise en compte au prochain démarrage du serveur.",
    control: { type: "string", placeholder: "2G" },
  },
  { key: "editor.inlayHints", category: "languages", label: "Indications en ligne", description: "Types inférés et noms de paramètres affichés dans le code.", control: bool },
  { key: "editor.semanticHighlighting", category: "languages", label: "Coloration sémantique", description: "Couleurs fournies par le serveur (paramètres, méthodes, classes…), plus précises que la syntaxe seule.", control: bool },
  {
    key: "lsp.servers",
    category: "languages",
    label: "Serveurs supplémentaires",
    description: "Serveurs ajoutés ou remplaçant ceux du catalogue (commande, arguments, extensions). Se modifie dans settings.json.",
    control: { type: "json" },
  },
  {
    key: "extensions.disabled",
    category: "extensions",
    label: "Extensions désactivées",
    description: "Extensions installées mais non chargées. Se gère avec la commande « Extensions : gérer les extensions installées… ».",
    control: { type: "json" },
  },
  {
    key: "extensions.projects",
    category: "extensions",
    label: "Extensions par projet",
    description: "Extensions activées ou désactivées dans un projet seulement, par dossier. Se gère avec le bouton d'activation de la vue Extensions.",
    control: { type: "json" },
  },
  {
    key: "extensions.granted",
    category: "extensions",
    label: "Droits accordés aux extensions",
    description: "Droits accordés à chaque extension avec code, à l'installation ou à l'activation. Retirer une extension de la liste lui fera redemander ses droits.",
    control: { type: "json" },
  },
  {
    key: "extensions.autoUpdate",
    category: "extensions",
    label: "Mettre à jour les extensions automatiquement",
    description:
      "Au démarrage, installe les nouvelles versions des extensions du catalogue Atlas (somme SHA-256 et éditeur vérifiés) et d'Open VSX. Une version qui demande de nouveaux droits, ou une extension qui lance des serveurs de langage, reste à mettre à jour depuis sa fiche.",
    control: bool,
  },
  // Claude
  {
    key: "editor.inlineSuggest",
    category: "claude",
    label: "Suggestions en ligne",
    description: "Claude propose la suite du code en gris pendant la saisie : Tab accepte, Ctrl+→ accepte un mot, Échap refuse. Le code autour du curseur est envoyé via votre Claude Code.",
    control: bool,
  },
  {
    key: "editor.inlineSuggestConsent",
    category: "claude",
    label: "Suggestions en ligne : envoi du code accepté",
    description: "Accord donné pour envoyer à Claude le code autour du curseur. Tant qu'il manque, Atlas le demande une fois et n'envoie rien.",
    control: bool,
  },
  {
    key: "editor.inlineSuggestDelay",
    category: "claude",
    label: "Délai des suggestions",
    description: "Pause de frappe avant de demander une suggestion.",
    control: { type: "number", min: 150, max: 3000, step: 50, unit: "ms" },
  },
  {
    key: "editor.codeLens",
    category: "claude",
    label: "Actions Claude au-dessus du code",
    description: "Liens « Expliquer » et « Écrire les tests » au-dessus des fonctions, méthodes et classes (d'après le serveur de langage).",
    control: bool,
  },
  {
    key: "claude.completionModel",
    category: "claude",
    label: "Modèle des suggestions",
    description: "Modèle rapide de préférence (haiku). Vide : le modèle choisi dans Claude Code.",
    control: { type: "string", placeholder: "haiku" },
  },
  {
    key: "claude.model",
    category: "claude",
    label: "Modèle",
    description: "Alias (opus, sonnet, haiku) ou identifiant complet, pour le panneau et la modification en ligne (Ctrl+K). Vide : le modèle choisi dans Claude Code. S'applique à la prochaine conversation.",
    control: { type: "string", placeholder: "opus" },
  },
  {
    key: "claude.effort",
    category: "claude",
    label: "Effort de réflexion",
    description: "Effort proposé à l'ouverture du panneau Claude : plus il est élevé, plus Claude réfléchit (et consomme). Se change aussi pour la conversation en cours, sous la zone de saisie.",
    control: {
      type: "enum",
      options: [
        { value: "", label: "Celui de Claude Code" },
        { value: "low", label: "Faible" },
        { value: "medium", label: "Moyen" },
        { value: "high", label: "Élevé" },
        { value: "xhigh", label: "Très élevé" },
        { value: "max", label: "Maximal" },
      ],
    },
  },
  {
    key: "claude.permissionMode",
    category: "claude",
    label: "Mode d'autorisation initial",
    description: "Mode proposé à l'ouverture du panneau Claude.",
    control: {
      type: "enum",
      options: [
        { value: "default", label: "Demander avant chaque modification" },
        { value: "acceptEdits", label: "Accepter les modifications" },
        { value: "plan", label: "Plan (lecture seule)" },
      ],
    },
  },
  {
    key: "claude.provider",
    category: "claude",
    label: "Méthode de connexion",
    description: "Compte Claude ou Console (connexion faite dans Claude Code), clé API ou jeton rangés dans le coffre du système, ou fournisseur cloud. Se configure aussi depuis le panneau Claude.",
    control: {
      type: "enum",
      options: [
        { value: "subscription", label: "Compte Claude / Console (Claude Code)" },
        { value: "apiKey", label: "Clé API de la Console" },
        { value: "token", label: "Jeton longue durée (setup-token)" },
        { value: "bedrock", label: "Amazon Bedrock" },
        { value: "vertex", label: "Google Vertex AI" },
        { value: "foundry", label: "Microsoft Foundry" },
      ],
    },
  },
  {
    key: "claude.cloudRegion",
    category: "claude",
    label: "Région du fournisseur cloud",
    description: "Région AWS pour Bedrock (AWS_REGION) ou Google Cloud pour Vertex (CLOUD_ML_REGION).",
    control: { type: "string", placeholder: "us-east-1" },
  },
  {
    key: "claude.vertexProject",
    category: "claude",
    label: "Projet Google Cloud",
    description: "Projet Vertex AI (ANTHROPIC_VERTEX_PROJECT_ID). Identifiants : gcloud auth application-default login.",
    control: { type: "string" },
  },
  {
    key: "claude.foundryResource",
    category: "claude",
    label: "Ressource Microsoft Foundry",
    description: "Nom de la ressource Azure (ANTHROPIC_FOUNDRY_RESOURCE).",
    control: { type: "string" },
  },
  {
    key: "claude.contextAlert",
    category: "claude",
    label: "Alerte de contexte",
    description: "Prévenir quand la conversation remplit ce pourcentage de la fenêtre de contexte. 0 : jamais.",
    control: { type: "number", min: 0, max: 99, step: 5, unit: "%" },
  },
  {
    key: "claude.quotaAlert",
    category: "claude",
    label: "Alerte de quota",
    description: "Prévenir quand le quota de l'abonnement (fenêtre de 5 h ou semaine) dépasse ce pourcentage. 0 : jamais.",
    control: { type: "number", min: 0, max: 100, step: 5, unit: "%" },
  },
  {
    key: "claude.monthlyBudget",
    category: "claude",
    label: "Budget mensuel (clé API)",
    description: "Dépense maximale du mois suivie par Atlas, en dollars. Affiche le reste et prévient au dépassement. 0 : aucun budget.",
    control: { type: "number", min: 0, max: 100000, step: 5, unit: "$" },
  },
  // Fenêtre
  {
    key: "window.zoom",
    category: "window",
    label: "Zoom de l'interface",
    description: "Agrandit toute la fenêtre. Ctrl+= et Ctrl+- le changent aussi, Ctrl+0 le remet à 100 %.",
    control: { type: "enum", options: [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2].map((z) => ({ value: z, label: `${Math.round(z * 100)} %` })) },
  },
  {
    key: "explorer.compactFolders",
    category: "files",
    label: "Dossiers compacts",
    description: "Un dossier qui ne contient qu'un dossier s'affiche avec lui sur une seule ligne (« src/lib »).",
    control: bool,
  },
  {
    key: "explorer.autoReveal",
    category: "files",
    label: "Suivre le fichier actif",
    description: "L'explorateur déplie les dossiers et montre le fichier de l'onglet actif.",
    control: bool,
  },
  {
    key: "workbench.editor.previewTabs",
    category: "window",
    label: "Onglet d'aperçu",
    description: "Un simple clic dans l'explorateur ouvre le fichier en aperçu (titre en italique), remplacé par le suivant ; double-clic ou modification pour le garder.",
    control: bool,
  },
  {
    key: "keyboard.shortcuts",
    category: "window",
    label: "Raccourcis clavier",
    description: "Raccourcis personnalisés, par commande (« » retire le raccourci). Se modifient avec la commande « Préférences : raccourcis clavier ».",
    control: { type: "json" },
  },
  {
    key: "window.titleBarStyle",
    category: "window",
    label: "Barre de titre",
    description: "Windows : « Atlas » affiche les menus (Fichier, Édition, Affichage…) dans la barre de titre ; « Système » garde le cadre de Windows (menus alors dans la palette, Ctrl+Maj+P).",
    control: { type: "enum", options: [{ value: "custom", label: "Atlas, avec menus" }, { value: "native", label: "Système" }] },
  },
  {
    key: "update.checkOnStartup",
    category: "window",
    label: "Mises à jour automatiques",
    description: "Au démarrage, cherche une nouvelle version d'Atlas et la télécharge en arrière-plan ; vous choisissez quand redémarrer pour l'installer.",
    control: bool,
  },
  {
    key: "update.channel",
    category: "window",
    label: "Canal de mises à jour",
    description: "« Préversions » propose aussi les versions de test, avant leur publication officielle (elles peuvent contenir des défauts).",
    control: { type: "enum", options: [{ value: "stable", label: "Stable" }, { value: "preview", label: "Préversions" }] },
  },
];

const normalize = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Réglages correspondant à une recherche (libellé, description, clé ou catégorie). */
export function searchSettings(query: string, specs: SettingSpec[] = SCHEMA): SettingSpec[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return specs;
  return specs.filter((spec) => {
    const category = CATEGORIES.find((c) => c.id === spec.category)?.label ?? "";
    // Texte français et traduit : la recherche marche dans les deux langues.
    const hay = normalize(`${spec.label} ${spec.description} ${spec.key} ${category} ${t(spec.label)} ${t(spec.description)} ${t(category)}`);
    return words.every((w) => hay.includes(w));
  });
}

/** Paramètres d'extensions correspondant à une recherche (libellé, description, clé, section). */
export function searchExtensionSettings(query: string, list: ExtensionSetting[]): ExtensionSetting[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((s) => {
    const hay = normalize(`${s.label} ${s.description} ${s.key} ${s.section} extensions`);
    return words.every((w) => hay.includes(w));
  });
}

/** Vrai si la valeur diffère de la valeur par défaut. */
export function isModified(key: SettingKey, value: unknown): boolean {
  return JSON.stringify(value) !== JSON.stringify(DEFAULTS[key]);
}
