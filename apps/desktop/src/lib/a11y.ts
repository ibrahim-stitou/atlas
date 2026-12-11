import { t } from "./i18n";

// Accessibilité : passage d'une zone de la fenêtre à l'autre au clavier, annonces au lecteur d'écran.

/** Zones parcourues par Ctrl+F6, dans l'ordre de lecture de la fenêtre. */
export const REGIONS = [
  { selector: ".activity-bar", name: "Barre d'activité" },
  { selector: ".sidebar", name: "Barre latérale" },
  { selector: ".editor-area", name: "Éditeur" },
  { selector: ".terminal-panel", name: "Panneau du bas" },
  { selector: ".claude-slot", name: "Claude" },
  { selector: ".statusbar", name: "Barre d'état" },
] as const;

/** Index de la zone suivante (ou précédente) parmi celles qui sont visibles. */
export function nextRegion(visible: boolean[], current: number, step: 1 | -1): number {
  const n = visible.length;
  if (!visible.some(Boolean)) return -1;
  let i = current;
  for (let k = 0; k < n; k++) {
    i = (((i + step) % n) + n) % n;
    if (visible[i]) return i;
  }
  return -1;
}

const FOCUSABLE = 'textarea, input, select, button, [tabindex]:not([tabindex="-1"]), a[href]';
/** Éléments à privilégier dans une zone : le contenu de l'éditeur, l'arbre, la saisie de Claude. */
const PREFERRED = ".cm-content, .tree, .claude textarea, .xterm-helper-textarea";

const shown = (el: Element | null): el is HTMLElement =>
  !!el && (el as HTMLElement).offsetParent !== null && !el.closest(".hidden") && getComputedStyle(el).visibility !== "hidden";

function regionElements(): (HTMLElement | null)[] {
  return REGIONS.map((r) => {
    const el = document.querySelector<HTMLElement>(r.selector);
    return shown(el) ? el : null;
  });
}

function focusInside(region: HTMLElement): boolean {
  // Zone dont le contenu se redessine souvent (barre d'état) : le focus va sur la zone, Tab mène à ses boutons.
  if (region.hasAttribute("data-focus-self")) {
    region.focus();
    return true;
  }
  const target =
    [...region.querySelectorAll<HTMLElement>(PREFERRED)].find(shown) ??
    [...region.querySelectorAll<HTMLElement>(FOCUSABLE)].find((el) => shown(el) && !(el as HTMLButtonElement).disabled);
  if (!target) return false;
  target.focus();
  return true;
}

/** Met le focus dans la zone suivante (Ctrl+F6) ou précédente (Ctrl+Maj+F6) et l'annonce. */
export function cycleRegion(step: 1 | -1): void {
  const els = regionElements();
  const current = els.findIndex((el) => !!el && el.contains(document.activeElement));
  let i = current < 0 ? (step === 1 ? -1 : 0) : current;
  // Une zone sans élément focalisable est sautée.
  for (let k = 0; k < els.length; k++) {
    i = nextRegion(
      els.map((el) => !!el),
      i,
      step,
    );
    if (i < 0) return;
    if (focusInside(els[i]!)) {
      announce(t(REGIONS[i].name));
      return;
    }
  }
}

let live: HTMLElement | null = null;
/** Fait lire un message par le lecteur d'écran, sans rien afficher. */
export function announce(message: string): void {
  if (!live) {
    live = document.createElement("div");
    live.className = "sr-only";
    live.setAttribute("role", "status");
    live.setAttribute("aria-live", "polite");
    document.body.appendChild(live);
  }
  // Vider d'abord : un message identique au précédent est quand même lu.
  live.textContent = "";
  const el = live;
  requestAnimationFrame(() => (el.textContent = message));
}
