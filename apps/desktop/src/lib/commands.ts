// Toutes les actions de l'IDE : la palette (Ctrl+Shift+P) et les raccourcis lisent cette liste.
import { revealInExplorer, setFilterOpen } from "./explorer";
import { cycleRegion } from "./a11y";
import { openSearchPanel } from "@codemirror/search";
import { redo, undo } from "@codemirror/commands";
import { notifyError, notifyInfo, toggleDoNotDisturb, unmuteAll } from "./notify";
import { t, tTitle } from "./i18n";
import { copyPath, removePath, reveal, selected, startCreate, startRename } from "./explorer";
import { setDiffTarget, showGitDiff } from "../components/DiffView";
import { claudeChanges } from "./claude";
import {
  continueExecution,
  debugStatus,
  pauseExecution,
  stepInto,
  stepOut,
  stepOver,
  stopDebugging,
  restartDebugging,
  toggleBreakpoint,
  breakpointMenu,
  editBreakpoint,
} from "./debug";
import { selectionPrompt } from "./claudeLogic";
import { extensionOf } from "./languages";
import { relativeTo } from "./paths";
import { refreshGit, switchBranch, sync } from "./git";
import { openFileHistory, openGitLog } from "./gitLog";
import { toggleFileBlame } from "./blame";
import { launchConfigs, loadLaunchConfigs, openLaunchJson, setSelectedConfig, startSelected } from "./launch";
import { clearCoverage, debugTest, fileOf, runTests, testAt, toggleCoverage } from "./tests";
import { resolveAt, setMergeTarget } from "./conflicts";
import {
  abortOperation,
  continueOperation,
  createTag,
  deleteBranch,
  deleteTag,
  mergeBranch,
  pickStash,
  pushTags,
  rebaseBranch,
  stashPush,
} from "./gitOps";
import { openPullRequests } from "./pullRequests";
import { openLintPanel } from "@codemirror/lint";
import {
  diagnostics,
  formatDocument,
  goToDefinition,
  goToImplementation,
  goToTypeDefinition,
  organizeImports,
  renameSymbol,
  showCodeActions,
  showRefactorings,
  showReferences,
  showSymbols,
} from "./lsp";
import { goBack, goForward } from "./navHistory";
import { peekDefinition, peekReferences } from "./peek";
import { showCallHierarchy, showTypeHierarchy } from "./hierarchy";
import { showLocalHistory } from "./localHistory";
import { clearBookmarks, listBookmarks, nextBookmarkJump, previousBookmarkJump, toggleBookmark } from "./bookmarks";
import { openSnippets } from "./snippets";
import "./pathCompletion";
import "./codeLens";
import "./inlineSuggest";
import { inlineEdit } from "./inlineEdit";
import { changeEditorFont, zoomIn, zoomOut, zoomReset } from "./zoom";
import { checkForUpdates, reportIssue, showAbout } from "./updater";
import { askClaude, captureKeys, keyCapture, promptText, setKeyCapture, toggleFullscreen, toggleZen } from "./ui";
import { conflicts, eventKeys, isAssignable } from "./keybindingsLogic";
import { cloneRepository, pickFolder, showRecent } from "./project";
import { switchToPrevious } from "./tabSwitcher";
import { toggleReadOnly } from "./readOnly";
import { compareActiveWith, compareWithClipboard } from "./compare";
import { setHelpSheet } from "./help";
import { showPerfReport } from "./perf";
import { addToProjectDictionary, flaggedAt, ignoreWord, replaceWord, suggestFor } from "./spell";
import { setStatsOpen } from "../components/ProjectStats";
import { copyForSharing, transformLines, transformText } from "./textTransform";
import { joinLines, lower, reverseLines, sortLines, sortLinesDesc, titleCase, uniqueLines, upper } from "./textTransformLogic";
import { composeShell, pickTask, rerunTask, showAllProblems } from "./tasks";
import { currentGroup, groups, groupTitle, loadProfiles, openProfile, setSearchOpen } from "./terminals";
import { DEFAULTS, settings, updateSetting } from "./settings";
import { isDark, setPreviewTheme } from "./theme";
import { extensionIconThemes } from "./iconThemes";
import { allThemes, ICON_THEMES, type IconThemeId, SYSTEM_THEME } from "./themes";
import {
  claudeVisible,
  setClaudeVisible,
  openPick,
  setPalette,
  setSettingsView,
  setSidebarVisible,
  setTerminalVisible,
  showPanel,
  showSidebar,
  sidebarVisible,
  terminalVisible,
} from "./ui";
import {
  activePath,
  closeAll,
  closeOthers,
  closeTab,
  openSettingsFile,
  reopenClosed,
  saveActive,
  saveAll,
  setEol,
  tabs,
  withView,
  closeSecondary,
  editorSnapshot,
  openSecondary,
  secondary,
  workspace,
  cursor,
} from "./workspace";
import { norm } from "./paths";

/** Prépare une question à Claude sur la sélection (ou la ligne du curseur) de l'éditeur. */
function askAboutSelection() {
  const snap = editorSnapshot();
  if (!snap) return askClaude("");
  const rel = relativeTo(workspace(), snap.path);
  const sel = snap.selections[0];
  if (!sel) return askClaude(`Dans \`${rel}\`, ligne ${snap.cursor.line} : `);
  askClaude(selectionPrompt(rel, sel.start.line, sel.end.line, extensionOf(snap.path), sel.text));
}

