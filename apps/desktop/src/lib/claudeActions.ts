// Actions Claude des extensions (`contributes.claudeActions`) : code lens ajoutés ou remplacés par
// langage et par framework. Le message vient d'un tiers : il est préparé dans le panneau, pas envoyé.
import { createSignal } from "solid-js";
import { type BuiltinClaudeAction, claudeActionApplies, type ClaudeActionContribution, languageIdOf } from "./extensionsLogic";
import { fs } from "./ipc";
import { workspace } from "./workspace";

export interface ClaudeAction extends ClaudeActionContribution {
  extensionName: string;
}

interface State {
  actions: ClaudeAction[];
  /** Extensions de fichier → langage, des extensions actives. */
  languages: Record<string, string>;
  /** Noms à la racine du projet ouvert (`workspaceContains`). */
  rootNames: string[];
}

const [state, setState] = createSignal<State>({ actions: [], languages: {}, rootNames: [] });
export { state as claudeActionsState };
async function rootNamesFor(actions: ClaudeAction[]): Promise<string[]> {
  const root = workspace();
  if (!root || !actions.some((a) => a.workspaceContains.length)) return [];
  return (await fs.listDir(root).catch(() => [])).map((x) => x.name);
}

/** Actions des extensions actives (au chargement des extensions). */
export async function setClaudeActions(actions: ClaudeAction[], languages: Record<string, string>) {
  setState({ actions, languages, rootNames: await rootNamesFor(actions) });
}

/** Autre projet ouvert : les frameworks se relisent à sa racine. */
export async function refreshClaudeActionsRoot() {
  const { actions, languages } = state();
  if (actions.some((a) => a.workspaceContains.length)) setState({ actions, languages, rootNames: await rootNamesFor(actions) });
}

/** Au plus, en plus des deux actions d'Atlas, sur une ligne de code lens. */
const MAX_EXTRA = 3;

/** Actions d'un fichier : celles d'Atlas (éventuellement remplacées), puis celles des extensions. */
export function actionsFor(path: string): { explain?: ClaudeAction; tests?: ClaudeAction; extra: ClaudeAction[]; language?: string } {
  const { actions, languages, rootNames } = state();
  const language = languageIdOf(path, languages);
  const applies = actions.filter((a) => claudeActionApplies(a, language, rootNames));
  const replacing = (b: BuiltinClaudeAction) => applies.find((a) => a.replaces === b);
  return { explain: replacing("explain"), tests: replacing("tests"), extra: applies.filter((a) => !a.replaces).slice(0, MAX_EXTRA), language };
}
