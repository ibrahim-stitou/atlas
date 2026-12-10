// Historique de navigation (Alt+← / Alt+→, boutons précédent/suivant de la souris) : positions
// quittées par un changement de fichier, un « aller à », ou un clic loin du curseur.
import { EditorView } from "@codemirror/view";
import { createSignal } from "solid-js";
import { FAR, JumpList, type NavLocation } from "./navLogic";
import { currentLocation, editorHooks, isPrimaryView, openFile } from "./workspace";

const jumps = new JumpList();
/** Pour griser les commandes : [peut reculer, peut avancer]. */
export const [navState, setNavState] = createSignal<[boolean, boolean]>([false, false]);
const refresh = () => setNavState([jumps.back.length > 0, jumps.forward.length > 0]);

/** Pendant un retour ou une avance, les sauts ne sont pas notés. */
let replaying = false;

export function recordJump(from: NavLocation) {
  if (replaying) return;
  jumps.record(from);
  refresh();
}

async function travel(dir: -1 | 1) {
  const target = jumps.travel(dir, currentLocation());
  refresh();
  if (!target) return;
  replaying = true;
  try {
    await openFile(target.path, { line: target.line, column: target.column });
  } finally {
    replaying = false;
  }
}

export const goBack = () => void travel(-1);
export const goForward = () => void travel(1);

editorHooks.beforeJump.push(recordJump);

// Clic loin du curseur dans l'éditeur principal : la position quittée est notée.
editorHooks.extensions.push(
  EditorView.updateListener.of((u) => {
    if (!u.selectionSet || u.docChanged || !isPrimaryView(u.view)) return;
    if (!u.transactions.some((tr) => tr.isUserEvent("select.pointer"))) return;
    const path = currentLocation()?.path;
    if (!path) return;
    const before = u.startState.selection.main.head;
    const line = u.startState.doc.lineAt(before);
    if (Math.abs(u.state.doc.lineAt(u.state.selection.main.head).number - line.number) < FAR) return;
    recordJump({ path, line: line.number, column: before - line.from });
  }),
);

// Boutons « précédent » et « suivant » de la souris.
window.addEventListener("mouseup", (e) => {
  if (e.button === 3) goBack();
  else if (e.button === 4) goForward();
  else return;
  e.preventDefault();
});