/** Envoie à Claude les problèmes signalés par le serveur de langage dans le fichier actif. */
function fixProblems() {
  const path = activePath();
  if (!path) return;
  const list = diagnostics[norm(path)] ?? [];
  if (!list.length) return void notifyInfo("Aucun problème signalé dans ce fichier.");
  const lines = list
    .slice(0, 50)
    .map((d) => `- ligne ${d.range.start.line + 1}${d.source ? ` (${d.source})` : ""} : ${d.message}`)
    .join("\n");
  askClaude(
    `Corrige les problèmes signalés dans \`${relativeTo(workspace(), path)}\` :\n${lines}\n\nModifie le fichier directement, sans changer le reste du comportement.`,
    true,
  );
}

export interface Command {
  id: string;
  title: string;
  /** Raccourci affiché ; la détection se fait dans `matches`. */
  keys?: string;
  matches?: (e: KeyboardEvent) => boolean;
  run: () => void;
}

const ctrl = (e: KeyboardEvent) => (e.ctrlKey || e.metaKey) && !e.altKey;
const key = (e: KeyboardEvent, k: string, shift = false) => ctrl(e) && e.shiftKey === shift && e.key.toLowerCase() === k;
const fkey = (e: KeyboardEvent, k: string, shift = false) => e.key === k && e.shiftKey === shift && !e.ctrlKey && !e.altKey && !e.metaKey;
/** Alt seul (sans Ctrl) + touche, Maj facultative. */
const alt = (e: KeyboardEvent, code: string, shift = false) => e.altKey && !e.ctrlKey && !e.metaKey && e.shiftKey === shift && e.code === code;
/** Ctrl+Alt + touche (code physique : Ctrl+Alt vaut AltGr sur les claviers européens). */
const ctrlAlt = (e: KeyboardEvent, code: string, shift = false) => (e.ctrlKey || e.metaKey) && e.altKey && e.shiftKey === shift && e.code === code;

/** Choix du thème dans la palette : chaque thème parcouru est appliqué à l'essai, Échap revient. */
function pickColorTheme() {
  openPick({
    placeholder: "Thème de couleur (flèches pour essayer)",
    current: settings["workbench.colorTheme"],
    items: [
      { id: SYSTEM_THEME, label: "Système", detail: "suit Windows" },
      ...allThemes().map((t) => ({ id: t.id, label: t.name, detail: t.dark ? "sombre" : "clair" })),
    ],
    onHighlight: (id) => setPreviewTheme(id),
    onAccept: (id) => {
      setPreviewTheme(null);
      void updateSetting("workbench.colorTheme", id);
    },
    onCancel: () => setPreviewTheme(null),
  });
}

function pickIconTheme() {
  openPick({
    placeholder: "Thème d'icônes",
    current: settings["workbench.iconTheme"],
    items: [
      ...ICON_THEMES.map((t) => ({ id: t.id, label: t.name, detail: t.description })),
      ...extensionIconThemes().map((t) => ({ id: t.id, label: t.label, detail: t.extension })),
    ],
    onAccept: (id) => void updateSetting("workbench.iconTheme", id as IconThemeId),
  });
}

export const commands: Command[] = [
  { id: "file.open", title: "Fichier : ouvrir un dossier…", keys: "Ctrl+O", matches: (e) => key(e, "o"), run: () => void pickFolder() },
  { id: "tabs.previous", title: "Onglets : onglet utilisé juste avant", keys: "Ctrl+Tab", run: () => switchToPrevious() },
  { id: "file.recent", title: "Fichier : ouvrir un projet récent…", keys: "Ctrl+R", matches: (e) => key(e, "r"), run: () => void showRecent() },
  { id: "file.quickOpen", title: "Fichier : ouverture rapide", keys: "Ctrl+P", matches: (e) => key(e, "p"), run: () => setPalette("") },
  { id: "file.save", title: "Fichier : enregistrer", keys: "Ctrl+S", matches: (e) => key(e, "s"), run: () => void saveActive() },
  {
    id: "file.close",
    title: "Fichier : fermer l'onglet",
    keys: "Ctrl+W",
    matches: (e) => key(e, "w"),
    run: () => {
      const p = activePath();
      if (p) void closeTab(p);
    },
  },
  { id: "file.new", title: "Fichier : nouveau fichier…", keys: "Ctrl+N", matches: (e) => key(e, "n"), run: () => startCreate("file") },
  { id: "file.newFolder", title: "Fichier : nouveau dossier…", run: () => startCreate("dir") },
  { id: "file.saveAll", title: "Fichier : enregistrer tout", run: () => void saveAll() },
  { id: "file.closeAll", title: "Fichier : fermer tous les onglets", run: () => void closeAll() },
  { id: "file.closeOthers", title: "Fichier : fermer les autres onglets", run: () => withActive((p) => void closeOthers(p)) },
  { id: "file.reopen", title: "Fichier : rouvrir l'onglet fermé", keys: "Ctrl+Shift+T", matches: (e) => key(e, "t", true), run: reopenClosed },
  { id: "file.rename", title: "Fichier : renommer…", keys: "F2", run: () => startRename(selected()?.path ?? activePath() ?? undefined) },
  { id: "file.trash", title: "Fichier : mettre à la corbeille", run: () => void removePath(selected()?.path ?? activePath() ?? undefined) },
  { id: "file.copyPath", title: "Fichier : copier le chemin du fichier actif", run: () => withActive((p) => void copyPath(p)) },
  { id: "file.copyRelativePath", title: "Fichier : copier le chemin relatif du fichier actif", run: () => withActive((p) => void copyPath(p, true)) },
  { id: "file.reveal", title: "Fichier : afficher dans l'explorateur du système", run: () => withActive(reveal) },
  { id: "keyboard.edit", title: "Préférences : raccourcis clavier", run: () => editKeybindings() },
  {
    id: "settings.open",
    title: "Préférences : ouvrir les paramètres",
    keys: "Ctrl+,",
    matches: (e) => key(e, ","),
    run: () => setSettingsView({ query: "" }),
  },
  {
    id: "settings.openJson",
    title: "Préférences : ouvrir les paramètres (JSON)",
    run: () => void openSettingsFile(),
  },
  {
    id: "settings.colorTheme",
    title: "Préférences : thème de couleur…",
    run: pickColorTheme,
  },
  {
    id: "settings.iconTheme",
    title: "Préférences : thème d'icônes…",
    run: pickIconTheme,
  },
  {
    id: "settings.snippets",
    title: "Préférences : snippets utilisateur du langage actif",
    run: () => void openSnippets(activePath()),
  },
  {
    id: "settings.theme",
    title: "Préférences : basculer le thème clair / sombre",
    run: () =>
      void updateSetting(
        "workbench.colorTheme",
        isDark() ? settings["workbench.preferredLightTheme"] : settings["workbench.preferredDarkTheme"],
      ),
  },
  {
    id: "settings.formatOnSave",
    title: "Préférences : activer/désactiver le formatage à l'enregistrement",
    run: () => void updateSetting("editor.formatOnSave", !settings["editor.formatOnSave"]),
  },
  {
    id: "settings.autoSave",
    title: "Préférences : activer/désactiver l'enregistrement automatique",
    run: () => void updateSetting("files.autoSave", settings["files.autoSave"] === "off" ? "afterDelay" : "off"),
  },
  { id: "palette", title: "Afficher toutes les commandes", keys: "Ctrl+Shift+P", matches: (e) => key(e, "p", true), run: () => setPalette(">") },
  { id: "editor.goToLine", title: "Éditeur : aller à la ligne…", keys: "Ctrl+G", matches: (e) => key(e, "g"), run: () => setPalette(":") },
  {
    id: "editor.copyForSharing",
    title: "Éditeur : copier pour partager (Markdown avec chemin et lignes)",
    keys: "Ctrl+Alt+C",
    matches: (e) => ctrlAlt(e, "KeyC"),
    run: () =>
      withActive((path) =>
        withView(
          (v) =>
            void copyForSharing(v, relativeTo(workspace(), path)).then(
              (n) => notifyInfo(t("{n} ligne(s) copiée(s) en Markdown.", { n: String(n) })),
              (e) => notifyError(String(e)),
            ),
        ),
      ),
  },
  { id: "text.sort", title: "Texte : trier les lignes (croissant)", run: () => withView((v) => transformLines(v, sortLines)) },
  { id: "text.sortDesc", title: "Texte : trier les lignes (décroissant)", run: () => withView((v) => transformLines(v, sortLinesDesc)) },
  { id: "text.unique", title: "Texte : supprimer les lignes en double", run: () => withView((v) => transformLines(v, uniqueLines)) },
  { id: "text.reverse", title: "Texte : inverser l'ordre des lignes", run: () => withView((v) => transformLines(v, reverseLines)) },
  { id: "text.join", title: "Texte : joindre les lignes", run: () => withView((v) => transformLines(v, joinLines)) },
  { id: "text.upper", title: "Texte : majuscules", run: () => withView((v) => transformText(v, upper)) },
  { id: "text.lower", title: "Texte : minuscules", run: () => withView((v) => transformText(v, lower)) },
  { id: "text.title", title: "Texte : casse de titre", run: () => withView((v) => transformText(v, titleCase)) },
  { id: "editor.find", title: "Éditeur : rechercher / remplacer dans le fichier", keys: "Ctrl+F", run: () => withView(openSearchPanel) },
  {
    id: "editor.replace",
    title: "Éditeur : remplacer dans le fichier",
    keys: "Ctrl+H",
    matches: (e) => key(e, "h"),
    run: () =>
      withView((v) => {
        openSearchPanel(v);
        // Le panneau de CodeMirror a deux champs : on place le curseur sur le remplacement.
        requestAnimationFrame(() => v.dom.querySelector<HTMLInputElement>(".cm-search input[name=replace]")?.focus());
      }),
  },
  {
    id: "editor.wordWrap",
    title: "Éditeur : retour à la ligne automatique",
    keys: "Alt+Z",
    matches: (e) => e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "z",
    run: () => void updateSetting("editor.wordWrap", !settings["editor.wordWrap"]),
  },
  {
    id: "editor.eol",
    title: "Éditeur : basculer la fin de ligne (LF / CRLF)",
    run: () =>
      withActive((p) => {
        const tab = tabs.find((t) => t.path === p);
        if (tab) setEol(p, tab.eol === "\n" ? "\r\n" : "\n");
      }),
  },
  { id: "app.checkForUpdates", title: "Atlas : rechercher des mises à jour", run: () => void checkForUpdates() },
  { id: "app.about", title: "Atlas : à propos", run: () => void showAbout() },
  { id: "app.quit", title: "Atlas : quitter", keys: "Alt+F4", run: () => void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().close()) },
  // Raccourcis gérés par l'éditeur ; commandes pour les menus et la palette.
  { id: "edit.undo", title: "Édition : annuler", keys: "Ctrl+Z", run: () => withView((v) => (undo(v), v.focus())) },
  { id: "edit.redo", title: "Édition : rétablir", keys: "Ctrl+Y", run: () => withView((v) => (redo(v), v.focus())) },
  { id: "project.stats", title: "Projet : statistiques (lignes par langage, gros fichiers, fichiers modifiés)", run: () => workspace() && setStatsOpen(true) },
  { id: "help.keys", title: "Aide : raccourcis clavier", keys: "F1", matches: (e) => e.key === "F1" && !e.ctrlKey && !e.altKey && !e.shiftKey, run: () => setHelpSheet("keys") },
  { id: "help.perf", title: "Aide : mesures de performance", run: () => void showPerfReport() },
  { id: "help.start", title: "Aide : prise en main", run: () => setHelpSheet("start") },
  { id: "file.compareWith", title: "Fichier : comparer le fichier actif avec…", run: () => void compareActiveWith() },
  { id: "file.compareClipboard", title: "Fichier : comparer le fichier actif avec le presse-papiers", run: () => void compareWithClipboard() },
  { id: "file.toggleReadOnly", title: "Fichier : verrouiller ou déverrouiller (lecture seule)", run: () => withActive(toggleReadOnly) },
  { id: "notifications.doNotDisturb", title: "Notifications : ne pas déranger (activer ou désactiver)", run: toggleDoNotDisturb },
  { id: "notifications.unmute", title: "Notifications : réafficher les messages masqués", run: unmuteAll },
  { id: "app.reportIssue", title: "Atlas : signaler un problème", run: () => void reportIssue() },
  {
    id: "view.nextRegion",
    title: "Affichage : zone suivante (focus)",
    keys: "Ctrl+F6",
    matches: (e) => e.key === "F6" && e.ctrlKey && !e.shiftKey && !e.altKey,
    run: () => cycleRegion(1),
  },
  {
    id: "view.previousRegion",
    title: "Affichage : zone précédente (focus)",
    keys: "Ctrl+Shift+F6",
    matches: (e) => e.key === "F6" && e.ctrlKey && e.shiftKey && !e.altKey,
    run: () => cycleRegion(-1),
  },
  { id: "view.zoomIn", title: "Affichage : zoom avant", keys: "Ctrl+=", matches: (e) => ctrl(e) && ["=", "+"].includes(e.key), run: zoomIn },
  { id: "view.zoomOut", title: "Affichage : zoom arrière", keys: "Ctrl+-", matches: (e) => ctrl(e) && ["-", "_"].includes(e.key), run: zoomOut },
  {
    id: "view.zoomReset",
    title: "Affichage : réinitialiser le zoom",
    keys: "Ctrl+0",
    matches: (e) => key(e, "0") || (ctrl(e) && e.code === "Digit0"),
    run: zoomReset,
  },
  { id: "editor.zoomIn", title: "Éditeur : agrandir le texte", keys: "Ctrl+molette", run: () => changeEditorFont(1) },
  { id: "editor.zoomOut", title: "Éditeur : réduire le texte", keys: "Ctrl+molette", run: () => changeEditorFont(-1) },
  {
    id: "editor.zoomReset",
    title: "Éditeur : taille de texte par défaut",
    run: () => void updateSetting("editor.fontSize", DEFAULTS["editor.fontSize"]),
  },
  { id: "editor.definition", title: "Éditeur : aller à la définition", keys: "F12 / Ctrl+clic", run: goToDefinition },
  { id: "editor.typeDefinition", title: "Éditeur : aller à la définition de type", run: goToTypeDefinition },
  { id: "editor.implementation", title: "Éditeur : aller à l'implémentation", keys: "Ctrl+F12", run: goToImplementation },
  { id: "editor.peekDefinition", title: "Éditeur : aperçu de la définition", keys: "Alt+F12", run: peekDefinition },
  { id: "editor.peekReferences", title: "Éditeur : aperçu des références", keys: "Maj+F12", run: peekReferences },
  { id: "editor.references", title: "Éditeur : rechercher toutes les références (barre latérale)", keys: "Maj+Alt+F12", run: showReferences },
  { id: "editor.callHierarchy", title: "Éditeur : hiérarchie d'appels", keys: "Maj+Alt+H", matches: (e) => alt(e, "KeyH", true), run: showCallHierarchy },
  { id: "editor.typeHierarchy", title: "Éditeur : hiérarchie de types", run: showTypeHierarchy },
  { id: "editor.refactor", title: "Éditeur : refactoriser (extraire une fonction, une variable…)", keys: "Ctrl+Maj+R", run: showRefactorings },
  { id: "editor.organizeImports", title: "Éditeur : organiser les imports", keys: "Maj+Alt+O", run: organizeImports },
  { id: "go.back", title: "Navigation : revenir", keys: "Alt+← / bouton Précédent de la souris", matches: (e) => alt(e, "ArrowLeft"), run: goBack },
  { id: "go.forward", title: "Navigation : avancer", keys: "Alt+→", matches: (e) => alt(e, "ArrowRight"), run: goForward },
  { id: "go.workspaceSymbol", title: "Navigation : aller au symbole dans le projet", keys: "Ctrl+T", matches: (e) => key(e, "t"), run: () => setPalette("#") },
  { id: "bookmarks.toggle", title: "Signets : poser ou retirer", keys: "Ctrl+Alt+K", matches: (e) => ctrlAlt(e, "KeyK"), run: toggleBookmark },
  { id: "bookmarks.next", title: "Signets : suivant", keys: "Ctrl+Alt+L", matches: (e) => ctrlAlt(e, "KeyL"), run: nextBookmarkJump },
  { id: "bookmarks.previous", title: "Signets : précédent", keys: "Ctrl+Alt+J", matches: (e) => ctrlAlt(e, "KeyJ"), run: previousBookmarkJump },
  { id: "bookmarks.list", title: "Signets : lister", run: () => void listBookmarks() },
  { id: "bookmarks.clear", title: "Signets : tout effacer", run: clearBookmarks },
  { id: "file.localHistory", title: "Fichier : historique local (versions enregistrées)", run: () => void showLocalHistory() },
  { id: "view.outline", title: "Affichage : structure du fichier", keys: "Ctrl+Maj+U", matches: (e) => key(e, "u", true), run: () => showSidebar("outline") },
  { id: "editor.rename", title: "Éditeur : renommer le symbole", keys: "F2 (dans l'éditeur)", run: renameSymbol },
  { id: "editor.codeActions", title: "Éditeur : actions de code / correctifs rapides", keys: "Ctrl+.", run: showCodeActions },
  { id: "editor.symbols", title: "Éditeur : aller au symbole dans le fichier", keys: "Ctrl+Shift+O", matches: (e) => key(e, "o", true), run: showSymbols },
  { id: "spell.fix", title: "Orthographe : corriger le mot au curseur", run: fixSpelling },
  {
    id: "spell.toggle",
    title: "Orthographe : activer ou désactiver le correcteur",
    run: () => void updateSetting("editor.spellCheck", !settings["editor.spellCheck"]),
  },
  { id: "editor.format", title: "Éditeur : formater le document", keys: "Maj+Alt+F", run: formatDocument },
  { id: "view.problems", title: "Affichage : problèmes", keys: "Ctrl+Shift+M", matches: (e) => key(e, "m", true), run: () => showPanel("problems") },
  { id: "view.output", title: "Affichage : sortie", run: () => showPanel("output") },
  { id: "view.zen", title: "Affichage : mode zen", keys: "Ctrl+Alt+Z", matches: (e) => ctrlAlt(e, "KeyZ"), run: () => void toggleZen() },
  { id: "view.fullscreen", title: "Affichage : plein écran", keys: "F11", matches: (e) => fkey(e, "F11"), run: () => void toggleFullscreen() },
  { id: "view.ports", title: "Affichage : ports ouverts", run: () => showPanel("ports") },
  { id: "view.todos", title: "Affichage : TODO, FIXME et HACK du projet", run: () => showPanel("todo") },
  { id: "view.debugConsole", title: "Affichage : console de débogage", keys: "Ctrl+Shift+Y", matches: (e) => key(e, "y", true), run: () => showPanel("debug") },
  { id: "view.terminalTab", title: "Affichage : terminal", run: () => showPanel("terminal") },
  { id: "problems.lintPanel", title: "Problèmes : liste du fichier actif (dans l'éditeur)", run: () => withView(openLintPanel) },
  {
    id: "view.split",
    title: "Affichage : scinder l'éditeur",
    keys: "Ctrl+\\",
    matches: (e) => ctrl(e) && !e.shiftKey && (e.key === "\\" || e.code === "Backslash"),
    run: () => (secondary()?.kind === "split" ? closeSecondary() : openSecondary("split")),
  },
  {
    id: "view.markdownPreview",
    title: "Affichage : aperçu Markdown ou SVG",
    keys: "Ctrl+Shift+V",
    matches: (e) => key(e, "v", true),
    run: () => (secondary()?.kind === "preview" ? closeSecondary() : openSecondary("preview")),
  },
  { id: "view.closeSecondary", title: "Affichage : fermer le volet de droite", run: closeSecondary },
  { id: "view.explorer", title: "Affichage : explorateur", keys: "Ctrl+Shift+E", matches: (e) => key(e, "e", true), run: () => showSidebar("explorer") },
  { id: "view.search", title: "Affichage : rechercher dans les fichiers", keys: "Ctrl+Shift+F", matches: (e) => key(e, "f", true), run: () => showSidebar("search") },
  { id: "view.sidebar", title: "Affichage : afficher/masquer la barre latérale", keys: "Ctrl+B", matches: (e) => key(e, "b"), run: () => setSidebarVisible(!sidebarVisible()) },
  {
    id: "view.terminal",
    title: "Affichage : afficher/masquer le panneau du bas",
    keys: "Ctrl+J",
    // Ctrl+J partout ; Ctrl+` (touche ² en AZERTY) comme dans les autres éditeurs.
    matches: (e) => key(e, "j") || (ctrl(e) && !e.shiftKey && e.code === "Backquote"),
    run: () => setTerminalVisible(!terminalVisible()),
  },
  {
    id: "terminal.new",
    title: "Terminal : nouveau terminal",
    keys: "Ctrl+Shift+`",
    matches: (e) => ctrl(e) && e.shiftKey && e.code === "Backquote",
    run: () => void openProfile(),
  },
  {
    id: "terminal.split",
    title: "Terminal : scinder",
    keys: "Ctrl+Shift+5",
    matches: (e) => ctrl(e) && e.shiftKey && e.code === "Digit5" && terminalVisible() && groups().length > 0,
    run: () => void openProfile(undefined, true),
  },
  {
    id: "terminal.profile",
    title: "Terminal : nouveau terminal avec un shell…",
    run: () =>
      void loadProfiles().then((list) =>
        openPick({
          placeholder: "Shell à lancer",
          items: list.map((p) => ({ id: p.id, label: p.name, detail: [p.program, ...p.args].join(" ") })),
          onAccept: (id) => void openProfile(list.find((p) => p.id === id)),
        }),
      ),
  },
  {
    id: "terminal.rename",
    title: "Terminal : renommer",
    run: async () => {
      const g = currentGroup();
      if (!g) return;
      const name = await promptText("Nom du terminal", groupTitle(g));
      if (name !== null) g.setName(name.trim() || null);
    },
  },
  {
    id: "terminal.find",
    title: "Terminal : rechercher",
    run: () => {
      if (!groups().length) return;
      showPanel("terminal");
      setSearchOpen(true);
    },
  },
  { id: "tasks.run", title: "Tâches : exécuter une tâche…", run: () => void pickTask() },
  { id: "tasks.build", title: "Tâches : compiler", keys: "Ctrl+Shift+B", matches: (e) => key(e, "b", true), run: () => void pickTask("build") },
  { id: "tasks.test", title: "Tâches : lancer les tests", run: () => void pickTask("test") },
  { id: "tasks.rerun", title: "Tâches : relancer la dernière tâche", run: rerunTask },
  { id: "view.tests", title: "Affichage : tests", run: () => showSidebar("tests") },
  { id: "view.extensions", title: "Affichage : extensions", keys: "Ctrl+Maj+X", matches: (e) => key(e, "x", true), run: () => showSidebar("extensions") },
  { id: "debug.openLaunch", title: "Débogage : ouvrir ou créer launch.json", run: () => void openLaunchJson() },
  {
    id: "debug.selectConfig",
    title: "Débogage : choisir et lancer une configuration…",
    run: async () => {
      await loadLaunchConfigs();
      const items = [{ id: "", label: "Fichier actif", detail: "" }, ...launchConfigs().map((c) => ({ id: c.name, label: c.name, detail: `${c.type} · ${c.request} · ${c.source}` }))];
      openPick({
        placeholder: "Configuration de débogage",
        items,
        onAccept: (id) => {
          setSelectedConfig(id || null);
          void startSelected();
        },
      });
    },
  },
  { id: "tests.runAll", title: "Tests : lancer tous les tests", run: () => void runTests() },
  {
    id: "tests.runFile",
    title: "Tests : lancer les tests du fichier",
    run: () => {
      const file = activePath() && fileOf(activePath()!);
      file ? void runTests({ file }) : notifyInfo("Le fichier actif ne contient pas de test reconnu.");
    },
  },
  {
    id: "tests.runAtCursor",
    title: "Tests : lancer le test sous le curseur",
    run: () => {
      const hit = activePath() && testAt(activePath()!, cursor().line);
      hit ? void runTests({ file: hit[0], test: hit[1] }) : notifyInfo("Aucun test sous le curseur.");
    },
  },
  {
    id: "tests.debugAtCursor",
    title: "Tests : déboguer le test sous le curseur",
    run: () => {
      const hit = activePath() && testAt(activePath()!, cursor().line);
      hit ? debugTest(hit[0], hit[1]) : notifyInfo("Aucun test sous le curseur.");
    },
  },
  { id: "tests.coverage", title: "Tests : lancer avec couverture de code", run: () => void runTests({ coverage: true }) },
  { id: "tests.toggleCoverage", title: "Tests : afficher ou masquer la couverture", run: toggleCoverage },
  { id: "tests.clearCoverage", title: "Tests : effacer la couverture", run: clearCoverage },
  { id: "docker.shell", title: "Docker : ouvrir un shell dans un service", run: () => void composeShell() },
  { id: "problems.all", title: "Problèmes : choisir dans la palette", run: showAllProblems },
  { id: "view.git", title: "Affichage : contrôle de code source (Git)", keys: "Ctrl+Shift+G", matches: (e) => key(e, "g", true), run: () => showSidebar("git") },
  { id: "git.diff", title: "Git : comparer le fichier actif avec HEAD", run: () => withActive(showGitDiff) },
  {
    id: "git.newBranch",
    title: "Git : créer une branche…",
    run: () => void promptText("Nom de la nouvelle branche (créée depuis la position actuelle)").then((name) => void (name && switchBranch(name, true))),
  },
  { id: "explorer.revealActive", title: "Explorateur : montrer le fichier actif", run: () => withActive((p) => revealInExplorer(p)) },
  { id: "explorer.filter", title: "Explorateur : filtrer les fichiers", run: () => { revealInExplorer("", true); setFilterOpen(true); } },
  { id: "git.clone", title: "Git : cloner un dépôt…", run: () => void cloneRepository() },
  { id: "extensions.install", title: "Extensions : installer depuis un fichier (.atlasx, .vsix)…", run: () => void import("./extensions").then((m) => m.installFromFile()) },
  { id: "extensions.manage", title: "Extensions : gérer les extensions installées…", run: () => void import("./extensions").then((m) => m.manageExtensions()) },
  { id: "extensions.profile", title: "Extensions : profil (temps, mémoire, appels lents)", run: () => void import("./extensionHost").then((m) => m.showProfile()) },
  { id: "extensions.accessLog", title: "Extensions : journal des accès (réseau, programmes, secrets)", run: () => void import("./extensionHost").then((m) => m.showAccessLog()) },
  { id: "spring.new", title: "Java : nouveau projet Spring Boot…", run: () => void import("./spring").then((m) => m.newSpringProject()) },
  { id: "git.refresh", title: "Git : actualiser", run: refreshGit },
  { id: "git.pull", title: "Git : récupérer (pull)", run: () => void sync("pull") },
  { id: "git.push", title: "Git : publier (push)", run: () => void sync("push") },
  { id: "git.fetch", title: "Git : fetch", run: () => void sync("fetch") },
  { id: "git.log", title: "Git : historique des commits (graphe)", keys: "Maj+Alt+G", matches: (e) => alt(e, "KeyG", true), run: () => openGitLog() },
  { id: "git.fileHistory", title: "Git : historique du fichier actif", run: openFileHistory },
  { id: "git.blameFile", title: "Git : blame du fichier (annotation en marge)", run: toggleFileBlame },
  {
    id: "git.inlineBlame",
    title: "Git : afficher ou masquer le blame en ligne",
    run: () => void updateSetting("git.inlineBlame", !settings["git.inlineBlame"]),
  },
  { id: "git.stageDiff", title: "Git : indexer par blocs (fichier actif)", run: () => withActive((path) => setDiffTarget({ kind: "stage", path })) },
  { id: "git.unstageDiff", title: "Git : désindexer par blocs (fichier actif)", run: () => withActive((path) => setDiffTarget({ kind: "unstage", path })) },
  { id: "git.acceptOurs", title: "Git : conflit au curseur, garder le nôtre", run: () => withView((v) => void resolveAt(v, v.state.selection.main.head, "ours")) },
  { id: "git.acceptTheirs", title: "Git : conflit au curseur, garder le leur", run: () => withView((v) => void resolveAt(v, v.state.selection.main.head, "theirs")) },
  { id: "git.acceptBoth", title: "Git : conflit au curseur, garder les deux", run: () => withView((v) => void resolveAt(v, v.state.selection.main.head, "both")) },
  { id: "git.mergeEditor", title: "Git : vue de fusion à trois panneaux (fichier actif)", run: () => withActive((path) => setMergeTarget(path)) },
  { id: "git.continue", title: "Git : continuer la fusion, le rebase ou le cherry-pick", run: () => void continueOperation() },
  { id: "git.abort", title: "Git : abandonner la fusion, le rebase ou le cherry-pick", run: () => void abortOperation() },
  { id: "git.stash", title: "Git : remiser les modifications", run: () => void stashPush(false) },
  { id: "git.stashUntracked", title: "Git : remiser, fichiers non suivis compris", run: () => void stashPush(true) },
  { id: "git.stashApply", title: "Git : appliquer une remise…", run: () => pickStash("apply") },
  { id: "git.stashPop", title: "Git : appliquer et supprimer une remise…", run: () => pickStash("pop") },
  { id: "git.stashDrop", title: "Git : supprimer une remise…", run: () => pickStash("drop") },
  { id: "git.deleteBranch", title: "Git : supprimer une branche…", run: () => void deleteBranch() },
  { id: "git.merge", title: "Git : fusionner une branche dans la branche actuelle…", run: () => void mergeBranch() },
  { id: "git.rebase", title: "Git : rebaser la branche actuelle sur…", run: () => void rebaseBranch() },
  { id: "git.tag", title: "Git : créer une étiquette…", run: () => void createTag() },
  { id: "git.deleteTag", title: "Git : supprimer une étiquette…", run: () => void deleteTag() },
  { id: "git.pushTags", title: "Git : publier les étiquettes", run: () => void pushTags() },
  { id: "git.pullRequests", title: "GitHub : pull requests", run: openPullRequests },
  {
    id: "claude.ask",
    title: "Claude : demander à propos de la sélection",
    keys: "Ctrl+I",
    matches: (e) => key(e, "i"),
    run: askAboutSelection,
  },
  {
    id: "claude.inlineEdit",
    title: "Claude : modifier la sélection (diff dans l'éditeur)",
    keys: "Ctrl+K",
    matches: (e) => key(e, "k"),
    run: () => withView((v) => void inlineEdit(v)),
  },
  { id: "claude.fixProblems", title: "Claude : corriger les problèmes du fichier", run: fixProblems },
  {
    id: "claude.review",
    title: "Claude : revoir les modifications de Claude",
    run: () => (claudeChanges.length ? setDiffTarget({ kind: "claude", path: claudeChanges[0] }) : notifyInfo("Aucune modification de Claude à revoir.")),
  },
  { id: "run.project", title: "Exécuter : lancer le projet", keys: "Ctrl+F5", matches: (e) => e.key === "F5" && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey, run: () => void import("./run").then((m) => m.runProject()) },
  { id: "run.stop", title: "Exécuter : arrêter le projet", run: () => void import("./run").then((m) => m.stopProject()) },
  { id: "run.pick", title: "Exécuter : choisir la configuration…", run: () => void import("./run").then((m) => m.pickRunConfiguration()) },
  {
    id: "debug.start",
    title: "Débogage : démarrer / continuer",
    keys: "F5",
    matches: (e) => fkey(e, "F5"),
    run: () => void (debugStatus() === "stopped" ? continueExecution() : startSelected()),
  },
  {
    id: "debug.restart",
    title: "Débogage : redémarrer",
    keys: "Ctrl+Maj+F5",
    matches: (e) => e.key === "F5" && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey,
    run: () => void restartDebugging(),
  },
  { id: "debug.stop", title: "Débogage : arrêter", keys: "Maj+F5", matches: (e) => fkey(e, "F5", true), run: () => void stopDebugging() },
  { id: "debug.pause", title: "Débogage : pause", keys: "F6", matches: (e) => fkey(e, "F6"), run: () => void pauseExecution() },
  { id: "debug.stepOver", title: "Débogage : pas à pas principal", keys: "F10", matches: (e) => fkey(e, "F10"), run: () => void stepOver() },
  { id: "debug.stepInto", title: "Débogage : pas à pas détaillé", keys: "F11", matches: (e) => fkey(e, "F11"), run: () => void stepInto() },
  { id: "debug.stepOut", title: "Débogage : pas à pas sortant", keys: "Maj+F11", matches: (e) => fkey(e, "F11", true), run: () => void stepOut() },
  {
    id: "debug.toggleBreakpoint",
    title: "Débogage : basculer le point d'arrêt",
    keys: "F9",
    matches: (e) => fkey(e, "F9"),
    run: () => {
      const snap = editorSnapshot();
      if (snap) toggleBreakpoint(snap.path, snap.cursor.line);
    },
  },
  {
    id: "debug.conditionalBreakpoint",
    title: "Débogage : point d'arrêt conditionnel…",
    run: () => {
      const snap = editorSnapshot();
      if (snap) void editBreakpoint(snap.path, snap.cursor.line, "condition");
    },
  },
  {
    id: "debug.logpoint",
    title: "Débogage : ajouter un logpoint…",
    run: () => {
      const snap = editorSnapshot();
      if (snap) void editBreakpoint(snap.path, snap.cursor.line, "logMessage");
    },
  },
  {
    id: "debug.breakpointOptions",
    title: "Débogage : options du point d'arrêt…",
    run: () => {
      const snap = editorSnapshot();
      if (snap) breakpointMenu(snap.path, snap.cursor.line);
    },
  },
  { id: "view.debug", title: "Affichage : débogage", keys: "Ctrl+Shift+D", matches: (e) => key(e, "d", true), run: () => showSidebar("debug") },
  { id: "view.claude", title: "Affichage : afficher/masquer Claude", keys: "Ctrl+Shift+A", matches: (e) => key(e, "a", true), run: () => setClaudeVisible(!claudeVisible()) },
];

/** Corrections du mot souligné au curseur, dans la palette. */
function fixSpelling() {
  withView((view) => {
    const w = flaggedAt(view, view.state.selection.main.head);
    if (!w) return notifyInfo("Aucune faute d'orthographe au curseur.");
    void suggestFor(w.word).then((items) =>
      openPick({
        placeholder: `« ${w.word} »`,
        items: [
          ...items.map((s) => ({ id: `=${s}`, label: s })),
          { id: "add", label: "Ajouter au dictionnaire du projet", detail: ".atlas/dictionary.txt" },
          { id: "ignore", label: "Ignorer", detail: "jusqu'à la fermeture d'Atlas" },
        ],
        onAccept: (id) => {
          if (id === "add") void addToProjectDictionary(w.word);
          else if (id === "ignore") ignoreWord(w.word);
          else replaceWord(view, w, id.slice(1));
        },
      }),
    );
  });
}

function withActive(fn: (path: string) => void) {
  const p = activePath();
  if (p) fn(p);
}

// ── Raccourcis personnalisés ────────────────────────────────────────────────

const DEFAULT_BINDINGS = new Map(commands.map((c) => [c.id, { keys: c.keys, matches: c.matches }]));
let overridden = new Set<string>();

/** Applique les raccourcis de l'utilisateur (« keyboard.shortcuts ») aux commandes. */
export function applyKeybindings(overrides: Record<string, string>) {
  overridden = new Set(Object.keys(overrides).filter((id) => DEFAULT_BINDINGS.has(id)));
  for (const c of commands) {
    const d = DEFAULT_BINDINGS.get(c.id);
    if (!d) continue;
    if (!overridden.has(c.id)) {
      c.keys = d.keys;
      c.matches = d.matches;
      continue;
    }
    const k = overrides[c.id];
    c.keys = k || undefined;
    c.matches = k ? (e) => eventKeys(e) === k : undefined;
  }
}

async function saveBinding(id: string, keys: string | null) {
  const next = { ...settings["keyboard.shortcuts"] };
  if (keys === null || keys === DEFAULT_BINDINGS.get(id)?.keys) delete next[id];
  else next[id] = keys;
  await updateSetting("keyboard.shortcuts", next);
}

/** Éditeur de raccourcis : choisir une commande, puis saisir, retirer ou rétablir son raccourci. */
export function editKeybindings() {
  const custom = settings["keyboard.shortcuts"];
  openPick({
    placeholder: t("Commande dont changer le raccourci"),
    items: commands.map((c) => ({
      id: c.id,
      label: tTitle(c.title),
      detail: (c.keys ?? "—") + (c.id in custom ? ` · ${t("personnalisé")}` : ""),
    })),
    onAccept: (id) => editBinding(id),
  });
}

function editBinding(id: string) {
  const c = commands.find((x) => x.id === id);
  if (!c) return;
  const title = tTitle(c.title);
  const fallback = DEFAULT_BINDINGS.get(id)?.keys;
  const items = [{ id: "set", label: t("Saisir un nouveau raccourci…"), detail: c.keys }];
  if (c.keys) items.push({ id: "remove", label: t("Retirer le raccourci"), detail: c.keys });
  if (id in settings["keyboard.shortcuts"]) items.push({ id: "reset", label: t("Rétablir le raccourci par défaut"), detail: fallback ?? t("aucun") });
  openPick({
    placeholder: title,
    items,
    onAccept: async (action) => {
      if (action === "remove") return saveBinding(id, "");
      if (action === "reset") return saveBinding(id, null);
      const keys = await captureKeys(t("Nouveau raccourci pour « {commande} »", { commande: title }));
      if (!keys) return;
      if (!isAssignable(keys)) {
        notifyError(t("{touches} seul ne peut pas servir de raccourci : ajoutez Ctrl ou Alt, ou prenez une touche F1 à F12.", { touches: keys }));
        return;
      }
      const others = conflicts(keys, id, commands.map((x) => ({ id: x.id, keys: x.keys ?? "" })));
      await saveBinding(id, keys);
      const names = others.map((o) => `« ${tTitle(commands.find((x) => x.id === o)!.title)} »`).join(", ");
      notifyInfo(
        others.length
          ? t("{touches} attribué à « {commande} ». Il servait aussi à {autres} : le vôtre passe en premier.", { touches: keys, commande: title, autres: names })
          : t("{touches} attribué à « {commande} ».", { touches: keys, commande: title }),
      );
    },
  });
}

/** Raccourcis globaux, en phase de capture pour passer avant l'éditeur et le terminal. */
export function installShortcuts(): () => void {
  const onKey = (e: KeyboardEvent) => {
    const capture = keyCapture();
    if (capture) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        setKeyCapture(null);
        capture.resolve(null);
        return;
      }
      const keys = eventKeys(e);
      if (!keys) return;
      setKeyCapture(null);
      capture.resolve(keys);
      return;
    }
    // Un raccourci personnalisé passe avant celui, par défaut, d'une autre commande.
    const cmd = commands.find((c) => overridden.has(c.id) && c.matches?.(e)) ?? commands.find((c) => c.matches?.(e));
    if (!cmd) return;
    e.preventDefault();
    e.stopPropagation();
    cmd.run();
  };
  window.addEventListener("keydown", onKey, true);
  return () => window.removeEventListener("keydown", onKey, true);
}
